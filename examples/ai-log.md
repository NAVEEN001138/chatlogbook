# AI-use log

| Field | Value |
| --- | --- |
| Name | Sam Doe (invented) |
| Student ID | 0000000 |
| Course | CS101 Programming |
| Assignment | Library fines |

## What this log covers

**This is a self-report. It does not prove authorship or completeness.**

- Chats found: 4. Included: 3. Left out: 1.
- Prompts in this log: 5. Left out by the student: 1.
- Dates and times are in the time zone UTC.
- Claude Code: searched (all dates).
- Codex: searched (all dates).
- ChatGPT: searched (all dates).
- Chats that were deleted, or that are in other tools, accounts or computers, are not counted.
- Private parts hidden and marked in the text: password: 1, email: 1, home folder: 1.

Not included from the chats in this log:

- tool calls and their results: 1
- thinking (hidden reasoning) blocks: 2
- abandoned branches (edited or regenerated messages): 1
- attachments and images: 0
- messages written by the app, not typed by the student: 1

## Prompts

### Prompt 1

| Field | Value |
| --- | --- |
| Date | 2026-11-02 09:12 |
| Tool | Claude Code 2.1.0 |
| Model | claude-sonnet-5 |

**Aim**

Get a first version of the fine rule.

**Prompt**

```text
Write a Python function that returns the fine for a late library book. 0.25 per day, but never more than 10 euros. The file is [hidden: home folder]/courses/cs101/library-fines/fines.py
```

**Output**

````text
I added the function to `fines.py`:

```python
def fine(days_late: int) -> float:
    return min(days_late * 0.25, 10.0)
```

It multiplies the days by 0.25 and stops at 10.
````

**Changes made**

I renamed the parameter and added a docstring.

**Reflection**

The formula was right. I checked it by hand for 1, 40 and 41 days.

### Prompt 2

| Field | Value |
| --- | --- |
| Date | 2026-11-02 09:13 |
| Tool | Claude Code 2.1.0 |
| Model | claude-sonnet-5 |

**Aim**

Find out what happens with a book that is returned early.

**Prompt**

```text
What happens when days_late is negative? | I think it should be 0
```

**Output**

```text
Now it returns a negative fine, which is wrong. Use `max(days_late, 0)`:

| days_late | before | after |
| --- | --- | --- |
| -3 | -0.75 | 0.0 |
| 4 | 1.0 | 1.0 |
```

**Changes made**

Used the max() call as it was.

**Reflection**

I had expected the bug, and the table showed it clearly. My own test for -3 now gives 0.

### Prompt 3

| Field | Value |
| --- | --- |
| Date | 2026-11-03 20:00 |
| Tool | ChatGPT |
| Model | gpt-5 |

**Aim**

Understand a rounding surprise in my output.

**Prompt**

```text
Why does 0.1 + 0.2 give 0.30000000000000004 in Python?
```

**Output**

```text
Because 0.1 has no exact binary form. For money, use `decimal.Decimal` or whole cents.
```

**Changes made**

None, I only read it.

**Reflection**

I looked up decimal in the Python docs to confirm this. I store cents as whole numbers now.

### Prompt 4

| Field | Value |
| --- | --- |
| Date | 2026-11-04 18:40 |
| Tool | Claude Code 2.1.0 |
| Model | claude-sonnet-5 |

**Aim**

Find out why the email test failed.

**Prompt**

```text
The email test fails. My settings are SMTP_PASSWORD=[hidden: password] and the sender is [hidden: email]
```

**Output**

```text
The test connects before the server is ready. Wait for the port first. Also move the password out of the code, and change it, because it is now in this chat.
```

**Changes made**

Added a wait before connecting. Moved the password to an environment variable.

**Reflection**

The advice worked. I should not have pasted a password into a chat, so I changed it.

### Prompt 5

| Field | Value |
| --- | --- |
| Date | 2026-11-05 14:00 |
| Tool | Codex 0.99.0 |
| Model | gpt-5-codex |

**Aim**

Get test ideas for edge cases.

**Prompt**

```text
Write three edge case tests for fine() with pytest
```

**Output**

````text
# Tests

```python
import pytest
from fines import fine

@pytest.mark.parametrize("days, expected", [(0, 0.0), (40, 10.0), (-1, 0.0)])
def test_fine(days, expected):
    assert fine(days) == expected
```
````

**Changes made**

I removed one test and wrote one for exactly 40 days.

**Reflection**

Two of the three cases were already in my own tests. The one for 40 days was new to me.
