import { stat } from 'node:fs/promises';
import path from 'node:path';
import { messageOf, UserError } from '../errors.js';
import { findFiles, openStream } from '../io/files.js';
import { readJsonArray } from '../io/json-array.js';
import { streamZipEntries } from '../io/zip.js';
import { asArray, asDate, asObject, asString, isObject, type JsonObject } from '../json.js';
import type { Chat } from '../model.js';
import { ChatBuilder, chatId } from './chat-builder.js';
import type { ReadOptions, Source } from './source.js';

const ID = 'chatgpt';
const TOOL = 'ChatGPT';

/** One chat. The largest real chats are a few megabytes; the limit only stops broken files. */
const MAX_CHAT_BYTES = 256 * 1024 * 1024;

/** Large exports are split into conversations-000.json, conversations-001.json and so on. */
const isChatFile = (name: string): boolean => /(?:^|[\\/])conversations(?:-\d+)?\.json$/.test(name);

/** Settings and system notes that are stored as messages. */
const HIDDEN_CONTENT = new Set(['user_editable_context', 'model_editable_context', 'system_error']);
const THINKING_CONTENT = new Set(['thoughts', 'reasoning_recap']);

interface Node {
  id: string;
  parent: string;
  message: JsonObject;
}

function readNodes(conversation: JsonObject): Map<string, Node> {
  const nodes = new Map<string, Node>();
  for (const [id, raw] of Object.entries(asObject(conversation['mapping']))) {
    const node = asObject(raw);
    nodes.set(id, { id, parent: asString(node['parent']), message: asObject(node['message']) });
  }
  return nodes;
}

/** From a message back to the start of the chat, oldest first. */
function branchTo(nodes: Map<string, Node>, last: string): Node[] {
  const branch = new Set<Node>();
  for (let node = nodes.get(last); node && !branch.has(node); node = nodes.get(node.parent)) {
    branch.add(node);
  }
  return [...branch].reverse();
}

/** The message at the end of the branch that ChatGPT shows. */
function currentNode(conversation: JsonObject, nodes: Map<string, Node>): string {
  const current = asString(conversation['current_node']);
  if (nodes.has(current)) return current;
  // Without a usable pointer, the newest message is the best guess for the branch shown.
  let newest = '';
  let newestTime = -Infinity;
  for (const { id, message } of nodes.values()) {
    const time = Number(message['create_time'] ?? 0);
    if (time >= newestTime) [newest, newestTime] = [id, time];
  }
  return newest;
}

function readText(content: JsonObject): { text: string; attachments: number } {
  if (!Array.isArray(content['parts'])) return { text: asString(content['text']), attachments: 0 };
  const texts: string[] = [];
  let attachments = 0;
  for (const part of asArray(content['parts'])) {
    if (typeof part === 'string') texts.push(part);
    // Voice chats keep the spoken words here, next to the sound file.
    else if (asObject(part)['content_type'] === 'audio_transcription')
      texts.push(asString(asObject(part)['text']));
    else if (isObject(part)) attachments++;
  }
  return { text: texts.filter(Boolean).join('\n').trim(), attachments };
}

const roleOf = (node: Node): string => asString(asObject(node.message['author'])['role']);

function isHidden({ message }: Node): boolean {
  const metadata = asObject(message['metadata']);
  return (
    metadata['is_visually_hidden_from_conversation'] === true ||
    metadata['is_user_system_message'] === true ||
    HIDDEN_CONTENT.has(asString(asObject(message['content'])['content_type']))
  );
}

