# `agy-plugin-notes` — Official Antigravity Architecture & API Blueprint

> **Verification Status**: Empirically verified on local Windows workstation against **Google Antigravity `hub-2.35.1`** (`appVersion: 2.35.1`), official built-in developer skills (`plugin`, `mcp-app-development`, `agy-customizations`, `conversations`, `ui-plugin-navigation`, `automation`), live documentation (`antigravity.google/docs/{plugins,build-plugins,mcp,mcp-apps,sidecars,projects,side-panel}.md`), and working local plugins (`usage-monitor@1.5.5`, `antigravity-pulse@0.5.0`, built-in `swarm`).

---

## 1. Verified Local Environment & Toolchain Matrix

| Component | Verified Value / Path | Architectural Impact |
| :--- | :--- | :--- |
| **OS / Shell** | Windows (`win32`), PowerShell | Must normalize `file:///d%3A/...` URIs, case-insensitive drive letters, and atomic `rename` retries on Windows. |
| **Antigravity Runtime** | `ANTIGRAVITY_LS_VERSION=hub-2.35.1` (`2.35.1` stable) | Full support for **MCP Apps** (`v2.34.0+`), `io.modelcontextprotocol/ui`, and `com.google.antigravity/ui` (`global`, `aux_pane`, `file`). |
| **Node.js** | `v22.21.1` | Native global `fetch`, `AbortSignal.timeout`, `crypto.randomUUID`, `node:test`, `node:sqlite` available out of the box. |
| **Package Managers** | `pnpm 10.32.0`, `npm 10.9.4` | Registry `https://registry.npmjs.org/` reachable (`@modelcontextprotocol/ext-apps@2.0.4`, `@modelcontextprotocol/sdk@1.32.2`, `vite-plugin-singlefile@2.3.4`). |
| **AGY CLI (`agy.exe`)** | `%LOCALAPPDATA%\agy\bin\agy.exe` | Supports `agy.exe plugin validate <path>` (**path positional arg MUST precede flags**; this build accepts `agy.exe plugin validate <path>` with no `--strict` flag). |
| **Plugin Target Dir** | `~/.gemini/config/plugins/agy-plugin-notes` | Auto-discovered globally across Antigravity App, IDE, and CLI as soon as `plugin.json` exists. |
| **User Data Dir** | `~/.agy-plugin-notes` | Decoupled from Antigravity's uninstall-managed `plugin_data` folder; survives plugin upgrades, removals, and reinstalls across App, IDE, and CLI (auto-migrates legacy `plugin_data` on first boot). |

---

## 2. Core Architecture Decision: MCP App vs. Sidecar

### 2.1 Empirical Comparison on `hub-2.35.1`

| Capability | **Pure MCP App + In-Process Lease-Locked Scheduler** (`mcp_config.json`) | **MCP App + Separate `sidecar.json` Daemon** | **Legacy Sidecar Web UI** (`sidecar.json` `has_web_ui: true`) |
| :--- | :--- | :--- | :--- |
| **Left-Sidebar Full-Page Entry (`global`)** | **Yes** — `_meta["com.google.antigravity/ui"].entrypoints` `{ "type": "global", "title": "智能便签" }` appears under **Plugins** in left sidebar. | Yes (from MCP App). | **No** — `sidecar.json` only supports `SIDECAR_UI_ENTRYPOINT_AUX_PANE`. |
| **Right Side-Pane Entry (`aux_pane`)** | **Yes** — `{ "type": "aux_pane", "title": "智能便签" }` opens from Side Panel `+`, `Overview > Plugins`, `⋯ > Plugins`, or agent tool call. | Risk of **duplicate** side-pane entries if sidecar also sets `has_web_ui: true`. | Yes (`SIDECAR_UI_ENTRYPOINT_AUX_PANE` only). |
| **Auto-Start When Plugin Enabled** | **Yes (Verified)** — Hub spawns enabled plugin `stdio` MCP servers immediately (`MCP_SERVER_STATUS_READY`) with zero extra user setup. | **No (Verified)** — `sidecars.md` & `GetSidecars` confirm sidecars start `SIDECAR_STATUS_STOPPED` (`enabled: false` in `config.json`) until manually enabled in UI, and are disabled in IDE (`enable-sidecars=false`) and CLI. | **No** — Disabled by default; agents are forbidden from mutating `config.json` or calling `JetboxWriteState`. |
| **Background Cron Execution** | **Yes** — Runs inside the long-lived Hub-managed MCP `stdio` Node process while Antigravity Hub is running, guarded by a file lease lock (`scheduler.lock`). | Fails silently until user manually enables the separate sidecar AND binds a sidecar `projectId`. | Same manual enablement blocker. |
| **State Consistency** | **Single process** owns `notes.json`, assets, WebDAV sync, and cron state in memory + atomic disk flush. | **Split-brain risk** — Two Node processes (`mcp` + `sidecar`) concurrently mutating `notes.json`. | Requires separate `mcp_config.json` anyway to expose agent tools (`usage-monitor` had to add `mcp-entry.mjs` for this exact reason). |
| **Host Bridge (`sendMessage`, `updateModelContext`, `toggle-aux-pane`, Theme CSS vars)** | **Native** via `@modelcontextprotocol/ext-apps`. | Native via MCP App. | Custom `sidecar_sdk` HTTP routes only; no `updateModelContext` pill attachment. |

