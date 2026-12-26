# Design

## Goal

Turn chats that already exist into the log a course asks for, without writing anything for the student and without hiding what is missing.

## How it fits together

```text
sources/   one reader for each tool          -> Chat (prompts with answers, and counts)
select.ts  project folder and dates
redact/    hides private text
dedupe.ts  finds copies of a prompt
draft/     the file the student edits, and merging into it
check.ts   what is missing
template/  which fields the log has
render/    log.ts decides the content; markdown.ts and docx.ts only format it
commands/  files, terminal and options
```

Everything except `io/`, `sources/` and `commands/` is free of input and output, so it can be tested without files.

## Decisions

**A prompt is only logged when the student typed it.** Coding agents store their own messages in the same place and with the same role. The readers use what the tool recorded about the author, and otherwise the wrappers around the text (`sources/app-text.ts`). What is skipped is counted.

**Prompts typed while Claude Code is busy are stored as attachments** (`queued_command`), not as messages. A reader that only looks at messages misses them.

**Branches.** ChatGPT stores edited and regenerated messages as a tree. The reader follows the branch that ChatGPT shows (`current_node`) and counts the others. In Claude Code, prompts from before a rewind stay in the log: the student did send them.

**Text of the AI between tool calls belongs to the answer.** So does an answer that arrives after an automatic message, such as a finished background task.

**Ids never contain chat text.** An entry id is a hash of the tool, the chat id and the message id (or time). It stays the same when the chat goes on.

**Copies.** A chat can exist twice because it was forked, moved, or imported into another tool. An import may shorten answers and change times. Equal prompts are not enough to call something a copy, because a student may ask two tools the same question. So one of these must be true:

- it is the same message of the same tool, and one answer continues the other;
- prompt and answer are equal, or one answer contains the other;
- three prompts in a row are equal, and at least half of the answers share a long line.

The version from the tool with the earliest time is kept. The number of copied chats is in the log.

**Nothing is deleted from a draft.** `collect` adds and updates entries. When the text of an entry differs from its stored fingerprint, the student edited it, and that version is kept. The log says how many were edited. This is a courtesy to the reader, not protection: a student can change the fingerprint.

**The student's own hidden words are not stored**, because the list would reveal them. Only their number is. `collect` refuses to go on with fewer words than before, since that would bring hidden text back.

**`--project` cannot check web chats**, which record no folder. `collect --all --project` therefore leaves them out and says so. Otherwise private web chats could end up in a course log.

**Hiding.** A missed password is worse than a false alarm. There are three kinds of rules:

- Patterns for text with a fixed form, such as a GitHub token or an email address.
- Numbers with a check digit: cards (Luhn), IBAN (mod 97) and Aadhaar (Verhoeff). Numbers without one are only hidden after a word such as "call" or "SSN".
- A scanner for values that belong to a name (`redact/named.ts`). It reads the name, how the value follows it, and the value. `DB_PASSWORD=letmein` is hidden, `password=password_input` and `password_hash = ...` are not. A key must look like one, because "key" and "token" are common words in code; a password need not.

"My password is <plain word>" has no complete solution. The rule: the word is taken for the password, unless it is in a list of words that describe one ("wrong", "hashed", "required"), has an ending such as -ed, -ing, -ly or -able, or is followed by more of a sentence. So "my password is secret" and a sentence of several plain words are missed.

Every rule looks at a limited number of characters, and a test runs 200 KB of hostile text through all of them. The cases are in `test/corpus/`: `hide.txt`, `keep.txt`, and `missed.txt` for the known gaps. A username that is also an everyday word ("will") is only hidden in paths, and the student is told.

**Answers.** `answer` asks what the template asks and stores what the student types. It never makes a suggestion. `/same` copies the student's own earlier answer, only on request and never over another answer. Lines that arrive together are one pasted answer. The draft is saved after each answer, but not when another program changed the file in the meantime.

**Counts of what is missing are per chat.** They include prompts that the student switched off, because a log that says "0 images" about a chat with an image would be wrong. What belonged to a deleted prompt is unknown, so the log says that it is not counted.

**Time.** All times in a draft use one time zone, which the log names once. It stays the same when the student collects again somewhere else.

**Characters that hide something.** Control characters and the marks that override or isolate text direction (U+202A to U+202E, U+2066 to U+2069) can make a log look different from what it contains. Markdown and Word both show them by number, for example `[U+202E]`. Joiners in emoji and Persian or Indic words stay, and so do the ordinary direction marks of Arabic and Hebrew.

**Markdown.** Prompts and answers are in code blocks with a fence longer than any run of backticks inside. All other text is escaped. Tests read the result with a Markdown parser and compare it with the input.

**Word.** Tests read the file back with a strict XML parser. Word refuses files with raw control characters, which is one more reason to show them by number.

**Untrusted input.** Lines and chats have a size limit. Zip entries are never written to disk. Control characters are removed before a title is shown in the terminal.

**Memory.** Files are streamed. `list` holds no messages, and `collect` holds only the chosen chats. Rendering builds the whole log in memory.

## Runtime dependencies

| Package | Reason                                                                                                   |
| ------- | -------------------------------------------------------------------------------------------------------- |
| `docx`  | Writing a correct Word file by hand is a project of its own                                              |
| `yauzl` | Reads a zip from its index, so large photos in an export are skipped; checks sizes; one small dependency |

Codex packs old chats as `.jsonl.zst`. Node 22.15 and later can open them without a package. On older versions they are reported as not read.

## Changes from the first plan

- Antigravity has no reader yet.
- `answer` was added, because editing JSON by hand is hard for many students.
- `--data <source>=<folder>` was added, for histories in another place and for the examples.
- `check` also reports private text in the student's own answers.
- `render` does not replace existing files without `--force`, because students finish logs in Word.
- Very long texts in a table move to the end of the log.
