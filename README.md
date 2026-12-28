# chatlogbook

[![CI](https://github.com/NAVEEN001138/chatlogbook/actions/workflows/ci.yml/badge.svg)](https://github.com/NAVEEN001138/chatlogbook/actions/workflows/ci.yml)

Some courses ask for a log of every AI prompt you used: the date, the tool, the prompt, the answer, and what you did with it. `chatlogbook` builds that log from the chats that are already on your computer, after the work is done.

It fills in the date, tool, model, prompt and answer. **You** write the aim, the changes and the reflection. The tool never writes those for you.

- Reads **Claude Code**, **Codex** and **ChatGPT exports**.
- Writes **Markdown** and **Word**.
- Runs only on your computer. It has no network code, no account and no telemetry.

It is for students whose course requires a prompt log, above all in programming courses. Teachers can publish one [template file](docs/templates.md) for a whole class.

Status: version 0.1.0, an early version without a release on npm. See [Limits](#limits) before you rely on it.

## Start in 60 seconds

You need [Node.js](https://nodejs.org) 22.13 or later. The package is not on npm yet, so install it from this repository:

```sh
git clone https://github.com/NAVEEN001138/chatlogbook.git
cd chatlogbook
npm ci
npm pack
npm install --global ./chatlogbook-0.1.0.tgz
```

Then go to the folder where you want the log:

```sh
chatlogbook list --project path/to/assignment    # see which chats there are
chatlogbook collect --project path/to/assignment # choose chats, get a draft
chatlogbook answer                               # write your answers, one question at a time
chatlogbook check                                # see what is still empty
chatlogbook render                               # write ai-log.md and ai-log.docx
```

`answer` shows each prompt and asks what your course wants to know:

```text
--- Prompt 2 of 6, 2026-11-02 09:13, Claude Code 2.1.0 (claude-sonnet-5) ---
Prompt: What happens when days_late is negative? | I think it should be 0
Output: Now it returns a negative fine, which is wrong. Use `max(days_late, 0)`: | days_late | before | after | | --- | --- | --- | | -3 | -0.75 | 0.0 | | 4 | 1.0 | 1.0 |

Aim: What did you want to achieve with this prompt?
(/same uses your answer from prompt 1)
>
```

Every answer is saved at once. Press Enter to skip a question, type `/back` to return, `/out` to leave the prompt out of the log, or `/quit` to stop and go on later. `/same 3` uses **your own** earlier answer again for a run of follow-up prompts. The tool never suggests an answer.

You can also edit `ai-log.draft.json` in a text editor. Write your answers between the quotes under `"about"` and `"student"`.

For ChatGPT, first [export your data](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data), then add `--export <the zip file>` to `list` and `collect`.

To try it without your own chats, use the invented ones in [`examples/`](examples/README.md).

## What the log looks like

This is a part of [`examples/ai-log.md`](examples/ai-log.md), made from invented chats:

> ## What this log covers
>
> **This is a self-report. It does not prove authorship or completeness.**
>
> - Chats found: 4. Included: 3. Left out: 1.
> - Prompts in this log: 5. Left out by the student: 1.
> - Dates and times are in the time zone UTC.
> - Private parts hidden and marked in the text: password: 1, email: 1, home folder: 1.
>
> Not included from the chats in this log:
>
> - tool calls and their results: 1
> - thinking (hidden reasoning) blocks: 2
> - abandoned branches (edited or regenerated messages): 1
> - attachments and images: 0
>
> ### Prompt 4
>
> **Prompt**
>
> ```text
> The email test fails. My settings are SMTP_PASSWORD=[hidden: password] and the sender is [hidden: email]
> ```

## Commands

| Command   | What it does                                                          |
| --------- | --------------------------------------------------------------------- |
| `list`    | Shows the chats found, with id, date, tool, prompts, title and folder |
| `collect` | Copies the chats you choose into the draft                            |
| `answer`  | Asks you every empty question, one at a time                          |
| `check`   | Lists empty answers and private text in what you wrote                |
| `render`  | Writes the log as Markdown and Word                                   |

`chatlogbook <command> --help` shows all options. The most useful ones:

| Option                              | Works with        | Meaning                                                          |
| ----------------------------------- | ----------------- | ---------------------------------------------------------------- |
| `--project <folder>`                | `list`, `collect` | Only chats that worked in this folder                            |
| `--from`, `--to <YYYY-MM-DD>`       | `list`, `collect` | Only prompts on these days                                       |
| `--source <name>`                   | `list`, `collect` | `claude-code`, `codex` or `chatgpt`                              |
| `--hide <words>`, `--hide-file <f>` | `collect`         | Also hide names or words that only you know                      |
| `--template <name or file>`         | all but `list`    | `general`, `utrecht-style`, `maastricht-style`, or a course file |

**Run `collect` as often as you like.** It adds new prompts and never changes your answers, never deletes an entry, and keeps your version when you edited a prompt or answer yourself.

**To leave a prompt out**, set `"include": false`. The log counts it as left out.

Exit codes: `0` success, `1` `check` found something to fix, `2` wrong use, or a file that cannot be read or saved, `3` an unexpected error.

## Hiding private text

Before anything is written, these parts are replaced with a visible marker such as `[hidden: email]`: keys and tokens, private key blocks, passwords, one-time codes, email addresses, phone numbers, card and bank account numbers, some identity numbers, home folder paths, your username, and your own list of words.

**This can miss things.** It knows common patterns, not meaning. It does not know the names of people, addresses, or a password without a word such as "password" next to it. We wrote 42 new invented examples to test the rules: 31 came out right. Those were then used to improve the rules, so the result is better now, but nobody has measured by how much. [`test/corpus/missed.txt`](test/corpus/missed.txt) lists what is known to be missed. It can also hide something harmless. Read the whole log before you hand it in.

The draft holds your chats as plain text. Keep it out of shared folders and out of git.

## Limits

- **It proves nothing.** You can leave chats out or edit the text. The log shows counts, but the draft is an ordinary file that you control.
- **The ChatGPT reader has only been tested with invented exports**, not with a real one. An earlier build of the Claude Code and Codex readers was tried on the real history of one computer, where only counts were checked. The current build, with its commands and its rules for hiding, has only run on invented chats.
- The automatic tests run on Linux, macOS and Windows with invented chats. It has been used by hand on Windows only.
- These file formats are not documented by their makers and can change at any time.
- It only sees chats that are still on this computer. Claude Code deletes old chats after a while ([`cleanupPeriodDays`](https://code.claude.com/docs/en/settings-reference)), so collect during the course, not only at the end.
- No readers yet for Claude.ai, Gemini, Copilot, Cursor or Antigravity.
- Tool calls, hidden reasoning, attachments and sub-agent chats are counted, not shown.
- The draft is a JSON file. If you edit it by hand, a missing quotation mark breaks it; the error message says where. `chatlogbook answer` avoids that.
- `utrecht-style` and `maastricht-style` follow the field order of public examples from [Utrecht University](https://students.uu.nl/sites/default/files/260715%20Example%20prompt%20log%20and%20AI%20statement.pdf) and [Maastricht University](https://www.maastrichtuniversity.nl/file/genai-diary-template-v20250122pdf). Neither university made, checked or approved them. Utrecht's example has short summaries of the output; this tool shows the full output.
- Always follow your own course's rules. Ask your teacher if this format is accepted.

## Other tools

Based on their public pages on 26 December 2026. We have not run them.

- [QuesKat](https://github.com/dozwa/queskat) is a desktop editor for theses. It also imports ChatGPT, Claude.ai and Claude Code chats and adds a list of AI use to your document. Choose it if you want to write the thesis itself in such an editor, or need Claude.ai chats.
- [Scholarly Prompt Lab](https://github.com/TheFrankOnuh/scholarly-prompt-lab) is a browser app for humanities research. It imports ChatGPT and Claude exports and drafts a methods report.
- [AI-Log-Hook](https://github.com/HungBil/AI-Log-Hook) and [Papex Logbook](https://www.npmjs.com/package/@papexlabs/logbook) record AI use from the day you install them. They suit a team that starts at the beginning of a project.

`chatlogbook` is narrower: a small command that works afterwards, without an editor, with the layout your course asks for.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). A new tool can be supported with one new file. Design decisions are in [docs/design.md](docs/design.md).

**Never paste real chats into an issue.** Report security problems as described in [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE)