### 2.2 Selected Architecture (Recommended & Verified)

Use a **Unified Single-Server MCP App Architecture** (`mcp_config.json` -> `node ${PLUGIN_ROOT}/dist/mcp-server.mjs`):

```mermaid
flowchart LR
  subgraph AGY["Antigravity Host (hub-2.35.1)"]
    Sidebar["Left Sidebar > Plugins<br/>(global: 智能便签)"]
    AuxPane["Right Side Panel<br/>(aux_pane: 智能便签)"]
    Agent["Agent Loop / CLI<br/>(MCP Tools + /notes Skill)"]
    LS["Language Server Connect API<br/>ConversationService + LanguageServerService"]
  end

  subgraph Plugin["agy-plugin-notes (dist/mcp-server.mjs)"]
    MCP["MCP Stdio Router<br/>Resources (ui://) + Tools"]
    Store["NoteStore + AssetStore<br/>Atomic JSON Persistence"]
    Sched["CronScheduler + RunPoller<br/>(scheduler.lock Lease Leader)"]
    Sync["WebDAV Backup/Restore<br/>+ DSH One-Click Importer"]
  end

  Sidebar <-->|"postMessage JSON-RPC<br/>@modelcontextprotocol/ext-apps"| MCP
  AuxPane <-->|"postMessage JSON-RPC<br/>@modelcontextprotocol/ext-apps"| MCP
  Agent <-->|"stdio MCP"| MCP
  MCP <--> Store
  MCP <--> Sync
  MCP <--> Sched
  Sched -->|"CreateConversation / GetConversation<br/>ListProjects / ReadProject"| LS
```

1. **Zero-Friction Lifecycle**: Enabling `agy-plugin-notes` automatically launches `dist/mcp-server.mjs` under the Antigravity Hub (`language_server.exe`). When the plugin is toggled off or Antigravity exits, Hub closes `stdin` / sends `SIGTERM`, and `mcp-server.mjs` cleanly stops timers, releases `scheduler.lock`, and exits within `<1.5s`.
2. **Multi-Instance Safety (`scheduler.lock`)**: If a user runs Antigravity Desktop App and a standalone `agy` CLI session concurrently, both hosts spawn `mcp-server.mjs`. Only the process holding the active lease in `${DATA_DIR}/scheduler.lock` (`heartbeat` every `15s`, stale TTL `45s`) executes cron dispatches and `GetConversation` run-state polling; standby instances still serve MCP tool/UI reads & writes against atomic `notes.json` (reloading on `mtimeMs` change) and automatically take over if the leader exits.
3. **Runtime Self-Containment**: Bundle `dist/mcp-server.mjs` (via `esbuild`, Node 22 ESM target) and `dist/app.html` (via Vite + `vite-plugin-singlefile`) so runtime execution requires **only** `"command": "node"` (which Antigravity falls back to its own bundled Node runtime if system `node` is ever absent) with zero runtime `node_modules` lookup overhead.

---

## 3. Exact Plugin Directory Layout & Manifests

> [!IMPORTANT]
> **Creation Order Rule for Phase 2**: Build `dist/mcp-server.mjs`, `dist/app.html`, `assets/logo.svg`, and `skills/notes/SKILL.md` **before** writing `<plugin-root>/plugin.json` (or restart `agy-plugin-notes_notes` via `RefreshMcpServers` after building), because Antigravity watches `~/.gemini/config/plugins/` and immediately loads the plugin as soon as `plugin.json` appears.

### 3.1 Directory Structure

