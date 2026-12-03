# `@zzerx/dsh-plugin-notes@0.6.0` Complete Reverse-Engineering & Migration Reference

> Source analyzed (read-only):
> - Package: `$DSH_HOME/profiles/desktop/node_modules/@zzerx/dsh-plugin-notes` (`v0.6.0`, MIT, author `0x7A7A`)
> - Host bundle & types: `lib/index.js`, `lib/types/**/*.d.ts`, `cordis.patch.yml`, `package.json`, `README.md`
> - Client bundle & embedded CSS Modules: `lib/client.js` (`notes-board.module.css`, `notes-editor.module.css`, `notes-controls.module.css`, `notes-entry.module.css`)
> - Live DSH storage & assets (read-only): `$DSH_HOME/storages/notes/`, `$DSH_HOME/notes-assets/`

---

## 1. On-Disk Storage & One-Click DSH Import Specification

### 1.1 `$DSH_HOME` Root Resolution

`resolveNoteAssetsRoot` and DSH's storage hub resolve the DSH home directory via:

```ts
const dshHome = process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh');
// Example on Windows: %USERPROFILE%\.dsh
```

### 1.2 Directory & File Layout Under `$DSH_HOME`

```text
$DSH_HOME/ (~/.dsh/)
├── storages/
│   ├── notes/                              # Domain: "notes" (version: 1, layout: "per-record")
│   │   ├── notes/
│   │   │   └── <noteId>.json               # One JSON file per NoteRecord (UUID v4 filename)
│   │   └── leases/
│   │       └── <noteId>.json               # Active execution lease (ephemeral; deleted on settle/reset)
│   ├── notes.json                          # (Legacy pre-per-record fallback only; absent in modern DSH)
│   └── notes_webdav/                       # Domain: "notes_webdav" (lazy: created on first backup/restore)
│       └── meta/
│           └── meta.json                   # WebDAV watermark & last backup/restore status
├── notes-assets/                           # Binary store for pasted images & file attachments
│   ├── <uuid-v4>.png|jpg|jpeg|webp|gif|svg # Referenced in note.text as notes-asset:<uuid>.<ext>
│   └── <uuid-v4>.<ext1-10>                 # Referenced in note.text as notes-file:<uuid>.<ext>
├── profiles/
│   └── desktop/
│       └── cordis.patch.yml                # User config overrides under `- id: zzerx-notes` -> `config:`
└── settings.yaml                           # Legacy DSH 0.1.5/0.1.6 settings fallback (`zzerx-notes:`)
```

### 1.3 Exact On-Disk JSON Envelope (`per-record` Layout)

**CRITICAL FOR IMPORT**: `@deepseek-ai/dsh-storage-json` does **not** write a bare `NoteRecord` at the top level of `<noteId>.json`. Every file in `$DSH_HOME/storages/notes/notes/<uuid>.json` is wrapped in a `{ version, record }` envelope:

```json
{
  "version": 1,
  "record": {
    "id": "1145c5f0-fcc9-4950-9356-896614be7ca5",
    "title": "Fix role check on delete action",
    "text": "<img src=\"notes-asset:b25bbd3e-8008-47b1-8fc1-c8ce3bb224a2.png\" alt=\"\" width=\"65%\" />\\\nCheck where admin permission is validated before showing the delete button.",
    "pinned": false,
    "archived": false,
    "color": "yellow",
    "origin": "user",
    "createdAt": 1700000000000,
    "updatedAt": 1700000100000,
    "workspace": "D:\\projects\\demo-web-app",
    "lane": {
      "status": "done",
      "run": {
        "startedAt": 1700000050000,
        "by": "user",
        "finishedAt": 1700000100000,
        "ok": true,
        "summary": "已完成。\n\n1. ..."
      },
      "runs": [
        {
          "startedAt": 1700000050000,
          "by": "user",
          "finishedAt": 1700000100000,
          "ok": true,
          "summary": "已完成。\n\n1. ..."
        }
      ]
    }
  }
}
```

Plain (non-task) note on disk (`<uuid>.json` — no `lane`, no `workspace`):

```json
{
  "version": 1,
  "record": {
    "id": "1f49c09e-cd4b-4c50-b5c2-cf8d067b38d2",
    "title": "Project checklist",
    "text": "\\- Verify build and tests before finishing.",
    "pinned": false,
    "archived": false,
    "color": "yellow",
    "origin": "user",
    "createdAt": 1700000000000,
    "updatedAt": 1700000000000
  }
}
```

#### Legacy Whole-Unit Fallback (`$DSH_HOME/storages/notes.json`)

If `storages/notes/notes/` does not exist, check `$DSH_HOME/storages/notes.json`:

```json
{
  "unit": { "name": "notes", "version": 1 },
  "global": null,
  "tables": {
    "notes": { "<noteId>": { /* NoteRecord */ } },
    "leases": { "<noteId>": { /* TaskLease */ } }
  }
}
```

### 1.4 Observed Storage Semantics (`$DSH_HOME`)

- **Note records in `storages/notes/notes/`**: Each `<uuid>.json` holds one active or archived `NoteRecord` (`origin: "user"` or `"agent"`). Notes with `lane` appear in both Paper Wall (`纸卡墙`) and Kanban (`看板`); plain sticky notes without `lane` appear in Paper Wall (`纸卡墙`) and count toward the header total, but not in Kanban.
- **Active leases in `storages/notes/leases/`**: Ephemeral `<noteId>.json` lease files exist only while a task is actively running.
- **Asset files in `notes-assets/`**: Image and file attachments named `<uuid>.<ext>` referenced via `notes-asset:<uuid>.<ext>` or `notes-file:<uuid>.<ext>`.
- **WebDAV domain (`storages/notes_webdav`)**: Created lazily on first backup/restore (`exists: false` until configured). (Note: any importer reading `zzerx-notes.config.webdav.password` from `cordis.patch.yml` MUST redact it from logs/UI responses.)

### 1.5 One-Click Import Algorithm for `agy-plugin-notes`

1. Resolve `$DSH_HOME` (`process.env.DSH_HOME || path.join(os.homedir(), '.dsh')`).
2. Scan `$DSH_HOME/storages/notes/notes/*.json` (ignoring `*.tmp` and `*.bak.*`).
   - Parse JSON; require `doc.version === 1 && typeof doc.record === 'object'`.
   - Validate/normalize `doc.record` with `noteRecordSchema` defaults (`archived: false`, `color: normalizeNoteColor(r.color) ?? 'yellow'`, `origin: r.origin ?? 'user'`).
   - If an imported note has `lane?.status === 'running'` with an open run (`lane.run && lane.run.finishedAt === undefined`), settle it as `{ ...lane.run, finishedAt: now, ok: false, summary: '导入时重置未完成执行' }` and set `lane.status = 'todo'` so it is not stuck in `running` without a live session.
   - Deduplicate/merge by `note.id` (keep newer `updatedAt` or upsert).
3. Copy referenced (or all valid `<uuid>.<ext>`) files from `$DSH_HOME/notes-assets/` into `agy-plugin-notes`'s asset directory, preserving exact `<uuid>.<ext>` filenames so all `notes-asset:<uuid>.<ext>` and `notes-file:<uuid>.<ext>` references in `note.text` continue working with zero Markdown rewriting.
4. Optionally inspect `$DSH_HOME/profiles/*/cordis.patch.yml` (entry `id: zzerx-notes` -> `config`) for `defaultTitle` and `webdav` settings (excluding DSH-specific `entry`/`openMode`).

---

## 2. Exact Data Structures & Visual Design Tokens

### 2.1 Core TypeScript Types (`src/types.ts` & `src/domain.ts`)

