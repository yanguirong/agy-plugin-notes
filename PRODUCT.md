# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Individual developers working daily inside Google Antigravity across one or more local project workspaces.
- **Jobs to be done:**
  - Capture quick notes, snippets, images, checklists, and ideas alongside an active AI chat session without leaving Antigravity.
  - Organize notes across projects and convert actionable notes into workspace-bound AI tasks with Kanban status tracking, due dates, and Cron schedules.
  - Monitor, re-run, and review background AI task sessions initiated from notes.

## Product Purpose

**智能便签** (`agy-plugin-notes`) turns lightweight sticky notes inside Google Antigravity into an integrated personal knowledge and AI task workspace. Success means zero-friction capture in the narrow side pane during active work, dependable overview and scheduling across projects in the full-screen board, and complete local ownership of user data.

## Positioning

A zero-external-server, local-first native Antigravity MCP App plugin that bridges quick sticky-note capture and automated workspace-bound AI agent execution—running everything (storage, asset offloading, WebDAV snapshot backup/restore, DSH import, and single-leader Cron scheduling) in one local Node.js MCP process with direct Antigravity Language Server (`ConversationService`) dispatch.

## Operating Context

- **Host environment:** Runs inside Google Antigravity via MCP App (`ui://agy-plugin-notes/app.html`) in two equally important surfaces:
  1. Right-side auxiliary pane (`aux_pane`, ~400px narrow viewport) alongside active chat conversations.
  2. Sidebar full-page view (`global`, wide desktop viewport) for multi-project organization, Kanban management, and Calendar scheduling.
- **Host theme & lifecycle:** Inherits light and dark themes from Antigravity; iframe views may be LRU-cached and hidden in the background, so polling pauses when hidden and syncs on focus/visibility.
- **Data lifecycle:** User notes, attachments, schedules, and settings live in `~/.agy-plugin-notes/`, decoupled from plugin install/uninstall and host `plugin_data` caches (with automatic one-time migration from legacy `plugin_data/agy-plugin-notes/`).
- **Adjacent workflows:** Optional read-only migration from `~/.dsh` (DSH sticky notes) and manual/scheduled WebDAV snapshot backup with safety-backup-first restore.

## Capabilities and Constraints

- **Confirmed capabilities:**
  - Three synchronized views: Paper Wall (纸卡墙, 6-color sticky notes, pinning, archive drawer), 5-lane Kanban (`待规划 / 待办 / 进行中 / 已完成 / 已失败`), and 42-cell Calendar view.
  - Rich Markdown editor (Tiptap) supporting checklists, tables, code blocks, inline image/file attachments (stripped from inline data URLs into local asset references), debounced auto-save, and explicit save/discard confirmation.
  - Workspace binding, one-click task dispatch (`⇲ <title>`), active run lease tracking, and 5 scheduling modes (`once / interval / daily / weekly / monthly`) driven by a single-leader `scheduler.lock` engine.
  - Optional host chat bridge actions (attach note to model context / send to chat when supported by host), WebDAV backup/restore (credentials never returned in plaintext), DSH import, and GitHub Release update checks/in-place installer.
- **Hard technical & security constraints:**
  - **Strict offline CSP sandbox (`default-src 'none'`):** Bundled into a single self-contained `dist/app.html` (`<= 10 MiB`); zero external `http(s)://` scripts, styles, fonts, or direct browser network fetches.
  - **Stateless iframe:** No reliance on `localStorage` or `IndexedDB`; all state persists via MCP server RPC (`notes_app_rpc`) through a 3-concurrent request limiter (host hard limit is 4 per view).
  - **Lightweight launcher:** `open_notes_board` accepts optional args (`{}`) and returns a minimal payload (`< 4 KB`).
  - **Atomic local persistence & privacy:** All state writes use atomic temp-file + fsync swaps (Windows retry-safe); credentials remain server-side and are sanitized as `hasPassword: boolean`.
- **Undecided / future scope:** Internationalization beyond Simplified Chinese is not currently scheduled.

## Brand Commitments

- **Product name:** 智能便签 (`agy-plugin-notes`)
- **Logo asset:** `assets/logo.svg`
- **Voice & copy:** Simplified Chinese (`zh-CN`), concise, direct, practical developer-tool tone; clear confirmations before destructive or background-automated actions (deleting, restoring snapshots, enabling scheduled execution).

## Evidence on Hand

- Plugin manifest and metadata: `plugin.json`, `package.json`, `mcp_config.json`
- Product documentation and architecture specs: `README.md`, `GEMINI.md`, `AGENTS.md`, `docs/`
- Logo asset: `assets/logo.svg`
- Incumbent UI implementation: `src/ui/` (`src/ui/styles.css`, `src/ui/editor/editor.css`, `src/ui/views/`, `src/ui/editor/`)
- Automated verification suite (unit, integration, and stdio E2E): `tests/`
- **Absences not to fabricate:** No external customer testimonials, benchmarks, pricing tiers, or cloud SaaS hosting claims exist.

## Product Principles

1. **Dual-surface parity without clutter:** Both the ~400px right side pane and the wide full-screen view are first-class workspaces; workflows must stay usable, fast, and uncluttered at either width.
2. **Capture first, automate seamlessly:** Taking a quick note must stay effortless; task lanes, workspace binding, and Cron schedules layer on progressively only when a note becomes an actionable task.
3. **Calm precision for daily work:** Every control, state label, and confirmation should earn its space—favoring clarity, scanability, and predictable state transitions over decorative noise.
4. **Local ownership & safe recovery:** User notes never require an external backend, never vanish on plugin upgrades, and always provide recoverable paths for failed tasks, dirty closes, or backup restores.
5. **Respect the host sandbox:** Operate cleanly within Antigravity's strict CSP, RPC concurrency limits, theme switching, and keyboard workflows.

## Accessibility & Inclusion

- **Keyboard-first workflow:** Support intuitive keyboard navigation and shortcuts (`Esc`, `Ctrl+S`, `Ctrl+Enter`, `Ctrl+K`, board navigation) across all views and modals.
- **Baseline standard:** Target WCAG AA contrast and keyboard reachability across both light and dark themes, including `prefers-reduced-motion: reduce` and clear focus visibility (with High Contrast Mode fallbacks where custom focus styling is used).