```text
~/.gemini/config/plugins/agy-plugin-notes/
├── plugin.json                   # Required AGY plugin manifest (strictly schema-compliant)
├── mcp_config.json               # Required MCP stdio server definition (namespaced: agy-plugin-notes_notes)
├── README.md                     # User-facing plugin overview & usage guide
├── package.json                  # Private dev/build workspace ("type": "module")
├── vite.config.ts                # Single-file HTML build config -> dist/app.html
├── assets/
│   └── logo.svg                  # Required 1:1 square SVG (>=128x128 viewBox, ~10% margin, light/dark legible)
├── skills/
│   └── notes/
│       └── SKILL.md              # Frontmatter `name: notes` MUST match folder `skills/notes/`
├── docs/
│   ├── agy-architecture.md       # This architecture & API specification
│   └── dsh-reference.md          # DSH v0.6.0 data/feature parity reference
├── src/
│   ├── shared/                   # Shared TS/ESM types, constants, card colors, lane & cron schemas
│   │   ├── types.ts
│   │   └── constants.ts
│   ├── server/                   # Node 22 MCP Server & Backend Engine
│   │   ├── index.ts              # Stdio entrypoint, stdin/SIGTERM lifecycle, RefreshMcpServers support
│   │   ├── data-dir.ts           # Canonical PLUGIN_DATA resolution & atomic JSON / lock helpers
│   │   ├── note-store.ts         # CRUD, lanes, sticky wall coords, revision counter, mtime reload
│   │   ├── asset-store.ts        # Image/file attachment storage -> data: URL & file path helpers
│   │   ├── cron.ts               # 5-field cron + CRON_TZ parser & next-run calculator
│   │   ├── scheduler.ts          # Lease-locked background cron loop & active runState poller
│   │   ├── ls-client.ts          # 3-tier LS discovery + ConversationService & Project RPCs
│   │   ├── project-resolver.ts   # ListProjects/ReadProject + ~/.gemini/config/projects/*.json mapper
│   │   ├── task-dispatch.ts      # Prompt builder + CreateConversation dispatch + state transitions
│   │   ├── webdav-sync.ts        # WebDAV client, backup/restore archive, credential redaction in UI
│   │   ├── dsh-importer.ts       # Read-only one-click importer from ~/.dsh notes/settings/assets
│   │   └── mcp-tools.ts          # Tool & ui:// resource registrations + notes_app_rpc dispatcher
│   └── ui/                       # Single-file MCP App Frontend (React + Tailwind / CSS variables)
│       ├── index.html
│       ├── main.tsx
│       ├── mcp-bridge.ts         # @modelcontextprotocol/ext-apps wrapper, host theme, capabilities
│       ├── styles.css            # Host CSS variable tokens + DSH card glow tokens
│       └── components/           # PaperWallView, KanbanView, CalendarView, EditorDialog, QuickAdd, Settings
├── dist/                         # Committed/built production artifacts loaded by AGY
│   ├── mcp-server.mjs            # Bundled ESM Node 22 MCP server
│   └── app.html                  # Self-contained single-file MCP App (< 10 MiB, target < 1.5 MiB)
└── tests/                        # Node `node --test` unit & integration suites
    ├── store-and-cron.test.mjs
    ├── ls-and-projects.test.mjs
    └── mcp-protocol.test.mjs
```

### 3.2 `plugin.json` (Strict Schema Compliance)

Official schema (`https://antigravity.google/schemas/v1/plugin.json`) enforces `"additionalProperties": false` and `name` pattern `^[a-z0-9]+(-[a-z0-9]+)*$`. **Never add unknown top-level keys** (no `display_name` snake_case — use `displayName` camelCase!).

```json
{
  "$schema": "https://antigravity.google/schemas/v1/plugin.json",
  "name": "agy-plugin-notes",
  "displayName": "智能便签",
  "version": "0.1.0",
  "description": "集纸卡墙、看板泳道、日历视图、工作区任务派发、Cron 定时执行与 WebDAV 云同步于一体的智能便签工具。",
  "logo": "assets/logo.svg",
  "suggestedPrompts": [
    "打开智能便签面板",
    "把当前讨论整理成一张待办便签并绑定当前工作区",
    "查看今日到期和正在执行的便签任务"
  ],
  "author": "yanguirong",
  "license": "MIT",
  "keywords": ["notes", "kanban", "calendar", "cron", "webdav"]
}
```

### 3.3 `mcp_config.json` (Validation Guardrails)

> [!WARNING]
> Per `build-plugins.md` Pre-publish Checklist: **Do NOT duplicate `PLUGIN_ROOT` or `PLUGIN_DATA` inside `"env"`** — Antigravity automatically injects `PLUGIN_ROOT` and `PLUGIN_DATA` into every plugin MCP server's `process.env` and warns on duplicate `"env"` declarations.

```json
{
  "mcpServers": {
    "notes": {
      "command": "node",
      "args": [
        "${PLUGIN_ROOT}/dist/mcp-server.mjs"
      ]
    }
  }
}
```

*Runtime server namespace*: **`agy-plugin-notes_notes`**.
*Hot-reload RPC after rebuilding `dist/mcp-server.mjs`*:
```powershell
$headers = @{ "Content-Type"="application/json"; "x-codeium-csrf-token"=$env:ANTIGRAVITY_CSRF_TOKEN }
Invoke-RestMethod -Method Post -Uri "http://$($env:ANTIGRAVITY_LS_ADDRESS)/exa.language_server_pb.LanguageServerService/RefreshMcpServers" -Headers $headers -Body '{"serverName":"agy-plugin-notes_notes"}'
```
*(Note: Reopening the UI view automatically re-fetches `ui://agy-plugin-notes/app.html` from disk on every mount without needing an MCP server restart if `dist/mcp-server.mjs` reads `dist/app.html` dynamically via `fs.readFile`!)*

### 3.4 `skills/notes/SKILL.md`

- Directory name (`skills/notes/`) **MUST** match YAML frontmatter `name: notes` (exposes `/notes` slash command).
- Teaches the agent when to call `open_notes_board`, `list_notes`, `create_note`, `update_note`, `dispatch_note`, and how to map workspace paths to AGY projects.

### 3.5 CLI Validation Command

```powershell
& "$env:LOCALAPPDATA\agy\bin\agy.exe" plugin validate "$env:USERPROFILE\.gemini\config\plugins\agy-plugin-notes"
```
Expected output: `[ok]` with `✔ skills : 1 processed`, `✔ mcpServers : 1 processed`, exit code `0`.

---

## 4. MCP App Resource, Entrypoints, Tools & CSP Strategy

### 4.1 UI Resource Registration

