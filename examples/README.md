# Example

Everything here is invented: the student, the course, the chats and the password.

| File                                    | What it is                                                   |
| --------------------------------------- | ------------------------------------------------------------ |
| `history/claude`, `history/codex`       | Two small chat histories in the tools' own formats           |
| `chatgpt-export`                        | An export with two chats, one with nothing to do with school |
| `course-template.json`                  | A template that a teacher could publish                      |
| `ai-log.draft.json`                     | The draft, with the answers that "Sam" wrote                 |
| `ai-log.md`, `ai-log.docx`              | The finished log                                             |

To make it again, run these commands in this folder. In Git Bash on Windows, first run `export MSYS_NO_PATHCONV=1`.

```sh
chatlogbook list --data claude-code=history/claude --data codex=history/codex --export chatgpt-export
chatlogbook collect --all --out my-log.draft.json --project /home/sam/courses/cs101 --data claude-code=history/claude --data codex=history/codex --export chatgpt-export
chatlogbook collect 1add --out my-log.draft.json --export chatgpt-export --source chatgpt
chatlogbook answer my-log.draft.json
chatlogbook check my-log.draft.json
chatlogbook render my-log.draft.json
```

The second `collect` adds the ChatGPT chat about rounding by its id. Web chats have no project folder, so `--project` cannot choose them for you. The chat about a birthday cake stays out, and the log counts it.

Try another layout with the finished draft:

```sh
chatlogbook render ai-log.draft.json --template utrecht-style --out utrecht
chatlogbook render ai-log.draft.json --template course-template.json --out cs101
```

The times in `ai-log.md` are in UTC. Yours will be in your own time zone.
