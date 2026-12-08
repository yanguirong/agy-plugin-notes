---
name: notes
description: >-
  Manage sticky notes, Kanban tasks, due dates, cron schedules, and background
  workspace task dispatches in Smart Sticky Notes (智能便签). Use when the user
  wants to open the notes board, create or update a note/todo, move Kanban
  lanes, or run a note task in a project workspace.
---

# 智能便签 (`agy-plugin-notes`)

Use the `agy-plugin-notes_notes` MCP server tools to view, create, organize, and execute sticky notes and Kanban tasks.

## Opening the Interactive Board

- Call `open_notes_board` (all parameters optional: `view` = `"wall" | "kanban" | "calendar"`, `noteId`, `lane`, `search`, `workspace`).
- Calling `open_notes_board` with `{}` opens the board in the side panel beside the current conversation (the user can also open it full-page from **Plugins > 智能便签** in the left sidebar).

## Managing Notes & Tasks

1. **Inspect existing notes**: Call `notes_list` (optionally passing `{ workspace, kind }` where `kind` is `"note"` for Paper Wall plain notes/prompts, `"task"` for Kanban tasks, or `"all"`) for compact summaries, then `notes_get({ note_id })` for the full Markdown body, attachments, and latest run summary.
2. **Create a note or task**: Call `notes_create({ title, text, color, laneStatus, dueAt, workspace })`.
   - Omit `laneStatus` for a plain sticky note / prompt on the Paper Wall (`纸卡墙`, kept separate from Kanban tasks).
   - Pass `laneStatus` (`"backlog" | "todo" | "running" | "done" | "failed"`) to create a Kanban task note (`看板`, shown only in Kanban and Calendar); pass `workspace: "__none__"` to configure a No Project task that runs without binding a code workspace.
3. **Update / pin / archive**: Call `notes_update` or `notes_set_pinned`. Never rewrite a user-written note's body, title, or color unless the user asked for it.
4. **Delete**: Call `notes_delete` only when explicitly asked.
5. **Dispatch a task note**: Call `notes_task_dispatch({ note_id })` to start a background conversation in the note's bound workspace project and link the user with `[查看执行会话](conversation://<id>)`.

## Background Task Execution Protocol

When you are running inside a conversation started by a dispatched note (prompt starts with `⇲ <title>`):

1. Call `notes_get({ note_id })` first to read the full note text and any prior run summary.
2. Read any local attachment file paths listed in the prompt with `read_file` if screenshots/files are attached.
3. Complete the requested work in the target workspace without altering the note's body/title/color.
4. Finish by calling `notes_task_report({ note_id, ok, summary })` so the Kanban card transitions cleanly to `已完成` (`done`) or `已失败` (`failed`) and releases its execution lease.