- **URI**: `ui://agy-plugin-notes/app.html` (must start with `ui://` or host drops UI metadata).
- **MIME Type**: `text/html;profile=mcp-app` (exact string required).
- **Resource `_meta`**:
  ```json
  {
    "ui": {
      "prefersBorder": false
    }
  }
  ```
- **Fresh Read on Mount**: `resources/read` for `ui://agy-plugin-notes/app.html` reads `${PLUGIN_ROOT}/dist/app.html` (or `process.env.AGY_NOTES_APP_HTML` override during dev) via `fs.promises.readFile` on each request so UI rebuilds apply immediately upon closing and reopening the pane.
- **CSP & Single-File Asset Strategy**:
  - Antigravity enforces default CSP `default-src 'none'` inside an isolated opaque/unique-origin iframe (`localStorage`, `IndexedDB`, and `cookies` are unavailable or discarded on close!).
  - Inline `<script>` and `<style>`, plus `data:` and `blob:` images/fonts/media, are **allowed by default** without loosening `_meta.ui.csp`.
  - Bundle **all** JS, CSS, and SVG icons (e.g., `lucide-react`) into `dist/app.html` via `vite-plugin-singlefile`. Do NOT load Google Fonts or CDN scripts.
  - Serve note image attachments from `AssetStore` to the UI as `data:<mime>;base64,<payload>` strings (with thumbnail/lazy loading via `notes_app_rpc` `get_asset` so initial bootstrap stays tiny).
  - Never rely on browser `fetch()` from the iframe (WebDAV and LS RPCs run exclusively in Node inside `mcp-server.mjs`, avoiding CORS and keeping WebDAV credentials out of trajectory logs).

### 4.2 Dual Surface Entrypoints (`global` + `aux_pane`)

Register `open_notes_board` as the UI launcher tool with **both** `global` and `aux_pane` entrypoints:

```json
{
  "name": "open_notes_board",
  "title": "智能便签",
  "description": "打开智能便签面板（支持纸卡墙、看板泳道、日历视图），可按视图模式、泳道、工作区或关键词定位便签。",
  "inputSchema": {
    "type": "object",
    "properties": {
      "view": {
        "type": "string",
        "enum": ["wall", "kanban", "calendar"],
        "description": "初始视图模式（可选）：wall=纸卡墙，kanban=看板，calendar=日历"
      },
      "noteId": {
        "type": "string",
        "description": "直接聚焦或打开编辑的便签 ID（可选）"
      },
      "lane": {
        "type": "string",
        "enum": ["backlog", "todo", "in_progress", "done", "failed"],
        "description": "按看板泳道筛选（可选）"
      },
      "search": {
        "type": "string",
        "description": "初始搜索关键词（可选）"
      }
    }
  },
  "_meta": {
    "ui": {
      "resourceUri": "ui://agy-plugin-notes/app.html",
      "visibility": ["model", "app"]
    },
    "com.google.antigravity/ui": {
      "entrypoints": [
        { "type": "global", "title": "智能便签" },
        { "type": "aux_pane", "title": "智能便签" }
      ]
    }
  }
}
```

**Critical Host Rules Enforced on `open_notes_board`**:
1. **All input properties MUST be optional**: Clicking **智能便签** from the left sidebar (**Plugins** -> `global`) or the Side Panel (`+` / `Overview > Plugins` -> `aux_pane`) invokes `open_notes_board` with **`{}`**.
2. **`CallToolResult` < 1 MiB Cap**: Trajectory step results over `1 MiB` cause Antigravity to drop `structuredContent` delivery to the iframe! Therefore `open_notes_board` MUST return only lightweight launch parameters + counts (`< 4 KB`) in `structuredContent`, and the UI immediately calls `notes_app_rpc({ action: "bootstrap" })` after `app.connect()` to load full notes, settings, and workspaces.
3. **Plain-Text `content` Fallback**: Always include human-readable Markdown summary in `content: [{ type: "text", text: "..." }]` so `agy` CLI and non-UI surfaces work seamlessly.

### 4.3 Model-Facing Tools vs. Single App-Only RPC Gateway

To keep agent context lean and maintain full parity with `@zzerx/dsh-plugin-notes@0.6.0` agent tools while preventing 15+ internal UI helper tools from cluttering `agy` CLI (which ignores `_meta.ui.visibility`), expose:

1. **Model-Facing Agent Tools** (`visibility: ["model", "app"]`, lazy-loaded by default in AGY):
   - Match the exact DSH agent tool semantics documented in `docs/dsh-reference.md` (e.g., `open_notes_board`, `list_notes`, `get_note`, `create_note`, `update_note`, `delete_note`, `dispatch_note`), returning clean Markdown `content` + `structuredContent`.