```ts
export const NOTE_COLORS = ['yellow', 'blue', 'green', 'pink', 'purple', 'gray'] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];
export const DEFAULT_NOTE_COLOR: NoteColor = 'yellow';

export const NOTE_ORIGINS = ['user', 'agent'] as const;
export type NoteOrigin = (typeof NOTE_ORIGINS)[number];

export type TaskStatus = 'backlog' | 'todo' | 'running' | 'done' | 'failed';

export interface NoteRun {
  readonly startedAt: number;              // epoch ms
  readonly finishedAt?: number;            // epoch ms; undefined while running
  readonly ok?: boolean;                   // true = done, false = failed/reset/takeover
  readonly summary?: string;               // Markdown summary written by agent or system
  readonly by?: 'user' | 'schedule';       // defaults to 'user'; timeout reaper only claims 'schedule'
}

export interface NoteModelSelection {
  readonly provider: string;
  readonly model: string;
  readonly reasoningEffort?: string;
}

/** Presence of `lane` makes a note a Task Note; plain sticky notes omit `lane`. */
export interface NoteLane {
  readonly status: TaskStatus;
  readonly run?: NoteRun;                  // Latest/active execution frame
  readonly runs?: readonly NoteRun[];      // Settled run history (capped at last 30 items)
  readonly agentPreset?: string;           // Omitted = host default preset
  readonly model?: NoteModelSelection;     // Omitted = host default model
}

export const SCHEDULE_MODES = ['once', 'interval', 'daily', 'weekly', 'monthly'] as const;
export type ScheduleMode = (typeof SCHEDULE_MODES)[number];

export interface NoteSchedule {
  readonly enabled: boolean;
  readonly mode: ScheduleMode;
  readonly at?: number;                    // Required when mode === 'once' (epoch ms)
  readonly everyMin?: number;              // Required when mode === 'interval' (integer >= 1)
  readonly time?: string;                  // Required when mode in 'daily'|'weekly'|'monthly' ('HH:mm')
  weekdays?: number[];                     // Required when mode === 'weekly' (sorted unique 0..6, 0=Sun..6=Sat)
  readonly monthDay?: number;              // Required when mode === 'monthly' (integer 1..31; clamps to month's last day)
  readonly endAt?: number;                 // Optional expiration timestamp (local day 23:59:59.999 ms)
  readonly nextAt: number;                 // Computed by host; 0 if never armed while disabled
  readonly lastFiredAt?: number;           // Epoch ms of last successful dispatch
  readonly lastResult?: string;            // Short Chinese status string (e.g. '已派发', '待规划中，未派发')
  readonly failureStreak?: number;         // Consecutive dispatch/run failures; auto-disables at 3
  readonly runCount?: number;              // Cumulative successful dispatches
}

export interface NoteRecord {
  readonly id: string;                     // UUID v4
  readonly title: string;                  // Defaults to config.defaultTitle ('新便签')
  readonly text: string;                   // Markdown + optional HTML <img width="..%" />
  readonly pinned: boolean;
  readonly archived: boolean;              // Default false
  readonly color: NoteColor;               // Default 'yellow'
  readonly origin: NoteOrigin;             // Default 'user'
  readonly lane?: NoteLane;                // Defined iff task note
  readonly dueAt?: number;                 // Local midnight epoch ms (00:00:00.000)
  readonly schedule?: NoteSchedule;        // Only valid when lane !== undefined; cleared if lane cleared
  readonly workspace?: string;             // Absolute folder path; REQUIRED to execute a task
  readonly createdAt: number;              // Epoch ms
  readonly updatedAt: number;              // Epoch ms
}

export interface TaskLease {
  readonly noteId: string;
  readonly sessionId: string;              // Conversation/session ID authorized to call notes_task_*
  readonly grantedAt: number;              // Epoch ms
}
```

### 2.2 Swimlane Definitions & Sticky Wall vs. Kanban Semantics

```ts
export const TASK_LANES = [
  { status: 'backlog', label: '待规划' },
  { status: 'todo',    label: '待办'   },
  { status: 'running', label: '进行中' },
  { status: 'done',    label: '已完成' },
  { status: 'failed',  label: '已失败' },
] as const;
```

- **Sticky Wall (`纸卡墙`, `view = 'grid'`)**: Displays **all** non-archived notes (`plain` + `task`), sorted by `pinned DESC, updatedAt DESC`. Task notes show a `TaskBadge` pill next to their title; archived notes are placed in a collapsible `已归档（N）` section at the bottom of the Paper Wall.
- **Kanban (`看板`, `view = 'lanes'`)**: Displays **only** non-archived notes where `note.lane !== undefined`, grouped into the 5 status columns (`groupNotesByLane`), preserving `pinned DESC, updatedAt DESC` order within each column. Plain notes (`lane === undefined`) and archived notes (`archived === true`) **never** enter Kanban columns.
- **Open Task Badge Count (`countOpenTasks`)**: Counts notes where `!note.archived && (note.lane?.status === 'todo' || note.lane?.status === 'running')`. Formatted as `''` when `0`, `'1'..'99'`, or `'99+'` when `> 99`.

### 2.3 Six-Color Palette & Exact Card Corner-Glow Gradients

From `src/client/core/note-colors.ts` (`$r` in `lib/client.js`):

| `id` | `label` | `paper` (Pastel Swatch) | `ring` (Corner Glow & Accent) |
| :--- | :--- | :--- | :--- |
| `'yellow'` (default) | `'黄'` | `#FFF1A6` | `#E3B341` |
| `'blue'` | `'蓝'` | `#BBD8F7` | `#5A8FD6` |
| `'green'` | `'绿'` | `#C3E6B0` | `#6DAE52` |
| `'pink'` | `'粉'` | `#F9C6D6` | `#D9799A` |
| `'purple'` | `'紫'` | `#D9C6F5` | `#9B6FD6` |
| `'gray'` | `'灰'` | `#E2E2E2` | `#9A9A9A` |

Additional static color constants:
- `NOTE_INK = '#2E2A22'` / `NOTE_INK_MUTED = 'rgba(46, 42, 34, 0.6)'`
- Sidebar/menu open-task count pill: `background: #E3B341; color: #2E2A22; font-weight: 700`

#### Crucial Visual Implementation Fact (`v0.6.0` Actual Card Rendering)

In `v0.6.0`, **all three card surfaces** (`NoteCard` in Paper Wall, `TaskLaneCard` in Kanban, and `EditorPageDialog` modal) use the **dark/light adaptive theme surface** (`backgroundColor: var(--dsw-alias-bg-layer-2)`) paired with an **angled bottom-right glow gradient** driven by `colorMeta.ring`:

```css
background-color: var(--dsw-alias-bg-layer-2);
background-image: linear-gradient(327deg, <colorMeta.ring>, transparent 20%);
border-radius: 18px;
```

- Why `327deg`? In CSS `linear-gradient(327deg, ring, transparent 20%)`, `0deg` points up and `327deg` (`-33deg`) starts at the **bottom-right corner** and fades to `transparent` at `20%` of the gradient line, producing the exact subtle colored corner glow seen in DSH desktop!
- Where `colorMeta.paper` is used:
  1. **Color Filter chips** (`20×20px`, `border-radius: 5px`, `background: paper`, active ring `box-shadow: 0 0 0 2px <ring>`).
  2. **Editor hanging color ribbons** (anchored below the bottom-right edge of the editor card: `width: 24px`, `height: 38px` when selected else `24px`, `border-radius: 0 0 7px 7px`, `background: linear-gradient(180deg, <paper> 50%, transparent)`).

#### Pinned Dog-Ear Corner (`PinnedCornerMark`)

When `note.pinned && !note.archived`, the card clips its top-right corner and renders an SVG folded-triangle button (`size = 22px` on `NoteCard`, `size = 14px` on `TaskLaneCard`):

