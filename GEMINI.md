# GEMINI.md — 项目架构、命令门禁与代码约定

本文件为 `agy-plugin-notes`（**智能便签**）仓库的工程与编码基线。Git 分支管理、PR 门禁与版本发布流程见根目录 `AGENTS.md`。

## 1. 项目概览与核心架构

`agy-plugin-notes` 是面向 Google Antigravity 的**单进程原生 MCP App 插件**（运行时服务命名空间：`agy-plugin-notes_notes`）：

- **双入口单文件 UI**：通过 `open_notes_board` 同时挂载左侧栏全屏页（`global`）与右侧辅助面板（`aux_pane`），前端由 Vite 内联打包为单文件 `dist/app.html`（资源 URI `ui://agy-plugin-notes/app.html`，MIME `text/html;profile=mcp-app`）。
- **单进程后端与租约调度**：`mcp_config.json` 启动 `dist/mcp-server.mjs`（stdio），在同一 Node 进程内统一管理便签存储、附件落盘、WebDAV 备份/恢复、DSH 迁移及基于文件租约锁（`scheduler.lock`）的单 Leader 后台定时调度。
- **宿主桥接与会话派发**：服务端通过三层发现机制（环境变量 → `~/.gemini/antigravity*/daemon/hub_*.json` → 系统进程探测）连接 Antigravity Language Server，调用 `LanguageServerService` 解析项目/模型，并通过 `ConversationService` 在目标工作区自动创建与轮询任务会话。
- **数据与产物隔离**：运行时用户数据默认位于 `~/.agy-plugin-notes/`（与 Antigravity 插件安装及卸载清理的 `plugin_data` 生命周期彻底解耦，并在首次启动时自动兼容迁移旧版 `plugin_data/agy-plugin-notes/` 数据）；构建产物 `/dist/` 与发布包 `/release/` 已由 `.gitignore` 忽略，不在 Git 中追踪。

## 2. 目录结构

```text
.
├── plugin.json                  # Antigravity 插件清单（Schema 强校验，版本号须与 package.json 一致）
├── mcp_config.json              # MCP stdio 启动声明（node ${PLUGIN_ROOT}/dist/mcp-server.mjs）
├── skills/notes/SKILL.md        # 插件内置技能（目录名 notes 须与 frontmatter `name: notes` 一致）
├── assets/logo.svg              # 插件方形 SVG 图标
├── src/
│   ├── shared/                  # 前后端共享纯类型与常量（零 Node/DOM 运行时依赖）
│   │   ├── constants.ts         # 6 种便签色、5 列看板状态、5 种定时模式、前缀与限额常量
│   │   └── types.ts             # NoteRecord、NoteLane、NoteSchedule、NotesAppRpcAction 等契约
│   ├── server/                  # Node.js 22 MCP 服务端与后台引擎
│   │   ├── index.ts             # stdio 入口、模块装配与 stdin/SIGTERM/SIGINT 优雅退出（< 1.2s）
│   │   ├── data-dir.ts          # 数据目录优先级解析、Windows 重试原子写与 mtimeMs 探测
│   │   ├── note-store.ts        # 便签/设置 CRUD、revision 单调递增、mtime 外部变更自动重载、任务租约
│   │   ├── asset-store.ts       # 图片/文件附件存储，自动剥离正文内联 data:image/* 为引用
│   │   ├── schedule.ts          # 定时触发计算（once/interval/daily/weekly/monthly）与逾期判定
│   │   ├── scheduler.ts         # 基于 scheduler.lock 的单实例定时触发器、会话轮询与定时 WebDAV 备份
│   │   ├── ls-client.ts         # Language Server 三层端点发现、模型列表查询与会话 RPC 封装
│   │   ├── project-resolver.ts  # ListProjects/ReadProject 与本地 ~/.gemini/config/projects/*.json 映射
│   │   ├── task-dispatch.ts     # 任务 Prompt 组装（`⇲ <title>`）与 CreateConversation 派发
│   │   ├── webdav-sync.ts       # WebDAV 快照备份、保留策略清理与安全恢复（回传配置强制脱敏密码）
│   │   ├── dsh-importer.ts      # 从 ~/.dsh（或 DSH_HOME）只读检测并幂等导入便签与附件
│   │   └── mcp-tools.ts         # 注册 ui:// 资源、10 个模型工具（open_notes_board / notes_*）与前端网关 notes_app_rpc
│   └── ui/                      # 单文件 MCP App 前端（React 18）
│       ├── index.html & main.tsx# 视图挂载入口
│       ├── App.tsx              # 纸卡墙 / 看板 / 日历三视图主壳层、全局快捷键与弹窗编排
│       ├── mcp-bridge.ts        # @modelcontextprotocol/ext-apps 桥接、3 并发限流队列、主题同步与 ?preview=1 预览模式
│       ├── styles.css           # 亮/暗双主题 CSS 变量令牌、@property 过渡与窄侧栏（~400px）响应式样式
│       ├── components/          # useBoard 状态轮询、motion（usePresence / useFlipBoard）、tokens、format、schedule、NoteBits
│       ├── views/               # PaperWallView、KanbanView、CalendarView、SettingsDialog
│       └── editor/              # Tiptap + Markdown 富文本编辑器、任务附表（TaskSheet）、代码高亮与媒体视图
├── scripts/
│   ├── build.mjs                # esbuild 服务端打包 + Vite 前端单文件构建 + 体积/CSP 静态校验
│   ├── pack-release.mjs         # 版本一致性校验并生成单根目录 release/agy-plugin-notes.zip 与 .sha256
│   └── release-notes.mjs        # 从 CHANGELOG.md 提取对应版本章节生成 release/RELEASE_NOTES.md
├── tests/
│   ├── store-and-sync.test.mjs  # 原子写、跨进程同步、附件剥离、定时算法、DSH 导入与 WebDAV 测试
│   ├── ls-and-mcp.test.mjs      # LS 发现、项目映射、任务派发与 MCP 工具/RPC 集成测试
│   ├── release-notes.test.mjs   # 发版说明提取与拼装单测
│   └── e2e-verify.mjs           # 拉起 dist/mcp-server.mjs 的端到端 stdio 协议、CSP 与工具链路验收
├── docs/                        # 架构、DSH 对照、动效规范与开源工作流文档（细节如有演进以 src/ 现行代码为准）
├── .agents/skills/              # 仓库维护专用技能（pr / review / vuln-check，不打入发布包）
└── .github/                     # PULL_REQUEST_TEMPLATE.md 及 workflows/（ci.yml 三端验证、release.yml 自动发版）
```

