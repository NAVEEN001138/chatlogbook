# Contributing

Thank you for helping. Small, focused changes are the easiest to review. For a larger change, open an issue first.

## Never share real chats

Do not put real chats, exports, names or keys in issues, tests or examples, not even your own. Invent the data and keep only the structure.

## Set up

You need Node.js 22.15 or later.

```sh
npm ci
npm run check         # format, lint, types, tests and build; takes less than a minute
npm run test:package  # packs, installs in a temporary folder and runs the example
```

`npm run format` fixes the formatting.

## Rules for the code

- Logic does not read files or print. Commands do that, through the `Context` they receive.
- Whatever is skipped has to be counted and reported.
- The tool never writes anything in a student's field.
- No network code. A test checks this.
- Every fixed bug gets a test that failed before the fix.
- A new runtime dependency needs a reason in `docs/design.md`.

## Add a reader for another tool

One new file is enough.

1. Create `src/sources/<tool>.ts` and export a `Source` (see `src/sources/source.ts`):

   ```ts
   export const mytool: Source = {
     id: 'mytool',
     tool: 'My Tool',
     defaultLocation: (_env, home) => path.join(home, '.mytool'),
     async *read({ location, report }) {
       report.found = true;
       for (const file of await findFiles(location, (name) => name.endsWith('.jsonl'))) {
         const chat = new ChatBuilder('mytool', 'My Tool', chatId('mytool', file));
         // For each record, in order:
         //   chat.addPrompt({ key, at, text })   the student typed something
         //   chat.addAnswer(text, model)         visible text from the AI
         //   chat.omit('toolCalls')              anything that is not logged
         const result = chat.build();
         if (result.exchanges.length > 0) yield result;
         else report.chatsWithoutPrompts++;
       }
     },
   };
   ```

2. Add it to the list in `src/sources/index.ts`, and its name to the help text in `src/commands/list.ts`.
3. Add tests with invented records to `test/sources.test.ts`.

Take care of these points; each one was a real problem in an existing reader:

- **Who wrote it?** Apps store their own text as "user" messages: reminders, summaries, finished tasks. Use `readUserText`.
- **What is missing?** Look for prompts in unusual places, such as a queue of messages typed while the AI was busy.
- **Sub-agents.** Chats that the AI started are not the student's. Count them.
- **Doubles.** Some tools write a message twice, or copy a chat. `key` must be the same for the same message.
- **Memory.** Use `readLines` or `readJsonArray`, and hold one chat at a time.
- **Never shorten a text.**

To check a reader on your own history, print only counts.

## Change what is hidden

Add lines to `test/corpus/hide.txt` (the secret is marked) and to `test/corpus/keep.txt` first. Then change `src/redact/`. A rule that hides more needs lines that show what must stay readable. If a case cannot be solved, put it in `missed.txt`.

## Add a course layout

Layouts of single courses do not need a code change: see [docs/templates.md](docs/templates.md).

## Commits

Use a short subject in the imperative ("Read Gemini exports") and say in the body why the change is needed. By contributing you agree that your work is published under the [MIT licence](LICENSE).