2. **Single App-Only UI Gateway Tool** (`notes_app_rpc`, `_meta: { "ui": { "visibility": ["app"] } }`):
   - Hidden from the model in Antigravity App (`0` prompt tokens!).
   - Multiplexes all interactive UI actions via `{ action: string, payload?: object }`:
     - `bootstrap`: returns `{ revision, notes, settings, projects, dshImportStatus, schedulerStatus }` (strips raw asset bytes; returns asset metadata + `assetId`s).
     - `poll`: `{ sinceRevision }` -> returns `{ changed: false, revision, activeRuns }` or updated snapshot when revision advanced (e.g., background cron run transitioned `进行中 -> 已完成`).
     - `save_note` / `patch_note` / `reorder_notes` / `move_note_lane` / `delete_note` / `batch_action`: eager atomic mutations returning `{ revision, note }`.
     - `put_asset` / `get_asset` / `delete_asset`: stores/reads base64 `data:` attachments in `${DATA_DIR}/assets/`.
     - `list_projects`: refreshes AGY Projects & Workspaces (`ListProjects` + `ReadProject` + `~/.gemini/config/projects/*.json`).
     - `dispatch_note` / `cancel_note_run`: dispatches note to target AGY `projectId` via `ConversationService/CreateConversation` (or refreshes `GetConversation`).
     - `save_settings` / `webdav_test` / `webdav_backup` / `webdav_list_backups` / `webdav_restore`: WebDAV operations (never echoes raw password back once saved — returns `hasPassword: true`).
     - `dsh_detect` / `dsh_import`: detects `~/.dsh` notes/assets and performs idempotent one-click import with `workspacePath -> projectId` auto-matching.

### 4.4 Frontend `@modelcontextprotocol/ext-apps` Bridge Lifecycle

```ts
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const app = new App({ name: '智能便签', version: '0.1.0' }, {});

// 1. MUST register handlers BEFORE app.connect() so initial notifications are never missed
app.ontoolinput = ({ arguments: args }) => uiStore.applyLaunchFilter(args ?? {});
app.ontoolresult = (result) => {
  if (result?.structuredContent) uiStore.applyLaunchResult(result.structuredContent);
};
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  uiStore.setHostContext(ctx);
};

// 2. Connect & hydrate initial theme + capabilities
await app.connect();
const ctx = app.getHostContext();
if (ctx?.theme) applyDocumentTheme(ctx.theme);
if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
const caps = app.getHostCapabilities(); // Note: `message` & `updateModelContext` are ABSENT in `global` view!
```

**Surface-Specific Capability Rules**:
- **Concurrency Cap**: Antigravity allows **at most 4 concurrent `app.callServerTool()` calls per view** (excess calls fail; in-flight calls abort on tab close). Implement a client-side 3-slot request queue (`p-limit(3)` equivalent) in `mcp-bridge.ts`.
- **No Teardown Event**: Antigravity does **not** send `ui/resource-teardown`. Persist card moves, edits, and coordinates eagerly (debounced `250ms` for drag/typing, immediate on dialog save/blur).
- **Surface Gating (`global` vs `aux_pane`)**:
  - **"开始执行 / 立即派发" (Primary Run Action)**: Calls `notes_app_rpc({ action: "dispatch_note", payload: { noteId } })` on the backend (`ConversationService/CreateConversation`). Works identically in **`global`**, **`aux_pane`**, and **cron**!
  - **"插入到当前对话上下文" (Attach as Context Pill)**: Show button **only** when `Boolean(caps?.updateModelContext)` is true (`aux_pane` / inline); calls `app.updateModelContext({ content: [{ type: "text", text: formattedNoteMarkdown }] })`.
  - **"发送到当前会话" (Send to Active Chat)**: Show button **only** when `Boolean(caps?.message)` is true (`aux_pane` / inline); calls `app.sendMessage({ role: "user", content: { type: "text", text: promptText } })`.
  - **Open Workspace File / External URL**: Use `com.google.antigravity/toggle-aux-pane` (`{ tabType: "fileView", uri: "file:///..." }`, catching `-32601` / `isError` in `global` view) and `app.openLink({ url })` for `http(s)://` links.
- **LRU Background Frame Polling**: Antigravity keeps up to `5` hidden `global`/`aux_pane` iframes mounted in memory. Pause the `2.5s` `poll` interval whenever `document.visibilityState === 'hidden'`, and trigger an immediate `poll` on `visibilitychange -> visible` and `window.focus`.

---

## 5. Language Server Discovery, Project Mapping & Conversation Execution

### 5.1 Three-Tier Language Server Endpoint Discovery (`ls-client.ts`)

An MCP `stdio` server spawned by Hub may outlive or reconnect across Hub reloads and does not always receive `ANTIGRAVITY_LS_ADDRESS` in `process.env`. Resolve `{ baseUrl, csrfToken, pid }` in order:

1. **Tier 0 — Environment Variables**:
   - Check `process.env.ANTIGRAVITY_LS_ADDRESS` and `process.env.ANTIGRAVITY_CSRF_TOKEN || process.env.ANTIGRAVITY_SERVER_CSRF_TOKEN`.
2. **Tier 1 — Daemon Descriptor Files (`< 1 ms`, Zero Subprocesses — Primary Path)**:
   - Scan `~/.gemini/antigravity/daemon/hub_*.json` (plus `~/.gemini/antigravity-cli/daemon/hub_*.json` and `~/.gemini/antigravity-ide/daemon/hub_*.json`).
   - Verified `hub_<port>.json` schema on this machine:
     ```json
     { "httpPort": 58650, "httpsPort": 58649, "csrfToken": "<36-char-uuid>", "pid": 32584, "lsVersion": "2.35.1" }
     ```
   - Filter out historical/stale files via `process.kill(pid, 0)` (treat `EPERM` as alive, `ESRCH` as dead).
   - Sort candidates by: **(a)** `pid === process.ppid` (priority `115` — exact parent Hub!), **(b)** `stat.mtimeMs` descending.
   - Verify candidate with `POST http://127.0.0.1:${httpPort}/exa.language_server_pb.LanguageServerService/GetUserStatus` (`headers: { "Content-Type": "application/json", "x-codeium-csrf-token": csrfToken }`, body `'{}'`, `1500ms` timeout).
