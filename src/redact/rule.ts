/** What kinds of private text can be hidden. The names appear in the log, inside the marker. */
export const HIDDEN_KINDS = [
  'private key',
  'key',
  'password',
  'email',
  'phone number',
  'home folder',
  'username',
  'word',
] as const;

export type HiddenKind = (typeof HIDDEN_KINDS)[number];
export type HiddenCounts = Partial<Record<HiddenKind, number>>;

export const marker = (kind: HiddenKind): string => `[hidden: ${kind}]`;

export interface Rule {
  kind: HiddenKind;
  /** Must have the g flag. A group named `secret` hides only that part (and needs the d flag). */
  regex: RegExp;
  /** Runs the slow `regex` only when this cheap test matches somewhere. */
  onlyIf?: RegExp;
  /** A last check that a pattern cannot express. `before` is the text just before the match. */
  accept?: (match: RegExpExecArray, before: string) => boolean;
}