function readConversation(conversation: JsonObject, wanted: ReadOptions['wanted']): Chat | null {
  const nativeId = asString(conversation['conversation_id']) || asString(conversation['id']);
  const id = chatId(ID, nativeId || String(conversation['create_time']));
  if (wanted && !wanted(id)) return null;

  const chat = new ChatBuilder(ID, TOOL, id);
  chat.title = asString(conversation['title']);
  const nodes = readNodes(conversation);
  const branch = branchTo(nodes, currentNode(conversation, nodes));

  // An abandoned branch is a last message that is not on the branch shown.
  const shown = new Set(branch.map((node) => node.id));
  const parents = new Set([...nodes.values()].map((node) => node.parent));
  const hiddenNodes = [...nodes.values()].filter((node) => !shown.has(node.id));
  chat.omitFromChat(
    'abandonedBranches',
    hiddenNodes.filter((node) => !parents.has(node.id)).length,
  );
  chat.omitFromChat(
    'abandonedPrompts',
    hiddenNodes.filter((node) => roleOf(node) === 'user' && !isHidden(node)).length,
  );

  for (const node of branch) {
    const { message } = node;
    const role = roleOf(node);
    const content = asObject(message['content']);
    const metadata = asObject(message['metadata']);
    if (role === 'tool') {
      // The call itself was counted when the assistant made it.
      continue;
    }
    if (isHidden(node) || (role !== 'user' && role !== 'assistant')) continue;
    if (THINKING_CONTENT.has(asString(content['content_type']))) {
      chat.omit('thinking');
      continue;
    }
    if (role === 'assistant') {
      const recipient = asString(message['recipient']);
      if (recipient && recipient !== 'all') {
        chat.omit('toolCalls');
        continue;
      }
      const { text, attachments } = readText(content);
      if (attachments) chat.omit('attachments', attachments);
      chat.addAnswer(text, asString(metadata['model_slug']));
      continue;
    }
    const { text, attachments } = readText(content);
    // Uploaded images are listed twice: in the parts and in the metadata.
    const files = Math.max(attachments, asArray(metadata['attachments']).length);
    if (!text && !files) continue;
    chat.addPrompt({
      key: node.id,
      at: asDate(message['create_time']) ?? asDate(conversation['create_time']),
      text,
      attachments: files,
    });
  }
  return chat.build();
}

/** Opens a zip, a folder or a single JSON file and yields each `conversations*.json` in it. */
async function* openExport(location: string): AsyncGenerator<AsyncIterable<Buffer>> {
  const info = await stat(location).catch(() => null);
  if (!info) throw new UserError(`Export file not found: ${location}`);
  let count = 0;
  if (info.isDirectory()) {
    for (const file of await findFiles(location, isChatFile)) {
      count++;
      yield openStream(file);
    }
  } else if (/\.zip$/i.test(location)) {
    for await (const entry of streamZipEntries(location, isChatFile)) {
      count++;
      yield entry.stream as AsyncIterable<Buffer>;
    }
  } else {
    count++;
    yield openStream(location);
  }
  if (count === 0) {
    throw new UserError(
      `No conversations.json in ${path.basename(location)}. ` +
        'Pass the zip file that ChatGPT sent you, or the conversations.json inside it.',
    );
  }
}

/** ChatGPT's own data export (Settings, Data controls, Export data). */
export const chatgpt: Source = {
  id: ID,
  tool: TOOL,

  defaultLocation() {
    return null;
  },

  async *read({ location, wanted, report }: ReadOptions): AsyncGenerator<Chat> {
    try {
      for await (const stream of openExport(location)) {
        report.found = true;
        report.files++;
        for await (const element of readJsonArray(stream, MAX_CHAT_BYTES)) {
          let conversation: unknown;
          try {
            conversation = element && JSON.parse(element.toString('utf8'));
          } catch {
            conversation = null;
          }
          if (!isObject(conversation)) {
            report.damaged++;
            continue;
          }
          const chat = readConversation(conversation, wanted);
          if (!chat) continue;
          if (chat.exchanges.length > 0) yield chat;
          else report.chatsWithoutPrompts++;
        }
      }
    } catch (error) {
      // Unlike a tool's own folder, the student named this file, so a failure stops the command.
      throw new UserError(`Could not read the ChatGPT export: ${messageOf(error)}`);
    }
  },
};