3. **Tier 2 — OS Process Fallback**:
   - If Tier 1 finds nothing, enumerate `language_server.exe` / `agy` processes (`Get-CimInstance Win32_Process` + `Get-NetTCPConnection -OwningProcess <pid> -State Listen` on `win32`; `/proc` on Linux; `ps` + `lsof` on macOS), extract `--csrf_token`, and handshake-verify.
4. **Auto-Refresh on Disconnect**:
   - On network error (`ECONNREFUSED` / `UND_ERR_CONNECT_TIMEOUT`) or HTTP `401` / `403`, invalidate cached endpoint (with `4s` cooldown) and re-run discovery once before retrying the RPC.

### 5.2 Listing AGY Projects & Mapping Workspace Paths (`project-resolver.ts`)

> [!NOTE]
> `product.v1.ProjectService/*` does **not** exist on the Connect HTTP server (returns SPA HTML). The verified RPCs live on **`exa.language_server_pb.LanguageServerService`**, backed on disk by **`~/.gemini/config/projects/<projectId>.json`**.

#### A. Live RPC Discovery (Primary when LS is reachable)
1. **`POST /exa.language_server_pb.LanguageServerService/ListProjects`**
   - Headers: `Content-Type: application/json`, `x-codeium-csrf-token: <csrfToken>`
   - Body: `{}`
   - Verified Response:
     ```json
     { "projectIds": ["3e9e9fbe-2dbf-4288-8de5-9417efa60934", "e2994f91-0f9c-4d3a-bf2c-062d6b69195b", "outside-of-project", "..."] }
     ```
2. **`POST /exa.language_server_pb.LanguageServerService/ReadProject`**
   - Headers: `Content-Type: application/json`, `x-codeium-csrf-token: <csrfToken>`
   - Body: `{"id": "<projectId>"}` *(MUST be `"id"`, NOT `"projectId"` — `"projectId"` returns HTTP 400 `id is required`!)*
   - Example Response:
     ```json
     {
       "project": {
         "id": "e2994f91-0f9c-4d3a-bf2c-062d6b69195b",
         "name": "demo-web-app",
         "projectResources": {
           "resources": [
             {
               "gitFolder": {
                 "folderUri": "file:///d%3A/projects/demo-web-app",
                 "defaultBranch": "main"
               }
             }
           ]
         },
         "environments": {
           "environments": [
             {
               "id": "13c153b9-b32c-4086-a4dc-0d10bca6f82b",
               "name": "feature-worktree",
               "resources": {
                 "resources": [
                   {
                     "folderUri": "file:///C:/Users/<username>/.gemini/antigravity/worktrees/demo-web-app/feature-worktree"
                   }
                 ]
               }
             }
           ]
         },
         "isWorkspaceOnly": false
       }
     }
     ```

#### B. Direct Local Config Reader (Zero-Latency Cache & Offline Fallback)
- Read all `*.json` files in `~/.gemini/config/projects/` (e.g. `%USERPROFILE%\.gemini\config\projects\*.json`). Each file contains the exact same `Project` JSON object!

#### C. Filtering & `workspacePath <-> projectId` Normalization Rules
1. **Exclude Internal Sidecar Pseudo-Projects**: Skip any project where `Boolean(project.sidecar?.sidecarId)` is true (e.g., `usage-monitor/panel`, `swarm/swarm_board`, `antigravity-pulse/panel`) or `project.id === "default-cli-project"`.
2. **Extract Folder URIs**: Each entry in `project.projectResources?.resources ?? []` has either `res.folderUri` (plain folder) or `res.gitFolder?.folderUri` (Git repo).
3. **Decode `file://` URI to Clean Path**:
   - Strip `^file://`, run `decodeURIComponent` (converting `%3A` -> `:` and UTF-8 percent-encoded Chinese segments like `%E6%8F%92%E4%BB%B6` -> `插件`), strip leading `/` before Windows drive letter (`/^\/([A-Za-z]:)/` -> `$1`), convert `\` to `/`, and trim trailing `/`.
   - Example: `"file:///d%3A/projects/demo-web-app"` -> display path `"d:/projects/demo-web-app"` (or `"D:/projects/demo-web-app"`), comparison key `"d:/projects/demo-web-app"` on `win32`.
4. **Resolving DSH / User `workspacePath` to `{ projectId, environmentId? }`**:
   - Exact match on normalized `projectResources` folder path -> `{ projectId: project.id }`.
   - Exact match on normalized `environments.environments[].resources.resources[].folderUri` -> `{ projectId: project.id, environmentId: env.id }`.
   - Ancestor prefix match (if a note points to a subdirectory inside a project root, pick longest matching project folder path).
   - Basename fallback (only if unambiguous single match on `project.name`, e.g., `"demo-web-app"`).
   - Unbound notes (no workspace selected) omit `projectId` (or use `"outside-of-project"` when explicitly chosen).

### 5.3 Dispatching a Note & Tracking `runState` (`ConversationService`)

#### A. Create & Start Execution (`CreateConversation`)
- **Endpoint**: `POST http://${lsAddr}/product.v1.ConversationService/CreateConversation`
- **Required Headers**:
  ```json
  {
    "Content-Type": "application/json",
    "Connect-Protocol-Version": "1",
    "x-antigravity-csrf-token": "<csrfToken>"
  }
  ```
