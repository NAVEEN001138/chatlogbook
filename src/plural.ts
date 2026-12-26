/** `1 prompt`, `2 prompts`; `other` is for words that do not simply take an "s". */
export function plural(count: number, word: string, other = `${word}s`): string {
  return `${count} ${count === 1 ? word : other}`;
}