## 3. 技术栈与环境要求

- **运行环境**：Node.js `>= 22`（ESM，`"type": "module"`），包管理器 `pnpm >= 10`（锁定 `pnpm-lock.yaml`）。
- **语言与校验**：TypeScript `5.8`（`strict: true`，`moduleResolution: "bundler"`，`jsx: "react-jsx"`），`zod` 运行时入参校验。
- **后端与协议**：`@modelcontextprotocol/sdk` (`^1.32.2`) + Node 原生标准库（`node:fs`、`node:http`、`node:crypto`、`node:zlib`，零原生 C++ 依赖）。
- **前端与编辑器**：React `18.3`、`@modelcontextprotocol/ext-apps` (`^2.0.4`)、Tiptap `2.27` + `tiptap-markdown` + `lowlight`/`highlight.js`、`lucide-react`、原生 CSS Custom Properties。
- **构建与测试**：`esbuild`（目标 `node22` ESM 单文件）+ `vite` `6` + `vite-plugin-singlefile`（`emptyOutDir: false`，避免清空同目录的 `mcp-server.mjs`）；测试采用 Node 原生 `node:test` + `node:assert/strict` + `tsx`。

## 4. 构建、检查与测试命令

> **静态检查（Lint）说明**：本仓库未配置独立的 ESLint / Biome / Prettier；静态门禁由 `pnpm run typecheck`（TypeScript 严格检查）、`scripts/build.mjs`（产物体积与外链拦截）及 `tests/e2e-verify.mjs`（HTML/CSS CSP 扫描）共同承担。

| 命令 | 作用与前置条件 |
| :--- | :--- |
| `pnpm install --frozen-lockfile` | 按锁文件安装全部依赖 |
| `pnpm run typecheck` | 执行 `tsc --noEmit` 全量严格类型检查 |
| `pnpm run build` | 构建 `dist/mcp-server.mjs` 与 `dist/app.html`，并校验 `app.html <= 10 MiB` 且无外链脚本/样式 |
| `pnpm run build:server` | 仅重新打包服务端 `dist/mcp-server.mjs`（`--server-only`） |
| `pnpm run build:ui` | 仅重新打包前端单文件 `dist/app.html`（`vite build`） |
| `pnpm test` | 通过 `tsx` 直接对 `src/` 源码运行 `tests/*.test.mjs` 单测与集成测试（无需预先构建 `dist/`） |
| `pnpm run test:e2e` | 运行 `tests/e2e-verify.mjs` 实测 `dist/mcp-server.mjs` 与 `dist/app.html`（**须先执行 `pnpm run build`**） |
| `pnpm run test:all` | 运行全部单测 + E2E 测试（**须先执行 `pnpm run build`**） |
| `pnpm run pack:release` | 校验双端 `version` 一致并生成 `release/agy-plugin-notes.zip` 与 `.sha256`（依赖 `dist/` 已构建） |
| `pnpm run release:notes` | 校验 `CHANGELOG.md` 对应版本章节并生成 `release/RELEASE_NOTES.md` |

