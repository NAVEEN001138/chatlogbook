/**
 * Everything a chat can hold that is not copied into the log, with the words used to report it.
 * Readers must count what they skip under one of these names; nothing may be skipped silently.
 */
export const OMISSION_LABELS = {
  toolCalls: 'tool calls and their results',
  thinking: 'thinking (hidden reasoning) blocks',
  abandonedBranches: 'abandoned branches (edited or regenerated messages)',
  attachments: 'attachments and images',
  abandonedPrompts: 'prompts on abandoned branches',
  subagentChats: 'sub-agent chats (the AI giving work to another AI)',
  automaticMessages: 'messages written by the app, not typed by the student',
  commands: 'app commands and shell commands that were not sent to the AI as a prompt',
  questionForms: 'questions the AI asked in a form, with the answers',
  errors: 'error messages shown instead of an answer',
} as const;

export type Omission = keyof typeof OMISSION_LABELS;
export type OmissionCounts = Partial<Record<Omission, number>>;

export const OMISSIONS = Object.keys(OMISSION_LABELS) as Omission[];

/** One prompt and everything visible the AI answered before the next prompt. */
export interface Exchange {
  /** Stable across runs: built from the chat's own ids and times, never from its text. */
  id: string;
  /** Equal for copies of this message in forked chats of the same tool. */
  origin: string;
  at: Date | null;
  model: string;
  toolVersion: string;
  prompt: string;
  output: string;
  omitted: OmissionCounts;
}

/** One chat from any tool. */
export interface Chat {
  /** Short id shown to the student. */
  id: string;
  /** Id of the reader that produced it, for example `codex`. */
  source: string;
  /** Name of the AI tool as it appears in the log. */
  tool: string;
  title: string;
  /** Folders the chat worked in. Empty for web chats. */
  folders: string[];
  exchanges: Exchange[];
  /** Omissions that do not belong to a single prompt. */
  omitted: OmissionCounts;
}

/** Adds `more` into `target` and returns `target`. */
export function addCounts<K extends string>(
  target: Partial<Record<K, number>>,
  more: Partial<Record<K, number>>,
): Partial<Record<K, number>> {
  for (const key of Object.keys(more) as K[]) {
    target[key] = (target[key] ?? 0) + (more[key] ?? 0);
  }
  return target;
}
