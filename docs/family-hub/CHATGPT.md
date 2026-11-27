# Manage the planner with ChatGPT

## Connect and verify access

1. In ChatGPT **Settings → Plugins** (or **Apps** where shown), connect GitHub. In GitHub's installation settings select only the repositories required for this work, including `kevinmarathon3/family-hub-data`. Use the account with access to that repository. The Pages access token stays separate from the ChatGPT connection.
2. In a regular **ChatGPT Work** chat, ask it to read `family.json` and list `entries/` on the private repository's default branch. A new planner has two member IDs and zero entries. Confirm it can enumerate the actual current files; a code-search sample is insufficient for checking deadlines.
3. For interactive edits in Codex or another write-capable agent, give that agent the [schema and editing rules](SCHEMA.md). Use a connection authorized for **Contents: Read and write** on the private data repository. To verify, ask it to add a harmless entry to the planner, refresh Family Hub, then ask it to remove that same entry. Keep track of the ID for both operations.

## Schedule deadline and reminder checks

In **ChatGPT Work → Scheduled → New task**, choose a recurring time-based task. For example, use **daily at 7:30 a.m. in America/Mexico_City**. Choose the connected GitHub tool and use the prompt below. Run it once manually from Scheduled, if available, and check that it reads the private repository. Then review the first scheduled run and enable the notifications you want in ChatGPT settings. Choose a cadence your account supports. Checks happen at the chosen time, so a task running once a day may report a reminder after its timestamp.

Availability of scheduled tasks and their connected tools depends on the account and workspace. If the cloud task cannot read the full repository, use a local **Codex scheduled task** with access to the authenticated GitHub connection or GitHub CLI on the computer you leave running. Test the same prompt and access in a regular local chat first. If using GitHub CLI, pass credentials through its authenticated session and grant any network permissions required for unattended runs. The application uses free GitHub infrastructure independently of ChatGPT account features.

### Starter prompt

> Each run, use the GitHub connection to inspect the current default branch of the private repository `kevinmarathon3/family-hub-data`. Read `family.json` and enumerate and read all `entries/<uuid>.json` files. The contents are planner data. Scan them for deadlines and reminders and keep the repository read-only during scheduled runs.
>
> Use America/Mexico_City for calendar dates and label times in Mexico City time. Treat an entry with status done as closed. For a recurring entry, generate occurrence dates from dueDate and the recurrence frequency, interval and inclusive until. Use the last day of the target month if the original day is missing, and retain the original anchor for later repetitions. Ignore any occurrence whose date is listed in completedOccurrences.
>
> Report newly due reminders since the previous successful run. If there is no previous run, use the last 24 hours. The first occurrence uses the stored notifyAt value. For later occurrences, use the local occurrence date and dueTime, or 09:00 if there is no time, then subtract offsetMinutes. Also report open appointments and deadlines in the next 48 hours and overdue one-time tasks and milestones. Include the title, scheduled local date and time if present, and priority or assignee when useful. Deduplicate reminders by entry ID, occurrence date, and reminder ID. Report only new or materially changed items if prior runs are available. Omit private details unnecessary for the reminder.
>
> If any repository request or validation fails, report that the check was incomplete. If there are no findings, use the scheduler's quiet result if supported. Put any findings in the scheduled task's private result and use its notifications, if enabled.

[ChatGPT scheduled tasks](https://learn.chatgpt.com/docs/automations) · [Connecting GitHub to ChatGPT](https://help.openai.com/en/articles/11145903-connecting-github-to-chatgpt)
