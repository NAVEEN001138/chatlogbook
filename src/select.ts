import type { Chat } from './model.js';

export interface Filter {
  /**
   * Keeps chats that worked in one of these folders or below it. They are spellings of one
   * folder: as typed and as a full path. History copied from another computer needs the first.
   */
  project?: readonly string[] | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

/** One spelling for a folder, so that `C:\Work\` and `c:/work` compare as equal. */
export function normalizeFolder(folder: string, platform: NodeJS.Platform): string {
  const plain = folder.replace(/[\\/]+/g, '/').replace(/(?<=[^:/])\/$/, '');
  return platform === 'win32' || platform === 'darwin' ? plain.toLowerCase() : plain;
}

function isInside(folder: string, project: string, platform: NodeJS.Platform): boolean {
  const inner = normalizeFolder(folder, platform);
  const outer = normalizeFolder(project, platform);
  return inner === outer || inner.startsWith(outer.endsWith('/') ? outer : `${outer}/`);
}

/**
 * The part of a chat that matches the filter, or null. Web chats record no folder, so a project
 * filter cannot judge them: they pass, and the caller has to treat them as "unknown".
 */
export function filterChat(
  chat: Chat,
  filter: Filter,
  platform: NodeJS.Platform = process.platform,
): Chat | null {
  const { project, from, to } = filter;
  if (
    project !== undefined &&
    chat.folders.length > 0 &&
    !chat.folders.some((folder) => project.some((outer) => isInside(folder, outer, platform)))
  ) {
    return null;
  }
  if (!from && !to) return chat;
  const exchanges = chat.exchanges.filter(
    ({ at }) => at !== null && (!from || at >= from) && (!to || at <= to),
  );
  return exchanges.length > 0 ? { ...chat, exchanges } : null;
}
