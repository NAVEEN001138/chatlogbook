# Course templates

A template decides which fields the log has, in which order, and which ones the student must fill in. A teacher can publish one JSON file, and every student uses it like this:

```sh
chatlogbook collect --template cs101.json
```

The draft remembers the template, so `check` and `render` use it too. Keep the file where it was, or pass `--template` again.

A complete example is [`examples/course-template.json`](../examples/course-template.json).

## Settings

| Setting   | Needed | Meaning                                                                                        |
| --------- | ------ | ---------------------------------------------------------------------------------------------- |
| `format`  | yes    | Always `"chatlogbook-template/1"`                                                              |
| `name`    | yes    | A short name for the template                                                                  |
| `title`   | yes    | The title at the top of the log                                                                |
| `intro`   | no     | A text under the title                                                                         |
| `layout`  | no     | `"forms"` (default): one form for each prompt. `"table"`: one table with a row for each prompt |
| `page`    | no     | `"portrait"` (default) or `"landscape"`, for Word                                              |
| `about`   | no     | Fields about the student and the assignment, at the top                                        |
| `fields`  | yes    | The fields of each prompt, in order                                                            |
| `closing` | no     | Longer answers about the whole assignment, at the end                                          |

### `about` and `closing`

Each item has a `label` (shown in the log) and a `key` (the name in the draft: letters and digits only). Optional: `required` (`true` or `false`) and `help`, the question that `answer` asks.

### `fields`

Each item has a `label` and a `value`. These values are filled in by the tool:

| Value          | Meaning                             |
| -------------- | ----------------------------------- |
| `number`       | Number of the prompt in the log     |
| `date`         | Date and time                       |
| `tool`         | Tool and version                    |
| `model`        | Model, when the tool recorded it    |
| `toolAndModel` | Tool, version and model together    |
| `prompt`       | The prompt. Every template needs it |
| `output`       | The answer. Every template needs it |

Everything else is written by the student. Choose your own name after `student.`, for example `student.verdict`. These fields can also have `required` and `help`. Write `help` as a question: `answer` shows it to the student.

In a table, a prompt or answer longer than 600 characters or 12 lines moves to the end of the log. It is shown there in full, and the table refers to it.

## What a template cannot change

Every log has a part called "What this log covers", with the counts and the sentence "This is a self-report. It does not prove authorship or completeness." A template cannot remove it.

## When something is wrong

The tool checks the file and lists all mistakes at once, for example:

```text
Error: cs101.json has mistakes:
  - fields[1] has the unknown value "promt". Known: number, date, tool, model, toolAndModel, prompt, output, student.<name>
  - fields must contain the value "prompt"
```