- **Request Payload**:
  ```json
  {
    "projectId": "e2994f91-0f9c-4d3a-bf2c-062d6b69195b",
    "environmentId": "13c153b9-b32c-4086-a4dc-0d10bca6f82b",
    "title": "[便签] 修复登录页样式闪烁",
    "model": "pro",
    "tags": ["agy-plugin-notes", "note:note_01J..."],
    "prompt": [
      { "text": "<self-contained task prompt built by task-dispatch.ts>" }
    ]
  }
  ```
  - Omit `projectId` if the note has no bound project; omit `environmentId` unless a specific worktree environment was chosen (`projectId` is mandatory whenever `environmentId` is passed).
  - `model` accepts `"flash_lite"`, `"flash"`, `"pro"`, or a specific model ID (make default configurable in plugin Settings, defaulting to `"flash"` or `"pro"` per user preference; if user selects "Default / Auto", omit `model` or pass configured tier).
  - Include any text/markdown context and local file paths of note image/file attachments (`${DATA_DIR}/assets/<assetFile>`) in `prompt[0].text` so the spawned agent can `read_file` attached screenshots directly!
- **Verified Response**:
  ```json
  {
    "conversation": {
      "id": "b8e01d67-b900-4796-9020-9170972622b5",
      "metadata": {
        "createTime": "2026-11-25T07:38:01.727879300Z",
        "projectId": "e2994f91-0f9c-4d3a-bf2c-062d6b69195b",
        "tags": ["agy-plugin-notes", "note:note_01J..."]
      },
      "annotations": { "title": "[便签] 修复登录页样式闪烁" },
      "state": {
        "runState": "RUN_STATE_RUNNING",
        "updateTime": "2026-11-25T07:38:01.800000000Z"
      }
    }
  }
  ```

#### B. Poll Execution Progress (`GetConversation`)
- **Endpoint**: `POST http://${lsAddr}/product.v1.ConversationService/GetConversation`
- **Headers**: Same as `CreateConversation`.
- **Body**: `{"conversationId": "<id>"}`
- **State Machine Transitions**:
  | Dispatched Note State | `GetConversation` Result | Transition Action |
  | :--- | :--- | :--- |
  | Dispatching | `CreateConversation` throws / HTTP `4xx`/`5xx` | Lane -> `已失败` (`failed`), record `lastError`, `lastRunAt`. |
  | `进行中` (`in_progress`) | `state.runState === "RUN_STATE_RUNNING"` or `"RUN_STATE_CANCELLING"` | Keep in `进行中`; update `activeRun.updatedAt = state.updateTime` and `summary = state.summary`. |
  | `进行中` (`in_progress`) | `state.runState === "RUN_STATE_IDLE"` (seen after `RUNNING`, or immediate settle) | Execution completed: set `lastConversationId`, `lastSummary = state.summary`, `completedAt = now`. For one-shot notes -> move lane to `已完成` (`done`); for recurring cron notes -> record run history entry and either keep in `待办` with next `nextRunAt` or follow DSH recurring schedule rule from `docs/dsh-reference.md`. |
  | `进行中` (`in_progress`) | HTTP `404` (conversation deleted by user) | Clear `activeRun`, mark run `canceled/deleted`, move to `已失败` (with reason `"会话已被删除"`). |
- **Deep Link to Conversation in Chat/Markdown**: Format conversation links as `[查看执行会话](conversation://<conversationId>)` in agent tool outputs.

---

## 6. Persistence, Multi-Surface `DATA_DIR` & Scheduler Lease Lifecycle

### 6.1 Canonical Data Directory Resolution (`data-dir.ts`)

```ts
// Priority order:
// 1. process.env.AGY_NOTES_DATA_DIR (isolated temp dir in unit/integration tests — NEVER touch real data in tests!)
// 2. ~/.agy-plugin-notes (decoupled from AGY plugin_data uninstall cleanup; shared across App, IDE, and CLI)
// Note: When AGY_NOTES_DATA_DIR is unset and ~/.agy-plugin-notes has no persisted data yet,
//       startup runs a one-time non-destructive migration from legacy plugin_data locations.
```

On-disk layout inside `${DATA_DIR}`:
```text
~/.agy-plugin-notes/
├── notes.json            # Schema-versioned notes collection + revision counter
├── settings.json         # UI preferences, default model tier, WebDAV config, DSH import state
├── webdav-meta.json      # WebDAV backup/restore watermark and status
├── scheduler.lock        # Single-leader lease { instanceId, pid, acquiredAt, heartbeatAt }
└── assets/               # Binary attachments (<assetId>.<ext> + <assetId>.meta.json)
```

