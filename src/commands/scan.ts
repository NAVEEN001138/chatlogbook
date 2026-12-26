import type { DraftSearch } from '../draft/draft.js';
import type { Chat } from '../model.js';
import { filterChat } from '../select.js';
import { plural } from '../plural.js';
import { SOURCES } from '../sources/index.js';
import { newReport, type SourceReport } from '../sources/source.js';
import { warn, type Context } from './context.js';
import type { Search } from './options.js';

export interface ScanResult {
  searches: DraftSearch[];
}

/** Everything a reader skipped or could not read, in plain words. */
function explain(context: Context, tool: string, report: SourceReport): void {
  const note = (text: string): void => {
    warn(context, `Note: ${tool}: ${text}`);
  };
  if (report.damaged) note(`${plural(report.damaged, 'damaged record')} could not be read.`);
  if (report.chatsWithoutPrompts) {
    note(`${plural(report.chatsWithoutPrompts, 'chat')} without a prompt from you left out.`);
  }
  for (const problem of report.problems.slice(0, 5)) note(problem);
  if (report.problems.length > 5) note(`and ${report.problems.length - 5} more problems.`);
}

/**
 * Reads every source once and passes each matching chat to `visit`, one at a time. `wanted` lets
 * a second pass open only the chats that were chosen.
 */
export async function scan(
  context: Context,
  search: Search,
  visit: (chat: Chat) => void,
  { wanted, quiet = false }: { wanted?: (chatId: string) => boolean; quiet?: boolean } = {},
): Promise<ScanResult> {
  const searches: DraftSearch[] = [];
  for (const source of SOURCES) {
    const location = search.locations.get(source.id) ?? null;
    const report = newReport();
    if (location !== null) {
      const options = { location, notBefore: search.filter.from, wanted, report };
      for await (const chat of source.read(options)) {
        const matching = filterChat(chat, search.filter);
        if (matching && (wanted?.(chat.id) ?? true)) visit(matching);
      }
      if (!quiet) explain(context, source.tool, report);
    }
    searches.push({
      source: source.id,
      tool: source.tool,
      result: location === null ? 'not searched' : report.found ? 'searched' : 'nothing found',
      from: search.from,
      to: search.to,
      oneProject: search.filter.project !== undefined,
      damaged: report.damaged,
    });
  }
  return { searches };
}
