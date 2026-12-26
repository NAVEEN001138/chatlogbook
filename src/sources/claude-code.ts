import { stat } from 'node:fs/promises';
import path from 'node:path';
import { messageOf } from '../errors.js';
import { findFiles, isFolder, openStream } from '../io/files.js';
import { readLines } from '../io/lines.js';
import { asArray, asDate, asObject, asString, isObject, type JsonObject } from '../json.js';
import type { Chat } from '../model.js';
import { readUserText } from './app-text.js';
import { ChatBuilder, chatId } from './chat-builder.js';
import type { ReadOptions, Source, SourceReport } from './source.js';

const ID = 'claude-code';
const TOOL = 'Claude Code';

/** A line holds one message; images inside tool results make some of them tens of megabytes. */
const MAX_LINE_BYTES = 128 * 1024 * 1024;

/**
 * Most of a history is tool output, which is not logged. These byte patterns find such lines
 * without decoding them. They cannot match text a person wrote: inside a JSON string every quote
 * is stored as \", so a bare "key": only appears as a real key.
 */
const TOOL_RESULT = Buffer.from('"toolUseResult":');
const ATTACHMENT = Buffer.from('"type":"attachment"');
const QUEUED = Buffer.from('"queued_command"');
const BOOKKEEPING = [
  '"type":"file-history-snapshot"',
  '"type":"file-history-delta"',
  '"type":"progress"',
].map((text) => Buffer.from(text));

const ATTACHED_FILES = new Set(['file', 'pdf_reference', 'directory', 'image']);
const ATTACHED_FILE = [...ATTACHED_FILES].map((type) => Buffer.from(`"type":"${type}"`));

function canSkip(line: Buffer): boolean {
  if (line.includes(ATTACHMENT)) {
    return !line.includes(QUEUED) && !ATTACHED_FILE.some((type) => line.includes(type));
  }
  return line.includes(TOOL_RESULT) || BOOKKEEPING.some((type) => line.includes(type));
}

/** Text and attachment count of a message, whose content is a string or a list of blocks. */
function readContent(content: unknown): { text: string; attachments: number; isResult: boolean } {
  if (typeof content === 'string') return { text: content, attachments: 0, isResult: false };
  const blocks = asArray(content).map(asObject);
  const texts = blocks.filter((block) => block['type'] === 'text');
  return {
    text: texts.map((block) => asString(block['text'])).join('\n'),
    attachments: blocks.filter((b) => b['type'] === 'image' || b['type'] === 'document').length,
    isResult: texts.length === 0 && blocks.some((block) => block['type'] === 'tool_result'),
  };
}

/** Who wrote a user message, as far as the record says. Older versions do not say. */
function author(record: JsonObject): 'person' | 'app' | 'unknown' {
  if (record['isMeta'] || record['isCompactSummary'] || record['isVisibleInTranscriptOnly']) {
    return 'app';
  }
  if (record['textNotTyped'] === true || record['hostSaysNotTyped'] === true) return 'app';
  const kind = asObject(record['origin'])['kind'];
  if (kind === 'human') return 'person';
  if (kind !== undefined || record['promptSource'] === 'system') return 'app';
  return 'unknown';
}

class SessionReader {
  /** Compaction and resuming write some messages twice, with the same uuid. */
  private readonly seen = new Set<string>();

  constructor(private readonly chat: ChatBuilder) {}

  read(record: JsonObject): void {
    const uuid = asString(record['uuid']);
    if (uuid) {
      if (this.seen.has(uuid)) return;
      this.seen.add(uuid);
    }
    switch (record['type']) {
      case 'user':
        this.readUser(record, uuid);
        break;
      case 'assistant':
        this.readAssistant(record);
        break;
      case 'attachment':
        this.readAttachment(record, uuid);
        break;
      case 'custom-title':
        this.chat.title = asString(record['customTitle']) || this.chat.title;
        break;
      case 'summary':
        this.chat.title ||= asString(record['summary']);
        break;
    }
  }

  private readUser(record: JsonObject, uuid: string): void {
    if (record['isSidechain'] === true) {
      // Older versions kept a sub-agent's chat in the same file; its first message has no parent.
      if (!record['parentUuid']) this.chat.omitFromChat('subagentChats');
      return;
    }
    const folder = asString(record['cwd']);
    if (folder) this.chat.folders.add(folder);
    const content = readContent(asObject(record['message'])['content']);
    if (content.isResult) return;
    this.addPrompt(record, uuid, content, author(record));
  }