**代码改动后的标准本地门禁顺序**：

```powershell
pnpm run typecheck
pnpm run build
pnpm run test:all
```

本机已安装 Antigravity CLI 时，可额外校验插件清单与目录合法性（路径参数必须置于最前）：

```powershell
& "$env:LOCALAPPDATA\agy\bin\agy.exe" plugin validate .
```

## 5. 代码约定与架构护栏

### 5.1 模块与编码风格
- **格式约定**：2 空格缩进、单引号、保留语句分号、统一使用 ESM。`src/` 内采用无扩展名相对导入；`tests/*.mjs` 直接导入 TypeScript 源码时显式携带 `.ts` 后缀。
- **分层隔离**：`src/shared/` 严禁引入 `node:*`、React 或浏览器 API；前端与后端的数据交互类型统一在 `src/shared/types.ts` 定义。
- **最小改动**：遵循现有文件职责与命名风格，不引入未请求的抽象层、额外第三方框架或无用配置。

### 5.2 存储、并发与安全约束
- **测试数据强隔离**：任何自动化测试严禁触碰 `~/.agy-plugin-notes/` 或 `~/.gemini/antigravity/plugin_data/` 真实用户目录，必须创建系统临时目录并注入 `AGY_NOTES_DATA_DIR`（DSH 导入测试同步注入 `DSH_HOME`）。
- **原子持久化**：读写 JSON 状态文件必须复用 `src/server/data-dir.ts` 的 `writeJsonAtomic` / `readJsonSafe`（含 `.tmp` + `fsync` + Windows `EPERM`/`EACCES`/`EBUSY` 退避重试），禁止直接覆盖写 `notes.json` 或 `settings.json`。
- **凭据脱敏与附件剥离**：WebDAV 密码仅允许保存在服务端 `settings.json`，返回给前端或工具前必须通过 `sanitizePublicSettings` 转换为 `hasPassword: boolean`；便签正文中的 `data:image/*` 必须经 `AssetStore` 剥离落盘并替换为 `notes-asset:` 引用。

### 5.3 MCP 工具与沙箱前端约束
- **启动器轻量化**：`open_notes_board` 所有入参必须保持可选（宿主从侧边栏或面板打开时传入 `{}`），且返回载荷保持极简（`< 4 KB`，避开宿主 `1 MiB` 轨迹结果上限）；完整状态由前端连接后通过 `notes_app_rpc({ action: 'bootstrap' })` 获取。
- **工具可见性分离**：面向 Agent 的工具保持精简语义（`open_notes_board` 及 `notes_*`，未经用户明确要求严禁擅自篡改已有便签的标题、正文或颜色）；纯 UI 交互动作统一收敛至单网关 `notes_app_rpc`（`_meta.ui.visibility: ["app"]`）。
- **严格 CSP 与无状态沙箱**：前端运行于 `default-src 'none'` 的隔离 iframe 中——**严禁**引入任何外部 `http(s)://` 脚本、样式、`@import` 或网络字体；**严禁**依赖 `localStorage` / `IndexedDB` 或在前端直接跨域 `fetch` 外部服务（WebDAV 与 LS 请求均在 Node 服务端完成）。
- **宿主桥接生命周期**：`app.ontoolinput`、`app.ontoolresult`、`app.onhostcontextchanged` 必须在 `await app.connect()` **之前**注册；所有 `callServerTool` 调用必须走 `mcp-bridge.ts` 的 3 并发限流器（宿主单视图硬上限为 4 并发），并在 `document.visibilityState === 'hidden'` 时暂停后台轮询。

### 5.4 UI、动效与版本同步
- **双主题与多视口**：样式统一使用 `src/ui/styles.css` 定义的 CSS 变量令牌，确保暗色（默认 `:root`）与亮色（`:root[data-theme='light']`）以及 `~400px` 右侧窄栏至全屏宽视口均无溢出或对比度缺失。
- **动效与可访问性**：展开/关闭与卡片重排统一复用 `src/ui/components/motion.ts`（`usePresence`、`useFlipBoard`），并兼容 `prefers-reduced-motion: reduce`；保留表单可访问标签，删除/覆盖恢复等不可逆操作必须提供明确确认提示。
- **双清单版本同源**：修改版本号时必须同步更新 `package.json`、`plugin.json` 与 `CHANGELOG.md`（详见 `AGENTS.md`）。