```css
/* Applied to card when pinned */
border-top-right-radius: 0;
box-shadow: none; /* wrapper uses filter: drop-shadow(0 2px 10px rgba(0, 0, 0, 0.1)) */
clip-path: polygon(0 0, calc(100% - 22px) 0, 100% 22px, 100% 100%, 0 100%); /* 14px on TaskLaneCard */
```

- Flap triangle path: `M0 0 L0 ${size} L${size} ${size} Z` filled with `colorMeta.ring`, overlaid with a subtle shadow/highlight `linearGradient` and `feDropShadow(dx=-1, dy=1, stdDeviation=1.2, floodOpacity=0.3)`.
- Unpinned state: flap `opacity: 0; transform: scale(0.6)`; on hover `opacity: 0.42; transform: scale(0.92)`. Pinned state: `opacity: 1; transform: scale(1)`.

#### Kanban Column Header Dots & Running Card Shimmer

- Column header `8×8px` circle dot colors (`zi`):
  - `backlog` (`待规划`): `var(--dsw-alias-label-tertiary)` (muted gray)
  - `todo` (`待办`): `var(--dsw-alias-label-secondary)` (light neutral/amber in DSH screenshot)
  - `running` (`进行中`): `var(--dsw-alias-state-business-primary)` (blue)
  - `done` (`已完成`): `var(--dsw-alias-state-success-primary)` (green)
  - `failed` (`已失败`): `var(--dsw-alias-state-error-primary)` (red)
- Running card diagonal sweep animation (`.laneCard.laneRunning::after`):
  - `width: 46%; top: -30%; bottom: -30%; left: 0; position: absolute; pointer-events: none;`
  - `background: linear-gradient(to right, transparent 0%, color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent) 24%, color-mix(in srgb, var(--dsw-alias-label-primary) 14%, transparent) 50%, color-mix(in srgb, var(--dsw-alias-label-primary) 4%, transparent) 76%, transparent 100%);`
  - `@keyframes laneDiag { 0% { transform: translate(-300%) skew(-18deg); } to { transform: translate(300%) skew(-18deg); } }` (`2.6s cubic-bezier(.33,0,.67,1) infinite`).

#### Theme Token Mapping (`src/client/core/theme-tokens.ts`)

When porting to AGY, map these tokens to AGY `--vscode-*` / dark-light CSS variables (with dark-mode fallbacks matching DSH desktop dark theme):

| Token Key | DSH CSS Variable | Dark Theme Equivalent Fallback |
| :--- | :--- | :--- |
| `mask` | `var(--dsw-alias-bg-mask-1)` | `rgba(0, 0, 0, 0.55)` |
| `surface` / `bg-layer-2` | `var(--dsw-alias-bg-layer-2)` | `#1e1f22` / `#202124` |
| `surfaceRaised` / `bg-layer-3` | `var(--dsw-alias-bg-layer-3)` | `#282a2e` |
| `borderL1` | `var(--dsw-alias-border-l1)` | `rgba(255, 255, 255, 0.08)` |
| `borderL2` | `var(--dsw-alias-border-l2)` | `rgba(255, 255, 255, 0.14)` |
| `borderL3` | `var(--dsw-alias-border-l3)` | `rgba(255, 255, 255, 0.22)` |
| `labelPrimary` | `var(--dsw-alias-label-primary)` | `#f0f1f5` |
| `labelSecondary` | `var(--dsw-alias-label-secondary)` | `rgba(240, 241, 245, 0.72)` |
| `labelTertiary` | `var(--dsw-alias-label-tertiary)` | `rgba(240, 241, 245, 0.46)` |
| `labelCaption` | `var(--dsw-alias-label-caption)` | `rgba(240, 241, 245, 0.38)` |
| `hoverBg` | `var(--dsw-alias-interactive-bg-hover)` | `rgba(255, 255, 255, 0.06)` |
| `activeBg` | `var(--dsw-alias-interactive-bg-active)` | `rgba(255, 255, 255, 0.11)` |
| `hoverDangerBg` | `var(--dsw-alias-interactive-bg-hover-danger)` | `rgba(239, 68, 68, 0.14)` |
| `primaryFill` / `onPrimary` | `var(--dsw-alias-button-primary-fill)` / `foreground` | `#f0f1f5` / `#141416` |
| `pinAccent` / `business` | `var(--dsw-static-deepseek-450)` | `#4d6bfe` / `#3b82f6` |
| `success` / `stateWarn` / `danger` | `state-success` / `warn` / `error` | `#22c55e` / `#f59e0b` / `#ef4444` |
| `shadowLv3` | `var(--dsw-shadow-lv3)` | `0 12px 32px rgba(0, 0, 0, 0.42)` |

---

## 3. Attachments, Workspace Binding, Due Dates & Formatting Helpers

### 3.1 Image & File References (`note-image-ref.ts`, `note-file-ref.ts`, `note-asset-store.ts`)

- **Images (`notes-asset:`)**:
  - Allowed MIME types & extensions:
    - `image/png` ↔ `png`, `image/jpeg` ↔ `jpg` (also reads `.jpeg`), `image/webp` ↔ `webp`, `image/gif` ↔ `gif`, `image/svg+xml` ↔ `svg`
  - Filename regex: `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:png|jpe?g|webp|gif|svg)$/u`
  - Max size: `MAX_NOTE_IMAGE_BYTES = 20 * 1024 * 1024` (`20 MiB`).
  - Markdown serialization (`noteImageToMarkdown`):
    - No custom width: `![alt](notes-asset:<uuid>.<ext>)` (escapes `(` `)` in URL and Markdown chars in `alt`).
    - With custom width (e.g. `"51%"`): `<img src="notes-asset:<uuid>.<ext>" alt="..." width="51%" />`.
  - Auto-offload (`offloadInlineImages`): On every `create`, `update`, startup (`migrateInlineImages`), and WebDAV `replaceAll`, any inline `data:image/(png|jpeg|webp|gif|svg+xml);base64,...` inside Markdown `![]()` or HTML `<img src="...">` is automatically decoded, saved to `notes-assets/<uuid>.<ext>`, and rewritten to `notes-asset:<uuid>.<ext>`.
- **Files (`notes-file:`)**:
  - Filename regex: `/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[a-z0-9]{1,10}$/u`
  - Extension extraction: lowercase alphanumeric after last `.`, max 10 chars, fallback `'bin'`.
  - Max size: `MAX_NOTE_FILE_BYTES = 32 * 1024 * 1024` (`32 MiB`).
  - Markdown serialization: `[📎 <escapedName>](notes-file:<uuid>.<ext>)` (also parses `<span data-note-file="notes-file:..." data-note-name="...">` and `<a href="notes-file:...">`).
  - System open (`openFile`): Copies `notes-assets/<uuid>.<ext>` to `mkdtemp(path.join(os.tmpdir(), 'dsh-notes-open-'))` under sanitized display name (`sanitizeAttachmentOpenName` strips `<>:"/\|?*` and control chars, fallback `attachment.<ext>`), then spawns:
    - Windows (`win32`): `execFile('cmd', ['/c', 'start', '', target], { windowsHide: true })`
    - macOS (`darwin`): `execFile('open', [target])`
    - Linux: `execFile('xdg-open', [target])`

### 3.2 Workspace Path Binding (`workspace-path.ts`)