  /** A prompt typed while the AI was still working is stored as an attachment, not as a message. */
  private readAttachment(record: JsonObject, uuid: string): void {
    if (record['isSidechain'] === true) return;
    const attachment = asObject(record['attachment']);
    const type = asString(attachment['type']);
    if (ATTACHED_FILES.has(type)) this.chat.omit('attachments');
    if (type !== 'queued_command') return;
    const who = attachment['commandMode'] === 'prompt' ? author(attachment) : 'app';
    const key = asString(attachment['source_uuid']) || uuid;
    if (attachment['source_uuid']) {
      if (this.seen.has(key)) return;
      this.seen.add(key);
    }
    const at = attachment['timestamp'] ?? record['timestamp'];
    this.addPrompt({ ...record, timestamp: at }, key, readContent(attachment['prompt']), who);
  }

  private addPrompt(
    record: JsonObject,
    key: string,
    content: { text: string; attachments: number },
    who: 'person' | 'app' | 'unknown',
  ): void {
    const message = readUserText(content.text, who === 'person');
    if (who === 'app' || message.kind === 'app') {
      this.chat.omit('automaticMessages');
    } else if (message.kind === 'shell') {
      this.chat.omit('commands');
    } else if (message.text || content.attachments) {
      this.chat.addPrompt({
        key: key || asString(record['timestamp']),
        at: asDate(record['timestamp']),
        text: message.text,
        attachments: content.attachments,
        toolVersion: asString(record['version']),
        isCommand: message.isCommand,
      });
    }
  }

  private readAssistant(record: JsonObject): void {
    if (record['isSidechain'] === true) return;
    if (record['isApiErrorMessage'] === true) {
      this.chat.omit('errors');
      return;
    }
    const message = asObject(record['message']);
    const model = asString(message['model']);
    for (const block of asArray(message['content']).map(asObject)) {
      switch (block['type']) {
        case 'text':
          this.chat.addAnswer(asString(block['text']), model === '<synthetic>' ? '' : model);
          break;
        case 'tool_use':
          this.chat.omit(block['name'] === 'AskUserQuestion' ? 'questionForms' : 'toolCalls');
          break;
        case 'thinking':
        case 'redacted_thinking':
          this.chat.omit('thinking');
          break;
      }
    }
  }
}

async function readSession(file: string, chat: ChatBuilder, report: SourceReport): Promise<void> {
  const reader = new SessionReader(chat);
  for await (const line of readLines(openStream(file), MAX_LINE_BYTES)) {
    if (line === null) {
      report.damaged++;
      continue;
    }
    if (line.length === 0) continue;
    if (canSkip(line)) {
      // Not parsed, but a line that was cut off is still noticed.
      if (line.at(-1) !== 0x7d) report.damaged++;
      continue;
    }
    let record: unknown;
    try {
      record = JSON.parse(line.toString('utf8'));
    } catch {
      report.damaged++;
      continue;
    }
    if (isObject(record)) reader.read(record);
  }
}

/** Claude Code: `~/.claude/projects/<folder>/<session>.jsonl`, one JSON record per line. */
export const claudeCode: Source = {
  id: ID,
  tool: TOOL,

  defaultLocation(env, home) {
    return env['CLAUDE_CONFIG_DIR'] ?? path.join(home, '.claude');
  },

  async *read({ location, notBefore, wanted, report }: ReadOptions): AsyncGenerator<Chat> {
    const root = path.join(location, 'projects');
    if (!(await isFolder(root))) return;
    report.found = true;

    // <folder>/<session>.jsonl is a chat. Anything deeper, such as
    // <folder>/<session>/subagents/<agent>.jsonl, is the AI talking to another AI.
    const sessions: string[] = [];
    const subagents = new Map<string, number>();
    for (const file of await findFiles(root, (name) => name.endsWith('.jsonl'))) {
      const [folder = '', session = '', ...deeper] = path.relative(root, file).split(path.sep);
      if (deeper.length > 0) {
        const owner = path.join(root, folder, `${session}.jsonl`);
        subagents.set(owner, (subagents.get(owner) ?? 0) + 1);
      } else if (session) {
        sessions.push(file);
      }
    }

    const usedIds = new Set<string>();
    for (const file of sessions) {
      const name = path.basename(file, '.jsonl');
      let id = chatId(ID, name);
      // A chat that was moved can exist in two folders. Both are read; copies are removed later.
      if (usedIds.has(id)) id = chatId(ID, path.relative(root, file));
      usedIds.add(id);
      if (wanted && !wanted(id)) continue;
      const chat = new ChatBuilder(ID, TOOL, id);
      chat.omitFromChat('subagentChats', subagents.get(file) ?? 0);
      try {
        if (notBefore && (await stat(file)).mtime < notBefore) {
          report.olderFiles++;
          continue;
        }
        report.files++;
        await readSession(file, chat, report);
      } catch (error) {
        report.problems.push(`${path.basename(file)}: ${messageOf(error)}`);
      }
      const result = chat.build();
      if (result.exchanges.length > 0) yield result;
      else report.chatsWithoutPrompts++;
    }
  },
};
