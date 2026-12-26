import { shortHash } from '../hash.js';
import type { Chat, Exchange, Omission, OmissionCounts } from '../model.js';

/** Hex characters in the chat id a student sees and types. */
const CHAT_ID_LENGTH = 8;
const ENTRY_ID_LENGTH = 16;

/** The short id for a chat, from the tool's own id for it. */
export function chatId(source: string, nativeId: string): string {
  return shortHash(CHAT_ID_LENGTH, source, nativeId);
}

interface PromptInput {
  /** The tool's own id for this message, or anything else that never changes for it. */
  key: string;
  at: Date | null;
  text: string;
  attachments?: number;
  toolVersion?: string;
  model?: string;
  /** Set for slash commands: they only count as a prompt when the AI answered. */
  isCommand?: boolean;
}

interface OpenExchange {
  exchange: Exchange;
  answers: string[];
  models: Set<string>;
  isCommand: boolean;
}

/**
 * Turns a tool's stream of records into prompts with their answers. Readers describe what they see
 * in order; the rules for grouping, ids and counting live here, once for all tools.
 */
export class ChatBuilder {
  title = '';
  readonly folders = new Set<string>();
  private readonly done: OpenExchange[] = [];
  private readonly omitted: OmissionCounts = {};
  private current: OpenExchange | null = null;

  constructor(
    private readonly source: string,
    private readonly tool: string,
    private readonly id: string,
  ) {}

  addPrompt(input: PromptInput): void {
    this.close();
    this.current = {
      exchange: {
        id: shortHash(ENTRY_ID_LENGTH, this.source, this.id, input.key),
        origin: shortHash(ENTRY_ID_LENGTH, this.source, input.key),
        at: input.at,
        model: '',
        toolVersion: input.toolVersion ?? '',
        prompt: input.text,
        output: '',
        omitted: input.attachments ? { attachments: input.attachments } : {},
      },
      answers: [],
      models: new Set(input.model ? [input.model] : []),
      isCommand: input.isCommand ?? false,
    };
  }

  /** Adds visible text from the AI. Text before the first prompt has nothing to belong to. */
  addAnswer(text: string, model = ''): void {
    if (!this.current || text.trim() === '') return;
    this.current.answers.push(text.trim());
    if (model) this.current.models.add(model);
  }

  /** Counts something that will not be in the log, next to the prompt it belongs to. */
  omit(kind: Omission, count = 1): void {
    const counts = this.current?.exchange.omitted ?? this.omitted;
    counts[kind] = (counts[kind] ?? 0) + count;
  }

  /** Counts something that belongs to the whole chat. */
  omitFromChat(kind: Omission, count = 1): void {
    if (count > 0) this.omitted[kind] = (this.omitted[kind] ?? 0) + count;
  }

  build(): Chat {
    this.close();
    const exchanges = this.done.map(({ exchange, answers, models }) => ({
      ...exchange,
      output: answers.join('\n\n'),
      model: [...models].join(', '),
    }));
    return {
      id: this.id,
      source: this.source,
      tool: this.tool,
      title: this.title.trim() || firstLine(exchanges),
      folders: [...this.folders],
      exchanges,
      omitted: this.omitted,
    };
  }

  private close(): void {
    if (!this.current) return;
    const { isCommand, answers, exchange } = this.current;
    if (isCommand && answers.length === 0 && !exchange.omitted.toolCalls) {
      this.current = null;
      this.omit('commands');
      return;
    }
    this.done.push(this.current);
    this.current = null;
  }
}

function firstLine(exchanges: Exchange[]): string {
  const text = exchanges.find((exchange) => exchange.prompt)?.prompt ?? '';
  return text.split('\n', 1)[0] ?? '';
}