- Stored on `NoteRecord.workspace` as a trimmed absolute path string; empty string on create/update omits/clears `workspace`.
- **No default workspace**: Saving a task (`taskOn === true`) without `workspace` in the editor blocks save, highlights the workspace box in red (`inset 0 0 0 1px danger`), shows `"任务必须选一个工作区才能执行"`, and opens the right-side task sheet.
- On Kanban cards, if `!workspace` and status is not `done`/`failed`, renders red warning `"未设工作区"` and disables the `执行` button.
- **Display labels (`workspaceLabels` / `workspaceSelectOptions`)**:
  - Shows only the leaf folder name (`folderNameOf`, e.g. `D:\projects\demo-web-app` → `demo-web-app`).
  - If two candidate paths share the same leaf folder name, disambiguates with one parent segment (`parent/name`).
  - Always appends the note's current `workspace` to the candidate list if not already present so opening the editor never clobbers an older path.
  - Candidate limit from recent sessions: `WORKSPACE_CANDIDATE_LIMIT = 12`.

### 3.3 Due Dates & Relative Time Formatting (`due-date.ts`, `time-text.ts`)

- `dueAt`: Epoch ms at local `00:00:00.000` (`new Date(y, m - 1, d).getTime()`). Passing `0` in `notes_update` or `null` in `NoteUpdateInput` clears `dueAt`.
- `diffDays = Math.round((startOfDay(dueAt) - startOfDay(now)) / 86_400_000)`:
  - `fmtDueChip(dueAt, now)`:
    - `< 0`: `` `逾期 ${-diffDays} 天` ``
    - `=== 0`: `'今天'`
    - `=== 1`: `'明天'`
    - `2..7`: `` `${diffDays} 天后` ``
    - `> 7`: `'M-D'` (same year) or `'YYYY-M-D'` (different year)
  - `dueTone(dueAt, now)`: `< 0` → `'overdue'` (red `danger`), `0 | 1` → `'soon'` (amber `stateWarn`), `> 1` → `'normal'` (`labelSecondary`).
- `fmtRelative(ts, now)` (card `updatedAt`):
  - `< 1 min` (or future): `'刚刚'`
  - `< 60 min`: `` `${m} 分钟前` ``
  - `< 24 hr`: `` `${h} 小时前` ``
  - `1 day`: `'昨天'`
  - `2..6 days`: `` `${d} 天前` ``
  - `>= 7 days`: `'YYYY-MM-DD'`
- `fmtCountdown(ts, now)` (schedule next fire): `<= 0` → `'已过期'`, `< 1 min` → `'即将'`, `< 60 min` → `'N 分钟后'`, `< 24 hr` → `'N 小时后'`, else `'N 天后'`.
- `fmtElapsed(ms)` (running task timer): `< 60s` → `'N 秒'`, `< 60m` → `'N 分钟'`, else `'H 小时 M 分钟'` (or `'H 小时'`).

---

## 4. Host Logic: Persistence, Scheduler, Task Dispatch, WebDAV & Agent Tools

### 4.1 Atomic Persistence & Change Stream (`dsh-storage-json` + `service.ts`)

1. **Per-Record Atomic Write (`writeAtomic`)**:
   - Writes serialized JSON (`JSON.stringify({ version: 1, record }, null, 2) + '\n'`) to a sibling temp file `.${randomUUID()}.tmp` opened with exclusive flag `'wx'` (`0o600`).
   - Calls `await handle.sync()` (`fsync`) before `handle.close()`.
   - Atomically replaces target via `fs.rename(tmp, target)` (maps to `MoveFileExW(..., MOVEFILE_REPLACE_EXISTING)` on Windows; POSIX also fsyncs parent directory).
   - Cleans up `tmp` in `catch` on any failure.
2. **Serialized Write Chain**:
   - Reads (`list()`, `get()`) are synchronous from an authoritative in-memory `Map`.
   - Mutations queue onto a single Promise chain, await disk durability **first**, mutate the in-memory `Map` second, and then call `broadcastChanged()` to wake all `watch()` stream subscribers with `{ changedAt: Date.now() }`.

### 4.2 Cron / Schedule Parser & Scheduler (`src/schedule.ts` & `src/scheduler.ts`)

#### Constants
- `SCHEDULE_TICK_MS = 30_000` (30s host `setInterval` polling loop with `running` re-entrancy guard)
- `SCHEDULE_RETRY_MS = 300_000` (5 min retry when a `once` schedule hits `'busy'`)
- `SCHEDULE_OVERDUE_MS = 7_200_000` (`OVERDUE_HOURS = 2` hours; missed fires older than 2h are **not** backfilled)
- `SCHEDULE_MAX_FAILURES = 3` (auto-disables schedule after 3 consecutive dispatch/run failures)
- `SCHEDULE_RUN_TIMEOUT_MS = 1_800_000` (30 min timeout reaper for `lane.status === 'running'` && `run.by === 'schedule'`)
- `CALENDAR_SEARCH_DAYS = 400`

#### `nextFireAt(schedule, from)` Calculation (Local Timezone)
- `'once'`: `schedule.at > from ? schedule.at : undefined`.
- `'interval'`: Closed-form advancement anchored to `schedule.nextAt` (never piles up missed ticks):
  - `step = Math.round(everyMin) * 60_000`
  - `anchor = schedule.nextAt > 0 ? schedule.nextAt : from`
  - If `anchor > from` return `anchor`; else return `anchor + (Math.floor((from - anchor) / step) + 1) * step`.
- `'daily' | 'weekly' | 'monthly'`: Parses `time` (`'HH:mm'`, hours `0..23`, minutes `0..59`), iterates `i = 0..399` days from `startOfDay(from)`:
  - `'weekly'`: skips day unless `weekdays.includes(cursor.getDay())`.
  - `'monthly'`: `lastDay = new Date(year, month + 1, 0).getDate()`; matches `cursor.getDate() === Math.min(Math.round(monthDay), lastDay)` (e.g. `31` fires on Feb 28/29).
  - Returns first `atTimeOfDay(cursor, hours, minutes) > from`.
- Default values when switching modes in UI (`makeSchedule(mode, prev, now)`):
  - `enabled: true`, `time: prev?.time || '09:00'`, `once`: `now + 60 min`, `interval`: `30` min, `weekly`: `[1]` (Monday), `monthly`: `1`st day; preserves `endAt` (`defaultEndAt` when enabling `until` = 30 days ahead at `23:59:59.999`).

#### Scheduler Tick State Machine (`createScheduleRunner`)
For each note on every 30s tick:
1. **Timeout Reaper**: If `note.lane?.status === 'running'` and `run.finishedAt === undefined` and `run.by === 'schedule'` and `now - run.startedAt >= 1_800_000`:
   - Calls `notes.settleTaskRun(note.id, false, '超时未收尾')` (which increments `failureStreak` and revokes lease).
2. **Expiration Check**: If `schedule.enabled && schedule.endAt > 0 && now >= schedule.endAt`:
   - Disables schedule: `{ ...schedule, enabled: false, lastResult: '已到有效期，自动停用' }`.
3. **Due Check (`isNoteScheduleDue`)**: Requires `schedule.enabled && !note.archived && note.lane !== undefined && schedule.nextAt <= now`.
4. **Overdue Check (> 2 hours late)**:
   - `once`: `{ ...schedule, enabled: false, lastResult: '已过期超过 2 小时，已停用' }`.
   - Recurring: `{ ...schedule, lastResult: '已过期超过 2 小时，未补跑', nextAt: nextFireAt(schedule, now) }`.
5. **Soft Status Gate (`scheduleBlockReason`)**:
   - Blocked if `note.lane.status` is:
     - `'backlog'` → `'待规划中，未派发'`
     - `'done'` → `'已完成，未派发'`
     - `'failed'` → `'已失败，未派发'`
   - Only `'todo'` (and `'running'`, which hits `'busy'`) passes! When blocked, recurring schedules advance `nextAt` and record `lastResult` **without** incrementing `failureStreak` or disabling `enabled`; dragging the card back to `待办` automatically resumes firing. (`once` schedules are left untouched until either moved to `todo` or >2h overdue.)
