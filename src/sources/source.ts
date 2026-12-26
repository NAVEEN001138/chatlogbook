import type { Chat } from '../model.js';

/** What a reader found out about its own files. The command line shows all of it. */
export interface SourceReport {
  /** False when the tool has left no history where the reader looked. */
  found: boolean;
  files: number;
  /** Lines or chats that could not be read. They are left out of the log. */
  damaged: number;
  /** Chats in which the student never typed a prompt, for example automatic runs. */
  chatsWithoutPrompts: number;
  /** Files last changed before the first day asked for, which were not opened. */
  olderFiles: number;
  /** Files that failed as a whole, with the reason in plain words. */
  problems: string[];
}

export function newReport(): SourceReport {
  return {
    found: false,
    files: 0,
    damaged: 0,
    chatsWithoutPrompts: 0,
    olderFiles: 0,
    problems: [],
  };
}

export interface ReadOptions {
  /** Where to look: the tool's data folder, or an export file. */
  location: string;
  /** Skip files that were last changed before this moment. */
  notBefore?: Date | undefined;
  /** Skip chats whose id is refused here. Only an optimisation: the caller filters again. */
  wanted?: ((chatId: string) => boolean) | undefined;
  report: SourceReport;
}

/**
 * One AI tool that chats can be read from. To support a new tool, write one file that exports a
 * `Source` and add it to the list in `index.ts`. See CONTRIBUTING.md.
 */
export interface Source {
  /** Short name used on the command line. */
  id: string;
  /** Name of the tool as it appears in the log. */
  tool: string;
  /**
   * The default data folder, or null when the student has to name a file.
   * `env` and `home` are passed in so that tests never touch the real home folder.
   */
  defaultLocation(env: NodeJS.ProcessEnv, home: string): string | null;
  /**
   * Yields each chat once. Hold at most one chat in memory, never shorten a text, and count
   * everything that is skipped, either in the chat's `omitted` or in the report.
   */
  read(options: ReadOptions): AsyncGenerator<Chat>;
}
