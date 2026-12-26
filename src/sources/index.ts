import { chatgpt } from './chatgpt.js';
import { claudeCode } from './claude-code.js';
import { codex } from './codex.js';
import type { Source } from './source.js';

/** Every supported tool. Add a new reader here. */
export const SOURCES: readonly Source[] = [claudeCode, codex, chatgpt];
