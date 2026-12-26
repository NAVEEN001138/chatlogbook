import { stat } from 'node:fs/promises';
import path from 'node:path';
import { messageOf } from '../errors.js';
import { canReadZstd, findFiles, isFolder, openStream } from '../io/files.js';
import { readLines } from '../io/lines.js';
import { asArray, asDate, asObject, asString, isObject, type JsonObject } from '../json.js';
import type { Chat } from '../model.js';
import { readUserText } from './app-text.js';
import { ChatBuilder, chatId } from './chat-builder.js';
import type { ReadOptions, Source, SourceReport } from './source.js';

const ID = 'codex';
const TOOL = 'Codex';
const MAX_LINE_BYTES = 128 * 1024 * 1024;

/** Codex puts these around an attached image; the image itself is counted separately. */
const IMAGE_LABEL = /^<\/?image\b[^>]*>$/;

interface SessionInfo {
  file: string;
  id: string;
  /** Set when another chat started this one. */
  parent: string;
  isSubagent: boolean;
}

/** The first record of a file says which chat it is and whether a person started it. */
async function readInfo(file: string): Promise<SessionInfo> {
  let meta: JsonObject = {};
  for await (const line of readLines(openStream(file), MAX_LINE_BYTES)) {
    try {
      const record = asObject(JSON.parse(line?.toString('utf8') ?? ''));
      if (record['type'] === 'session_meta') meta = asObject(record['payload']);
    } catch {
      // The full read below counts damaged lines; here a missing header only means "unknown".
    }
    break;
  }
  const parent = asString(meta['parent_thread_id']);
  return {
    file,
    id: asString(meta['id']) || path.basename(file).replace(/\.jsonl(\.zst)?$/, ''),
    parent,
    isSubagent: parent !== '' || isObject(meta['source']),
  };
}

class RolloutReader {
  private model = '';
  private version = '';
  private hasFolder = false;
  private readonly times = new Map<string, number>();

  constructor(private readonly chat: ChatBuilder) {}

  read(record: JsonObject): void {
    const payload = asObject(record['payload']);
    switch (record['type']) {
      case 'session_meta':
        // A forked chat repeats the header of the chat it came from; the first one is its own.
        this.version ||= asString(payload['cli_version']);
        this.addFolder(payload);
        break;
      case 'turn_context':
        this.model = asString(payload['model']) || this.model;
        this.addFolder(payload);
        break;
      case 'response_item':
        this.readItem(payload, asString(record['timestamp']));
        break;
    }
  }

  private addFolder(payload: JsonObject): void {
    const folder = asString(payload['cwd']);
    if (folder && !this.hasFolder) this.chat.folders.add(folder);
    this.hasFolder ||= folder !== '';
  }

  private readItem(item: JsonObject, time: string): void {
    const type = asString(item['type']);
    if (type === 'message' && item['role'] === 'user') {
      this.readUser(asArray(item['content']).map(asObject), time);
    } else if (type === 'message' && item['role'] === 'assistant') {
      const parts = asArray(item['content']).map(asObject);
      const text = parts.map((part) => asString(part['text'])).filter(Boolean);
      this.chat.addAnswer(text.join('\n'), this.model);
    } else if (type === 'reasoning') {
      this.chat.omit('thinking');
    } else if (type.endsWith('_call')) {
      this.chat.omit('toolCalls');
    }
  }

  private readUser(parts: JsonObject[], time: string): void {
    const texts: string[] = [];
    let attachments = parts.filter((part) => part['type'] === 'input_image').length;
    let shell = 0;
    let isCommand = false;
    // One message can mix parts the app added with the part the person typed.
    for (const part of parts) {
      const text = asString(part['text']);
      if (part['type'] !== 'input_text' || IMAGE_LABEL.test(text.trim())) continue;
      const message = readUserText(text);
      if (message.kind === 'shell') shell++;
      if (message.kind !== 'prompt') continue;
      attachments += message.files;
      isCommand ||= message.isCommand;
      if (message.text) texts.push(message.text);
    }
    if (texts.length === 0 && attachments === 0) {
      this.chat.omit(shell > 0 ? 'commands' : 'automaticMessages');
      return;
    }
    // Messages have no id of their own, so the time identifies them. Several can share one.
    const repeat = this.times.get(time) ?? 0;
    this.times.set(time, repeat + 1);
    this.chat.addPrompt({
      key: `${time}#${repeat}`,
      at: asDate(time),
      text: texts.join('\n'),
      attachments,
      toolVersion: this.version,
      isCommand,
    });
  }
}

async function readRollout(file: string, chat: ChatBuilder, report: SourceReport): Promise<void> {
  const reader = new RolloutReader(chat);
  for await (const line of readLines(openStream(file), MAX_LINE_BYTES)) {
    if (line?.length === 0) continue;
    try {
      const record: unknown = line ? JSON.parse(line.toString('utf8')) : undefined;
      if (isObject(record)) reader.read(record);
      else report.damaged++;
    } catch {
      report.damaged++;
    }
  }
}

/** Codex: `~/.codex/sessions/**\/rollout-*.jsonl`, or `.jsonl.zst` after Codex packs old chats. */
export const codex: Source = {
  id: ID,
  tool: TOOL,

  defaultLocation(env, home) {
    return env['CODEX_HOME'] ?? path.join(home, '.codex');
  },

  async *read({ location, notBefore, wanted, report }: ReadOptions): AsyncGenerator<Chat> {
    const files: string[] = [];
    for (const folder of ['sessions', 'archived_sessions']) {
      const root = path.join(location, folder);
      if (!(await isFolder(root))) continue;
      report.found = true;
      files.push(...(await findFiles(root, (name) => /\.jsonl(\.zst)?$/.test(name))));
    }

    const packed = files.filter((file) => file.endsWith('.zst'));
    if (!canReadZstd && packed.length > 0) {
      report.problems.push(
        `${packed.length} compressed chats were not read. Node 22.15 or later can open them.`,
      );
    }

    const chats = new Map<string, SessionInfo>();
    const subagents = new Map<string, number>();
    for (const file of files) {
      if (!canReadZstd && file.endsWith('.zst')) continue;
      try {
        const info = await readInfo(file);
        if (info.isSubagent) {
          subagents.set(info.parent, (subagents.get(info.parent) ?? 0) + 1);
        } else if (!chats.has(info.id)) {
          chats.set(info.id, info);
        }
      } catch (error) {
        report.problems.push(`${path.basename(file)}: ${messageOf(error)}`);
      }
    }

    for (const { id: nativeId, file } of chats.values()) {
      const id = chatId(ID, nativeId);
      if (wanted && !wanted(id)) continue;
      const chat = new ChatBuilder(ID, TOOL, id);
      chat.omitFromChat('subagentChats', subagents.get(nativeId) ?? 0);
      try {
        if (notBefore && (await stat(file)).mtime < notBefore) {
          report.olderFiles++;
          continue;
        }
        report.files++;
        await readRollout(file, chat, report);
      } catch (error) {
        report.problems.push(`${path.basename(file)}: ${messageOf(error)}`);
      }
      const result = chat.build();
      if (result.exchanges.length > 0) yield result;
      else report.chatsWithoutPrompts++;
    }
  },
};