### 6.2 Atomic Writes & Cross-Process Coherence
1. Write JSON to `${filePath}.${process.pid}.${ seq }.tmp`, `fsync`, then `rename` over `${filePath}` (with up to 3 short `25ms` backoff retries on `EPERM` / `EACCES` for Windows Defender / file-indexer locks).
2. Before any mutation in `NoteStore`, `statSync(notesPath).mtimeMs`: if `mtimeMs` changed externally since last load, reload and merge before writing, incrementing monotonic `revision`.

### 6.3 Background Scheduler Lifecycle (`scheduler.ts`)
1. **Startup**: Called when `mcp-server.mjs` boots. Immediately attempts to acquire `${DATA_DIR}/scheduler.lock` (succeeds if missing, `!isPidAlive(lock.pid)`, or `Date.now() - lock.heartbeatAt > 45_000`).
2. **Leader Loop**:
   - Heartbeat timer (`15s`): refreshes `heartbeatAt` in `scheduler.lock`.
   - Cron tick timer (`15s` aligned check): evaluates enabled notes with `schedule` (`cron` + optional `CRON_TZ` / local timezone `Intl.DateTimeFormat().resolvedOptions().timeZone`, e.g. `Asia/Shanghai`). Uses persisted `lastTriggeredSlot` / `nextRunAt` in `notes.json` so Hub restarts neither double-fire the same minute nor silently drop due schedules (with configurable catch-up window, e.g., `<= 10 min` overdue fires once, older missed slots advance `nextRunAt` cleanly).
   - Active Run Poller (`3s` when `activeRuns.size > 0`, idle `0` RPCs when no note is `进行中`!): polls `ConversationService/GetConversation` for notes with `activeRun.conversationId` and updates lane state on transition to `RUN_STATE_IDLE`.
3. **Standby Loop**: If another live PID holds `scheduler.lock`, re-check lock every `30s` and promote to leader automatically if the previous holder exits.
4. **Clean Shutdown**: On `process.stdin` `end`/`close`, `SIGTERM`, or `SIGINT`, stop timers, delete `scheduler.lock` if owned by `instanceId`, flush pending writes, and `process.exit(0)`.

---

## 7. Phase 2 Parallel Implementation Module Boundaries

To maximize parallel velocity in Phase 2 with **zero file collisions**, split implementation across 3 (or 4) clean ownership slices after reading `docs/agy-architecture.md` + `docs/dsh-reference.md`:

| Worker Slice | Owned Files | Responsibilities & Verification |
| :--- | :--- | :--- |
| **1. Core Domain, Storage, Sync & DSH Import** (`backend-store`) | `package.json`, `tsconfig.json`, `src/shared/**`, `src/server/data-dir.ts`, `src/server/note-store.ts`, `src/server/asset-store.ts`, `src/server/webdav-sync.ts`, `src/server/dsh-importer.ts`, `tests/store-and-cron.test.mjs` | Exact DSH data model parity (`Note`, 5 Kanban lanes `待规划/待办/进行中/已完成/已失败`, sticky wall positions, card colors, attachments), atomic persistence, WebDAV backup/restore, and read-only `~/.dsh` one-click migration. |
| **2. AGY LS Bridge, Cron Engine & MCP Server** (`backend-mcp`) | `src/server/ls-client.ts`, `src/server/project-resolver.ts`, `src/server/cron.ts`, `src/server/task-dispatch.ts`, `src/server/scheduler.ts`, `src/server/mcp-tools.ts`, `src/server/index.ts`, `skills/notes/SKILL.md`, `tests/ls-and-projects.test.mjs`, `tests/mcp-protocol.test.mjs` | 3-tier LS discovery, `ListProjects`/`ReadProject` + `~/.gemini/config/projects/*.json` mapper, `CreateConversation`/`GetConversation` task dispatch & `runState` poller, lease-locked cron scheduler, `ui://` resource + `open_notes_board` (`global` + `aux_pane`) + model tools + `notes_app_rpc`, and `esbuild` bundle `dist/mcp-server.mjs`. |
| **3. Single-File MCP App Frontend** (`frontend-ui`) | `vite.config.ts`, `src/ui/**`, `assets/logo.svg`, `dist/app.html` | Crafted, responsive UI built on `@modelcontextprotocol/ext-apps@2.0.4`: `纸卡墙` (Paper Wall free/grid cards with DSH bottom glow gradients), `看板` (5-lane drag-and-drop Kanban), `日历` (Calendar due/cron view), rich Markdown `EditorDialog` + image paste/upload, `QuickAdd`, color/search/workspace filter bar, Settings (WebDAV + DSH one-click import + default model tier), Light/Dark host theme sync, bundled into single-file `dist/app.html`. |
| **4. Final Manifest Wiring & End-to-End Verification** (`integrator` / `coordinator`) | `plugin.json`, `mcp_config.json`, `README.md` | Write `mcp_config.json` and `plugin.json` once `dist/mcp-server.mjs` + `dist/app.html` build cleanly; run `node --test`, `agy.exe plugin validate`, `GetAllPlugins` + `GetMcpServerStates` live health checks. |