6. **Execute (`taskExecuteScheduled`) & Write Back (`applyScheduleDispatch`)**:
   - `'dispatched'`: `enabled = (mode !== 'once')`, `lastFiredAt = now`, `lastResult = '已派发'`, `runCount = (runCount ?? 0) + 1`, `failureStreak = 0`, `nextAt = recurring ? nextFireAt(schedule, now) : schedule.nextAt`.
   - `'busy'` (`'上一轮未结束，本轮跳过'`): Recurring advances `nextAt`; `once` (if not >2h overdue) retries at `nextAt = now + 300_000` (`'上一轮未结束，本轮跳过，5 分钟后重试'`), else disables.
   - `'missing-workspace'` / `'no-dispatch'` / `'dispatch-failed'`: Recurring advances `nextAt` and calls `bumpFailure` (`failureStreak + 1`; if `>= 3`, sets `enabled: false, lastResult: '连续 3 次失败，已停用'`); `once` immediately sets `enabled: false, lastResult: '${text}，已停用'`.

### 4.3 Task Dispatch Protocol & State Transitions (`task-dispatch.ts` & `service.ts`)

#### Exact Dispatched Prompt Template (`buildTaskDispatchMessage`)

```ts
export const TASK_DISPATCH_MARK = '⇲'; // U+21F2

export function buildTaskDispatchMessage(input: { noteId: string; title: string }): string {
  const title = input.title || '无标题';
  return `⇲ ${title}\n\n【任务执行】请执行便签「${title}」（id: ${input.noteId}）中描述的任务。`;
}
```

> **Note for AGY Port**: In DSH, the first line `⇲ ${title}` becomes the conversation title in the sidebar, and the agent uses `notes_get(note_id)` to read the full note text + previous `lane.run.summary`, then calls `notes_task_report(note_id, ok, summary)` when finished. In AGY, we should BOTH register the 8 MCP tools (`notes_*`) AND consider instructing the agent clearly in the dispatch prompt (or system/tool descriptions) to read `notes_get` and report via `notes_task_report`, plus have the backend monitor conversation `runState` (`RUN_STATE_RUNNING` -> `RUN_STATE_IDLE`) as a fallback settler if the agent finishes without calling `notes_task_report`!

#### Two-Phase Execution Transaction (`runTaskExecute(id, by)`)
1. Pre-checks:
   - Missing note → `{ ok: false, reason: 'missing' }`
   - `note.archived || !note.lane || leases.get(id)` → `{ ok: false, reason: 'busy' }`
   - No runtime dispatcher → `{ ok: false, reason: 'no-dispatch' }`
   - `!note.workspace?.trim()` → `{ ok: false, reason: 'missing-workspace' }`
2. Save `snapshot = current`.
3. Create new conversation/session bound to `workspace` (and optional `agentPreset`). Failure → `'dispatch-failed'` (note untouched).
4. If `note.lane.model` is set, select model on the new session before first turn. Failure → `'dispatch-failed'`.
5. **Grant Lease (`grantTaskLease`)** *before* sending prompt (eliminates race where agent calls `notes_task_*` before lease exists):
   - Writes `leases[id] = { noteId: id, sessionId, grantedAt: now }`.
   - Sets `note.lane = { ...note.lane, status: 'running', run: { startedAt: now, by } }`.
6. Send prompt (`buildTaskDispatchMessage`). If prompt delivery throws → `rollbackTaskExecute(id, snapshot)` deletes lease and restores `snapshot`, returning `'dispatch-failed'`.

#### Settlement & Manual Takeover Rules
- **Agent calls `notes_task_report(note_id, ok, summary)` (`settleTaskRun`)**:
  - Next status: If `note.schedule?.enabled === true && note.schedule.mode !== 'once'`, status resets to **`'todo'`** (ready for next recurring cycle)! Otherwise `ok ? 'done' : 'failed'`.
  - `lane.run` settles with `{ ...run, finishedAt: now, ok, summary }` and is appended to `lane.runs` (deduplicated by `startedAt:finishedAt`, sliced to last `30` via `withRunHistory`).
  - Deletes active `TaskLease`.
  - Updates `schedule.failureStreak` via `applyRunResult` (`ok` resets to `0`; `!ok` increments and disables at `3`).
- **User Manual Takeover (`taskReset` or manual `update` changing `lane.status`, `lane.clear: true`, or `archived: true`)**:
  - Immediately revokes `TaskLease` (subsequent `notes_task_*` calls from the old session are rejected by `notesTaskGuard`).
  - If `lane.run` was open (`finishedAt === undefined`), settles `run` with `ok: false, summary: '用户手动接管', finishedAt: now` and appends to `lane.runs`.
  - `taskReset(id)` additionally forces `lane.status = 'todo'`.

### 4.4 WebDAV Backup & Restore Engine (`webdav-core.ts`, `webdav-backup.ts`, `webdav-domain.ts`)

- **Config (`NotesWebdavConfig`)**:
  - Defaults: `{ enabled: false, url: '', username: '', password: '', path: 'dsh/notes/', intervalMin: 30, keep: 10 }` (`intervalMin` clamped `1..1440`, `keep` clamped `1..99`).
- **Snapshot Filename & Payload**:
  - Filename format (local time): `notes-YYYYMMDD-HHmmss.json` (collision suffix `-2`, `-3`, ... via `uniqueBackupName`; regex `/^notes-\d{8}-\d{6}(?:-\d+)?\.json$/u`).
  - Sort order (`compareSnapshotNamesDesc`): Sorts by 15-char timestamp descending, then numeric collision suffix `-N` descending (so `-2` is newer than no suffix within the same second!).
  - JSON Payload (`NotesBackupPayload`):
    ```json
    {
      "schema": "notes-backup",
      "version": 1,
      "exportedAt": 1795588900000,
      "notes": [ /* all NoteRecord[], including archived; assets NOT embedded */ ]
    }
    ```
- **HTTP WebDAV Protocol (`REQUEST_TIMEOUT_MS = 20_000`)**:
  - Auth: `Authorization: Basic <base64(username:password)>`.
  - List snapshots: `PROPFIND <baseUrl><dir>` with header `Depth: 1`. If `404` or `409`, creates path segments sequentially with `MKCOL <acc>/` (treating `2xx`, `301`, `302`, `405` as success) and retries `PROPFIND`. Parses XML `<href>`/`<D:href>` tags with entity decoding.
  - Upload (`backupNow`): `PUT <baseUrl><dir><uniqueName>` (`Content-Type: application/json; charset=utf-8`), then prunes snapshots beyond `keep` via `DELETE`, and updates `WebdavMeta` (`watermark = maxUpdatedAt(notes)`).
  - Automatic check (`checkAutomatic`): Host runs `setInterval` every `60_000` ms. Uploads iff `enabled`, config valid, `now - lastBackupAt >= intervalMin * 60_000` (or `lastBackupAt === null`), AND `maxUpdatedAt(notes) > (meta.watermark ?? 0)`.
  - Restore (`restore(target)`):
    1. Resolves `target === 'latest' ? files[0] : target`.
    2. **Safety backup first**: Calls `backupNow()`. If safety backup fails, aborts restore!
    3. `GET`s target JSON, validates schema/version/all fields (`validateBackupPayload`), calls `replaceAll(restoredNotes)` (clears `notes` + `leases`, writes all notes, runs `migrateInlineImages`), and updates `WebdavMeta`.

### 4.5 All 8 Agent Tools (`src/agent/tools.ts`)

Shared `noteText(note)` text renderer used by single-note tools:

```ts
function noteText(note: NoteRecord): string {
  const flags = [
    note.pinned ? 'pinned' : '',
    note.archived ? 'archived' : '',
    note.origin === 'agent' ? 'agent-created' : 'user-created',
  ].filter(Boolean).join(', ');
  const meta = flags.length > 0 ? `\n(${flags})` : '';
  const lane = note.lane;
  const laneLine = lane
    ? `\n(task: ${lane.status}`
      + (lane.run ? ` · run@${lane.run.startedAt}` : '')
      + (lane.run?.summary ? ` · ${lane.run.summary}` : '')
      + ')'
    : '';
  return `${note.title || '(untitled)'}\n${note.text || ''}${meta}${laneLine}`;
}
```

| # | Tool Name | Exact Description | Input Schema (`parameters`) | Output JSON & Text Render | Auth / Guard |
| :- | :--- | :--- | :--- | :--- | :--- |
| 1 | `notes_list` | `"List all sticky notes (id, title, color, pinned/archived flags). Use notes_get to read the full text of one note."` | `{}` (no parameters) | JSON: `{ notes: NoteRecord[] }`<br>Text: `"(no notes)"` or lines `- ${n.id} · ${n.title \|\| "(untitled)"}${n.archived ? " · archived" : ""}${n.pinned ? " · pinned" : ""} · ${n.color}` | Open |
| 2 | `notes_get` | `"Read one sticky note by id: full title and text plus its flags. The id comes from notes_list."` | `{ note_id: string (required) }` | JSON: `NoteRecord` (throws `note ${id} not found` if missing)<br>Text: `noteText(note)` | Open |
| 3 | `notes_create` | `"Create a sticky note. Notes created through this tool are marked origin=agent (the user's own notes are origin=user). Pass laneStatus to create it as a task note sitting in that lane (task notes are the ones that can be dispatched to an agent); omit it for a plain note."` | `{ title?: string, text: string (required), color?: NoteColor, laneStatus?: TaskStatus, dueAt?: number }` | JSON: `NoteRecord` (always sets `origin: "agent"`)<br>Text: `noteText(note)` | Open |
| 4 | `notes_update` | `"Update an existing sticky note (title / text / color / pinned / archived). Only fields provided are changed; origin can never be changed. Updating a note the user wrote themselves asks them for confirmation first."` | `{ note_id: string (required), title?: string, text?: string, color?: NoteColor, pinned?: boolean, archived?: boolean, dueAt?: number /* 0 clears */ }` | JSON: `NoteRecord`<br>Text: `noteText(note)` | If `target.origin === 'user'`, prompts user consent before updating |
| 5 | `notes_set_pinned` | `"Pin or unpin one sticky note (equivalent to notes_update with only the pinned field)."` | `{ note_id: string (required), pinned: boolean (required) }` | JSON: `NoteRecord`<br>Text: `noteText(note)` | Open (no consent prompt) |
| 6 | `notes_delete` | `"Delete one sticky note. Deleting a note the user wrote themselves asks them for confirmation first; without an approval channel only the agent's own notes can be deleted."` | `{ note_id: string (required) }` | JSON: `{ deleted: boolean, id: string }`<br>Text: `"note ${id} deleted"` or `"note ${id} not found"` | If `target.origin === 'user'`, prompts consent; if host has no consent channel, rejects deleting `origin === 'user'` |
| 7 | `notes_task_set_status` | `"Set a task note's lane status to \"running\" (the ONLY value this tool accepts). Protocol: at the start of a run, assert \"running\" before doing the work — this is optional since the host already grants \"running\" at dispatch and re-asserting it is a harmless no-op. To end the run, do NOT use this tool: call notes_task_report instead..."` | `{ note_id: string (required), status: TaskStatus (required, must be "running") }` | JSON: `NoteRecord`<br>Text: `noteText(note)` | `notesTaskGuard`: requires active `TaskLease` matching calling session; throws if `status !== "running"` |
| 8 | `notes_task_report` | `"End a task run and record its result. Writes the run summary, sets status to \"done\" (ok=true) or \"failed\" (ok=false), and releases the execution lease (after which another notes_task_* call is rejected until the task is executed again). Protocol: read the task note in full with notes_get first, work on it, then report ok=true + summary on success or ok=false + reason on failure. Only the lane status/result may be touched — never rewrite the note body, title, or color."` | `{ note_id: string (required), ok: boolean (required), summary: string (required) }` | JSON: `NoteRecord`<br>Text: `noteText(note)` | `notesTaskGuard`: requires active `TaskLease` matching calling session; settles run & revokes lease |

> **Note on `NOTE_OUTPUT_SCHEMA`**: `NoteRecord` output schema includes `{ id, title, text, pinned, archived, color, origin, createdAt, updatedAt, lane?, schedule?, workspace?, dueAt? }`. In `v0.6.0` DSH's strict `additionalProperties: false` schema omitted `runs` inside `LANE_SCHEMA` (only `status`, `run`, `agentPreset`, `model` were declared in `LANE_SCHEMA`), whereas in MCP tools (`agy-plugin-notes`) returning standard JSON / text content does not suffer from DSH's internal output schema bug, or `runs` can be included cleanly in the schema.

---

## 5. Client UI Views, Components & UX Interactions

### 5.1 Board Shell & Header (`NotesBoard` + `BoardMain`)

1. **Top Header Bar (`padding: 14px 16px 10px`, `border-bottom: 1px solid borderL1`)**:
   - Left: `[< 返回]` button (`height: 28px`, `border: 1px solid borderL2`, `border-radius: 8px`) + `便签板` (`15px`, `font-weight: 600`) + active notes count pill (`activeCount = notes.filter(n => !n.archived).length`, `border-radius: 10px`, `background: hoverBg`).
   - Right: Loading spinner (`加载中…` when initial load) + `?` (`使用说明` help dialog toggle) + `↻` (`刷新` manual refresh) + `✕` (`关闭便签板`) — plus in `agy-plugin-notes`, a `⚙ 设置` button (since AGY MCP Apps are self-contained views rather than DSH's `settings.section` slot!).
   - Below header: Dismissible error banner (`⚠ ${error}` on `hoverDangerBg`) when any action fails.
2. **Toolbar Row (`padding: 8px 16px 6px`)**:
   - **View Switcher (`role="tablist"`)**: 3 pill tabs (`height: 28px`, `border-radius: 8px`, active has `background: surfaceRaised; font-weight: 600`):
     1. `纸卡墙` (`grid`, LayoutGrid icon)
     2. `看板` (`lanes`, Columns/Kanban icon)
     3. `日历` (`calendar`, Calendar icon)
   - **Search Input (`width: 210px`, `height: 30px`, `border-radius: 9px`)**: Magnifying glass icon + `搜索标题或正文…` + clear `✕` button. Matches `note.title` OR Markdown-stripped `mdToPlainText(note.text)` case-insensitively.
   - **Color Filter Toggle Button**: Funnel/Sliders icon + selected count badge (`colors.length`). Clicking expands a row below toolbar with the 6 `20×20px` pastel `paper` chips (multi-select toggle; unselected chips dim to `opacity: 0.4` when filter active) + `全部` reset pill.
   - **Primary CTA (`+ 新建便签`)**: `height: 30px`, `padding: 0 13px`, `border-radius: 10px`, `background: primaryFill`, `color: onPrimary`, `font-weight: 600`.
3. **Layered `Escape` Key Handling**:
   - Closes innermost open layer first: `ConfirmDialog` / Toolbar Popover → `NotesHelpDialog` → `EditorPageDialog` (via `requestEscapeClose` dirty-check gate!) → Board itself.

### 5.2 View 1: `纸卡墙` (Paper Wall — `view = 'grid'`)

- **Grid Layout**: `display: grid; grid-template-columns: repeat(auto-fill, minmax(225px, 1fr)); gap: 12px; align-items: stretch`.
- **`NoteCard` (`min-height: 240px`, `border-radius: 18px`, `padding: 9px 10px 7px 12px`)**:
  - Background: `backgroundColor: bg-layer-2` + `backgroundImage: linear-gradient(327deg, ring, transparent 20%)`.
  - Hover: `transform: translateY(-1px); box-shadow: 0 10px 22px rgba(0,0,0,0.18)` and fades in bottom-right action buttons (`.actions`).
  - Top row: Single-line truncated `title` (`14px`, `font-weight: 600`) + optional `TaskBadge` (`17px` capsule: pulsing dot for `running`, `✓` for `done`, red `✗` for `failed`, plus Chinese status label) + optional `TodoBadge` (`done/total` count of `- [ ]` / `- [x]` outside fenced code blocks, e.g. `2/5` or `✓ 5/5`).
  - Optional `NoteThumbnail`: First image (`![]()` or `<img src>`) rendered inside a rounded `borderRadius: 8px` container (`maxHeight: 110px`, `objectFit: contain`).
  - Body snippet: `mdSnippet(text, 140)` clamped to 2 lines (`-webkit-line-clamp: 2`), or italic `（无正文）`.
  - Footer row: Optional due text (`逾期 N 天` in red, else `今天`/`明天`/date) + relative `updatedAt` (`En(updatedAt)`, full `YYYY-MM-DD HH:mm` on hover `title`) + hover action icons (`编辑`, `归档` / `恢复`, `删除`).
  - Top-right `PinnedCornerMark` (`22px`, hidden on archived cards).
- **Lazy Windowing**: Initial `16` cards (`INITIAL_WINDOW = 16`), appending `+20` (`WINDOW_STEP = 20`) via `IntersectionObserver` (`rootMargin: '300px 0px'`) plus manual `还有 N 条未显示 [加载更多]` button.
- **Archived Drawer**: Fixed footer bar at bottom of Paper Wall (`已归档（N）` with rotating chevron) that expands the archived card grid and smooth-scrolls into view.

### 5.3 View 2: `看板` (Kanban Swimlanes — `view = 'lanes'`)

- **5-Column Layout**: `display: grid; grid-auto-flow: column; grid-auto-columns: minmax(280px, 1fr); gap: 10px; height: 100%; overflow-x: auto`.
- **Column Container (`.lane`)**: `border-radius: 12px`, `background: color-mix(in srgb, labelPrimary 4%, transparent)`, `border: 0.5px solid borderL1`.
  - Column Header: `8×8px` status dot + column label (`13px`, `font-weight: 600`) + count (`tabular-nums`) + `+` button (`在「${label}」列新建任务` — opens `EditorPageDialog` with `taskOn = true`, `status = lane.status`, and right-side task sheet already open!).
  - Empty Column Placeholder: Dashed inner box (`flex: 1; border: 1px dashed borderL2; border-radius: 8px`) centered text `暂无事项`.
- **HTML5 Drag-and-Drop**:
  - `TaskLaneCard` sets `draggable={!busy && !note.archived}`, `dataTransfer.setData('text/plain', note.id)`, `effectAllowed = 'move'`, and dims dragged card to `opacity: 0.45`.
  - Target column highlights with `box-shadow: inset 0 0 0 1.5px var(--dsw-static-deepseek-450)` on `dragenter`/`dragover`, and calls `onMove(noteId, targetStatus)` on `drop` if `targetStatus !== currentStatus`.
- **`TaskLaneCard` (`min-height: 64px`, `border-radius: 18px`, `padding: 9px 10px 7px 12px`)**:
  - Background: `bg-layer-2` + `linear-gradient(327deg, ring, transparent 20%)` + `0.5px solid borderL1` (plus diagonal shimmer `.laneRunning` while actively running).
  - Title: Up to 3 lines (`-webkit-line-clamp: 3`, `12.5px`, `font-weight: 600`).
  - Optional `NoteThumbnail`: `maxHeight: 80px`.
  - Body snippet: `mdSnippet(text, 100)`, 2-line clamp.
  - Execution status / summary row:
    - If actively `running`: `10px` spinning ring + `[定时触发 · ]已执行 ${fmtElapsed(elapsed)}` (live `1s` `setInterval`); if `elapsed > 30 min`, adds hint `执行可能已中断，可重置`.
    - Else if `done` or `failed` and `lane.run?.summary`: 1-line plain-text summary preview (`-webkit-line-clamp: 1`, full summary in `title` tooltip).
  - Chips row (`gap: 4px`, `flex-wrap: wrap`):
    1. **Due Chip**: `[📅 ＋ 截止]` or `[📅 ${fmtDueChip(dueAt)}]` colored by `dueTone` (`overdue` red / `soon` amber / `normal` secondary). Clicking swaps chip inline for `<input type="date" autoFocus>` (`onBlur`/`onChange` saves `dueAt` immediately without opening modal!).
    2. **Schedule Chip** (when `note.schedule` exists): `[⏰ ...]` showing `Dn(nextAt)` (or `定时待命` when soft-gated by `backlog/done/failed`, or `已暂停` when `!enabled`). Clicking toggles `schedule.enabled` directly!
    3. **Workspace Chip**: `[📁 ${folderNameOf(workspace)}]` (full path on hover) OR red warning `[📁 未设工作区]` when missing (hidden on `done`/`failed`).
    4. **Failure Streak Warning**: Red `失败 N` when `(schedule?.failureStreak ?? 0) > 0`.
  - Footer row: Relative `updatedAt` on left + hover `.laneActions` on right:
    - Primary run button: `重置为待办` (RotateCcw icon) when `running`; `重跑` (RefreshCw icon) when `done`/`failed`; `执行` (Play icon) when `backlog`/`todo` (disabled if `!workspace`).
    - `编辑`, `归档`, `删除`.
  - Top-right `PinnedCornerMark` (`14px`).
- **Archived Hint Bar**: If `archivedMatched.length > 0`, shows `已归档 N 条 · 归档便签不进看板 [去纸卡墙管理]` below the columns.

### 5.4 View 3: `日历` (Calendar — `view = 'calendar'`)

- **Header**: `YYYY 年 M 月` + `N 天有事项` + spacer + `‹` (prev month) / `今天` / `›` (next month). Switching months auto-selects the first day in that month that has events (or the 1st of the month).
- **Grid**: Monday-first (`一 二 三 四 五 六 日`), fixed `7 × 6 = 42` cells (`gridTemplateRows: repeat(6, minmax(42px, 1fr))`).
  - Adjacent-month padding cells have `opacity: 0.38`.
  - Today cell has `inset 0 0 0 1px business-primary`; selected cell has `hoverBg` + `inset 0 0 0 1px borderL3`.
  - Each cell shows day number (`24px`, `font-weight: 600`) + up to 3 unique category dots (`5×5px` circles):
    - **Blue** (`business-primary`): `kind = 'due'` (`note.dueAt`)
    - **Green** (`success`): `kind = 'schedule'` (`schedule.nextAt` + up to 60 future occurrences within 70 days `6048e6 ms` for non-`interval` enabled schedules)
    - **Amber/Warn** (`stateWarn`): `kind = 'run'` (settled execution runs from `lane.runs` + `lane.run`, deduplicated by `${startedAt}:${finishedAt}`, placed on `startedAt` day)
- **Selected Day Event List (`section[aria-label="当日事项"]`)**:
  - Header: `M-D 周X` + `N 项`.
  - Scrollable list (`maxHeight: min(42%, 320px)`): Either `这天没有事项` or clickable rows `[●] [截止 | 定时 | 执行成功 | 执行失败] [Note Title] [全天 | HH:mm]` — clicking opens `EditorPageDialog` for that note.

### 5.5 Markdown Rich-Text Editor & Slide-Out Task Sheet (`EditorPageDialog` + `NoteEditor`)

- **Modal Container**:
  - Overlay with `useBackdropDismiss` guard: tracks `pointerdown` target === backdrop AND `click` target === backdrop so dragging a text selection from inside the editor out onto the backdrop never accidentally dismisses the dialog!
  - Card width `min(680px, 100%)`, `borderRadius: 18px`, `border: 2px solid borderL1`, `backgroundColor: bg-layer-2`, `backgroundImage: linear-gradient(327deg, ring, transparent 20%)`.
- **Header**: Borderless `17px` bold title `<input>` (`placeholder="标题（留空使用默认标题）"`) + `✕` close button.
- **Formatting Toolbar**:
  - Bold (`Ctrl+B`), Italic (`Ctrl+I`), Strikethrough | H1, H2, H3 | Bullet List, Ordered List, Task List (`Ctrl+Shift+9`, `- [ ] ` input rule, nested indentation, strike-through when checked), Blockquote, Inline Code, Code Block (custom `toggleNoteCodeBlock` merges multi-paragraph selections into a **single** code block instead of one per line!) + contextual **Code Language Select** when cursor is inside a code block (`无语言`, `html`, `js`, `ts`, `jsx`, `tsx`, `vue`, `css`, `bash`, `ps`, `bat`, `python`, `json`, `yaml`, `sql`, `xml`, `markdown`, `diff`, `ini`) | Link (`Ctrl+K` popover with Text + URL + Remove Link; auto-prepends `https://` if scheme missing) + Table (`6×6` hover grid picker when outside table; contextual 7-action row/column/delete-table menu when inside table) | Horizontal Rule | spacer | Undo (`Ctrl+Z`), Redo (`Ctrl+Y`).
- **Rich Media in Editor**:
  - Capture-phase `window` `paste` listener uploads clipboard images (`saveImage`) and files (`saveFile`) to `notes-assets/`.
  - `NoteImageView`: Shows pulse skeleton while loading, `图片已丢失 [重试]` if missing, or `<img>` with a bottom-right `20×20px` resize handle when selected (`15%..100%` of `.ProseMirror` width; double-clicking handle resets width to `null` / default `max-width: 66.67%`).
  - `NoteFileNodeView`: Inline `[📎 filename]` chip; hover reveals `👁 查看` (`openFile`) and `⬇ 下载` (`readFile` -> Blob download).
- **Task Toggle & Right-Side Slide-Out Task Sheet (`任务设置` 附表)**:
  - Compact pill bar at bottom of editor: `[Switch: 设为任务]` (colored with `colorMeta.ring` when on) + `[设置 / 收起]` toggle button.
  - When `taskOn && taskDetailOpen`, the `<aside class="taskSheet">` slides out from behind the right edge of the note card (`width: 292px` visible + `28px` overlap peek; `236px` at `<=880px`; switches to overlay mode `width: min(78%, 320px)` when container `< 640px`), while the outer `.overlay` smoothly increases `--overlay-pad-right` so the combined card + sheet stays centered!
  - Fields inside Task Sheet:
    1. **状态 (`TaskStatus`)**: Inline select (`待规划 / 待办 / 进行中 / 已完成 / 已失败`; read-only pill while `running`).
    2. **工作空间 (`workspace`)**: Inline select of folder names (hover shows full path; red border + error text if empty).
    3. **模型 (`model`)** & **Agent 预设 (`agentPreset`)**: Optional selectors (`宿主默认` when empty; preserves unknown saved IDs with `（不在当前目录）`).
    4. **自动执行 (`schedule`)**: Toggle switch (enabling opens a `ConfirmDialog` `"开启定时执行？"` summarizing mode, next fire time, expiration, workspace, soft-gate rule, and 3-failure/30-min limits!) + mode selector (`一次性 / 间隔 / 每天 / 每周 / 每月`) + mode-specific inputs (`datetime-local`, interval number + `分钟/小时` unit, `time`, weekday multi-select buttons `日..六`, `monthDay 1..31`, and `有效期`: `长期有效` vs `到期停用` date input) + collapsible `详情` section showing `上次结果 · 共跑 N 次` and `LaneRunBlock`.
    5. **执行记录 (`LaneRunBlock`)**: Shown directly when non-scheduled task has `lane.run` (`运行 start → end · elapsed · 成功/失败` + collapsible Tiptap read-only Markdown `执行结果` viewer; auto-expanded when opening a `done` or `failed` task).
- **Auto-Save & Unsaved-Changes Close Gate**:
  - `autoSave` enabled **only** in `edit` mode (`delayMs = 1200`, `retryMs = 500` if edit happens mid-flight; skips if `workspace` missing while `taskOn`). Footer status shows `自动保存` / `保存中…` / `已自动保存` / `⚠ 自动保存失败`.
  - `Ctrl+S` / `Cmd+S`: Saves immediately without closing (`close: false`).
  - `Ctrl+Enter` / `Cmd+Enter` or `保存` button: Saves and closes (`close: true`). Empty title + empty body cancels without creating a blank note.
  - Closing via `✕`, `取消`, `Escape`, or backdrop click runs `isNoteDraftDirty(savedSignature, currentFields)` (comparing `[title.trim(), body, color, taskOn, taskStatus, workspace, agentPreset, modelValue, schedule ?? null]`). If dirty, opens 3-action `ConfirmDialog` **`便签有改动`**: primary `保存并关闭` (Enter) / middle `放弃改动` / cancel `继续编辑`.

### 5.6 `QuickAddDialog` & Settings / WebDAV UI (`SettingsSection`)

- **`QuickAddDialog`**: Full-screen fixed overlay (`z-index: 300`) mounting `EditorPageDialog` in `mode: 'create'` (`autoSave: false`), optionally prefilled with `{ title, text }` draft (e.g. from assistant message `存成便签`, which derives `title` from the first non-empty, non-image Markdown line stripped of `# > - *` and truncated to 40 chars, fallback `'对话摘录'`).
- **Settings / WebDAV UI (`SettingsSection`)**:
  - Divided into horizontal tabs:
    1. **`基础`**: `默认标题` input (default `'新便签'`, shows `已覆盖` badge when customized; saving empty resets to default) — **and in `agy-plugin-notes`, this is the ideal place to add the `从 DSH 一键导入便签` card** showing detected `$DSH_HOME` note/asset counts!
    2. **`入口`** *(DSH-specific)*: `打开方式` (`中间列` / `右侧栏`) + 4 entry switches (locks last remaining enabled switch with `至少要留一个入口`). *(In `agy-plugin-notes`, AGY natively provides both left-sidebar `global` and side-pane `aux_pane` entrypoints via `plugin.json` / MCP App metadata, so DSH's Cordis slot switches are unnecessary.)*
    3. **`备份` (WebDAV)**: Header `启用` switch + 2-column form (`服务器地址`, `远端目录`, `账号`, `应用密码` `type="password"`, `检查间隔（分钟）`, `保留份数`) + status summary box (`上次备份` timestamp/filename/error, `最近恢复` timestamp/filename) + footer buttons:
       - `恢复…` → fetches `webdavList()`, reveals snapshot `<NoteSelect>` + two-step destructive confirmation button (`恢复所选快照` → first click arms red warning `"恢复将整体覆盖当前便签（引擎会先自动备份当前状态）；仅选中的那份生效。"` and changes button label to red **`再次点击确认恢复`**!).
       - `仅保存配置` (`saveWebdav(false)`).
       - `保存并立即备份` (`saveWebdav(true)` when enabled, else `保存配置`).
