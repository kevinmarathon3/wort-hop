# Family Hub JSON format

The data repository's default branch is the source of truth. Use UTF-8 JSON with one file per record under `entries/`. The file name is its lowercase UUID v4 followed by `.json`.

| File | Purpose |
| --- | --- |
| [family.schema.json](family.schema.json) | Schema for `family.json`. Holds stable member IDs and display names. Keep the IDs when changing names. |
| [entry.schema.json](entry.schema.json) | Schema for an `entries/<id>.json` record. Use the same schema for all entry types. |

## Example reminder

```json
{
  "schemaVersion": 1,
  "id": "047fa88a-175e-4569-ba59-db1170ce37ad",
  "type": "reminder",
  "title": "Water the plants",
  "details": "",
  "createdAt": "2026-11-26T18:00:00Z",
  "updatedAt": "2026-11-26T18:00:00Z",
  "dueDate": "2026-11-28",
  "dueTime": "18:00",
  "assigneeIds": ["member-1"],
  "priority": "normal",
  "status": "open",
  "list": "",
  "projectId": null,
  "recurrence": { "frequency": "weekly", "interval": 1, "until": null },
  "completedAt": null,
  "completedOccurrences": [],
  "reminders": [
    {
      "id": "32e63f2b-4845-45ae-8c15-ec3c13bb5943",
      "offsetMinutes": 60,
      "notifyAt": "2026-11-28T23:00:00Z"
    }
  ]
}
```

## Date and recurrence rules

- `createdAt`, `updatedAt`, `completedAt` and `notifyAt` are UTC timestamps ending in `Z`, with optional millisecond precision. Keep the original `createdAt` when editing an entry. Set `updatedAt` on every change.
- `dueDate` is a Mexico City calendar date, `YYYY-MM-DD`. `dueTime` is local 24-hour `HH:mm`, or `null` for an all-day entry. Appointments, reminders and milestones require a date. An appointment uses these fields for its start. All-day items use 09:00 Mexico City time as their notification anchor.
- Recurrence starts on `dueDate`, repeats every `interval` days, weeks, months or years, and ends after the inclusive `until` date if one is set. Generate dates from the original anchor in `America/Mexico_City`. A monthly or yearly occurrence on a missing day uses the last applicable day of that month. For example, a January 31 monthly series uses February 28 or 29 and returns to March 31.
- For each reminder, `notifyAt` is the first occurrence's UTC timestamp minus `offsetMinutes`. Derive later reminder timestamps by using each occurrence's date and the same local time and offset. Keep reminder IDs stable when changing dates. Recompute `notifyAt` whenever the anchor date or time changes.
- `status: "done"` completes a one-time entry or the entire recurring series. It requires `completedAt`. Other statuses use `completedAt: null`. To complete just one recurrence, keep the series status and add `{"date":"YYYY-MM-DD","completedAt":"…Z"}` to `completedOccurrences`. Each date must correspond to a unique occurrence. Use `[]` when there is no recurrence, and remove completion dates outside any edited recurrence rule.
- `assigneeIds` references `family.json` member IDs. Use an empty array for an unassigned entry. A task or milestone can reference a project UUID with `projectId`. A task or shopping item can use `list` for a named list. Use an empty string for the default list. If a project is deleted, linked milestones and tasks remain available under **Unlinked milestones and tasks**.

## Edit a single entry

1. Confirm the repository is private. Read `family.json` and the target entry on the default branch. On create, generate a UUID v4 and initialize every schema field. Preserve IDs and unrelated fields on updates.
2. For an update or deletion through GitHub's Contents API, send the file's current blob `sha`. Omit `sha` when creating a new file. For a rejected write, re-read the entry and reconcile changes before retrying. Use a generic commit message with the ID and keep personal details in the entry body.
3. Validate the schema and the cross-field rules above before writing. The browser reads a single Git snapshot during refresh and supports up to 2,000 entry files and 180,000 UTF-8 bytes per JSON file. If an entry is unreadable, correct it in GitHub and refresh the planner.

## ChatGPT requests

Use a `note` with a nonempty `details` field and `chatgptRequest: { "response": "" }` to queue a request. Leave dates, the project and recurrence `null`, set `status` to `open`, and set `completedAt` to `null`. Keep ordinary notes free of the `chatgptRequest` field.

- `open` means **Queued**. Editing and sending the request again sets this status and clears its previous response.
- `in_progress` means **Needs input**. Put the specific question or blocker in `chatgptRequest.response` and leave `completedAt` as `null`. The next run waits until a family member sends it again.
- `done` means the requested work was saved. Put a short summary in `chatgptRequest.response` and set `completedAt` and `updatedAt` to the UTC completion timestamp. Save the planner edits and completion together in one Git commit whenever the connected tools support it.

Responses have a 2,000-character limit. Preserve the original entry ID, title and request text when recording a result.

## Activo visits

An Activo request is an undated `note` with the `activo` object and exactly two distinct family member IDs in `assigneeIds`. Set `activo.visitDate` and optional `preferredTime` to the requested visit. `activo.openDate` and `openTime` specify when to start checking or book, in `America/Mexico_City`, on or before the requested visit. Initialize `confirmations` to `[]` and `status` to `open`.

Add a confirmation only for the person whose pass was actually confirmed by AgendaPro or by the family. Each confirmation has `memberId`, actual visit `date`, actual visit `time`, optional `reference` as a string, and a UTC `confirmedAt` timestamp. Preserve the other person's confirmation on updates. The request is `in_progress` with one pass and `done` only after both, at which point set `completedAt`. Family Hub displays each confirmed pass on the calendar and joins two confirmations at the same time into one appointment for both people. Keep the entries in this single request file when updating from ChatGPT.

[GitHub Contents API](https://docs.github.com/en/rest/repos/contents)
