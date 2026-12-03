<div align="center">

<img src="assets/logo.svg" alt="智能便签 Logo" width="84" />

# 智能便签 (`agy-plugin-notes`)

Google Antigravity 原生单进程 MCP App 插件——集**纸卡墙**、**5 列任务看板**、**42 格月历**、**富文本 Markdown 编辑器**、**工作区会话派发**、**Cron 定时执行**与 **WebDAV 云备份**于一体，零原生 C++ 依赖。

[![Release](https://img.shields.io/github/v/release/yanguirong/agy-plugin-notes?style=flat-square&color=2A5E76&label=release)](https://github.com/yanguirong/agy-plugin-notes/releases/latest)
[![License](https://img.shields.io/github/license/yanguirong/agy-plugin-notes?style=flat-square&color=3b82f6)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-10b981?style=flat-square&logo=node.js&logoColor=white)](#本地开发与构建)
[![MCP App](https://img.shields.io/badge/MCP%20App-single--file%20UI-6366f1?style=flat-square)](#mcp-工具与能力)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-64748b?style=flat-square)](#快速安装)

[核心特性](#核心特性) · [界面预览](#界面预览) · [快速安装](#快速安装) · [使用指南](#使用指南) · [MCP 工具](#mcp-工具与能力) · [本地开发](#本地开发与构建)

<br />

<img src="docs/images/preview-wall.png" alt="智能便签纸卡墙预览" width="100%" />

<br />

[Releases 发布页](https://github.com/yanguirong/agy-plugin-notes/releases/latest) · [直接下载安装包 (`agy-plugin-notes.zip`)](https://github.com/yanguirong/agy-plugin-notes/releases/latest/download/agy-plugin-notes.zip) · [更新日志 (`CHANGELOG.md`)](CHANGELOG.md)

</div>

---

## 核心特性

- **双入口原生 MCP App**：同时注册左侧栏全屏页（`global`）与右侧辅助面板（`aux_pane`），前端编译为单文件沙箱应用（`dist/app.html`，严格 `default-src 'none'` CSP），自动跟随 Antigravity 暗/亮双主题并适配从 `400px` 窄侧栏到全屏宽视口。
- **三视图无缝联动**：
  - **纸卡墙**：6 色角标光晕纸卡、SVG 折角置顶、待办进度徽章（如 `3/4`）、归档抽屉，支持**关键词 + 项目工作区 + 颜色**三维度叠加过滤。
  - **看板泳道**：`待规划 / 待办 / 进行中 / 已完成 / 已失败` 5 列拖拽泳道、每列独立的完整/紧凑卡片切换、行内截止日期与定时开关、`Alt+←/→` 键盘跨列迁移及运行计时。
  - **日历视图**：周一至周日 42 格月视图，以**蓝圆（截止）**、**绿空心环（定时）**、**琥珀方块（执行成功）**、**红菱形（执行失败）**四形态直观标示每日事项并联动当日清单。
- **Tiptap 富文本与 Markdown 双向编辑**：支持标题、无序/有序列表、可勾选待办清单、代码块语法高亮、表格、链接及图片/文件附件（内联 `data:image/*` 自动剥离落盘为 `notes-asset:` 引用），编辑停顿约 1 秒自动保存并支持报错就地重试。
- **后台定时与工作区任务派发**：内置带文件租约锁（`scheduler.lock`）的后台单 Leader 调度引擎，支持**单次 / 间隔 / 每日 / 每周 / 每月** 5 种定时模式；通过 Antigravity `LanguageServerService` 与 `ConversationService` 在绑定的工作区项目中自动发起并追踪任务会话。
- **WebDAV 云同步与 DSH 一键迁移**：支持手动与定时 WebDAV 快照备份、保留份数自动清理、恢复前自动创建本地安全快照，以及从 `~/.dsh`（DeepSeek Harness）只读检测并幂等导入既有便签与图片附件。
- **数据隔离与 SHA-256 安全更新**：所有便签、附件与配置持久化于独立目录 `~/.agy-plugin-notes/`（自动兼容迁移旧版 `plugin_data`），插件卸载或覆盖升级均不丢失数据；内置 GitHub Release 检查与 SHA-256 完整性校验安装器（异常自动回滚）。

---

## 界面预览

### 三视图与富文本任务编辑

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/view-kanban.png" alt="5 列任务看板泳道" width="100%" />
      <br />
      <b>5 列任务看板</b>
      <br />
      <sub>支持待规划、待办、进行中、已完成、已失败 5 列拖拽流转、紧凑密度切换、运行计时与一键执行/重跑/重置</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/view-calendar.png" alt="42 格月历视图" width="100%" />
      <br />
      <b>42 格月历视图</b>
      <br />
      <sub>以蓝圆（截止）、绿空心环（定时）、琥珀方块（成功）、红菱形（失败）四形态区分事项并联动当日议程</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/images/view-editor.png" alt="富文本编辑器与任务配置面板" width="100%" />
      <br />
      <b>富文本编辑与任务配置</b>
      <br />
      <sub>左侧 Tiptap Markdown 编辑器（含待办清单与代码块），右侧可展开绑定工作区、执行模型、截止日与定时规则</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/images/preview-wall.png" alt="纸卡墙视图" width="100%" />
      <br />
      <b>纸卡墙总览</b>
      <br />
      <sub>6 色纸卡与置顶折角、待办进度徽章、所属项目标识以及顶部多条件筛选栏</sub>
    </td>
  </tr>
</table>

### 亮色主题与 420px 窄侧栏适配

<table>
  <tr>
    <td align="center" width="380">
      <img src="docs/images/sidebar-light.png" alt="亮色主题 420px 窄侧栏视图" width="360" />
    </td>
    <td valign="middle">
      <b>兼顾全屏大屏与右侧辅助窄栏</b>
      <ul>
        <li><b>主题自适应</b>：遵循 Antigravity 宿主上下文自动切换暗色（默认）与亮色暖纸主题，通过 WCAG AA 对比度调优与统一 Cobalt 焦点环。</li>
        <li><b>窄栏不裁切</b>：在约 <code>400px–420px</code> 的对话旁右侧辅助面板中自动折叠次级控件、重排筛选栏并保持卡片与编辑抽屉完整可滚动。</li>
        <li><b>全键盘无障碍</b>：支持 <code>Ctrl+K</code> / <code>/</code> 全局检索、<code>Space</code> 打开卡片、看板 <code>Alt+←/→</code> 跨列迁移及弹窗焦点陷阱与焦距回溯。</li>
      </ul>
    </td>
  </tr>
</table>

---

## 快速安装

> Release 压缩包内已包含预构建好的单文件产物（`dist/mcp-server.mjs` 与 `dist/app.html`），**无需安装依赖或执行构建**。解压时请保持插件文件夹名称为 `agy-plugin-notes`。

### 方式一：下载 Release 压缩包（推荐）

1. 前往 [Releases 发布页](https://github.com/yanguirong/agy-plugin-notes/releases/latest) 下载 `agy-plugin-notes.zip`；
2. 解压至 Antigravity 插件目录，确保目录结构为 `~/.gemini/config/plugins/agy-plugin-notes/plugin.json`；
3. 在 Antigravity 左侧栏打开 **Customizations → Plugins**，刷新并启用 **智能便签**。

<details>
<summary>Windows (PowerShell) 与 macOS / Linux 一键安装命令</summary>

**Windows (PowerShell)：**

```powershell
$pluginsDir = "$env:USERPROFILE\.gemini\config\plugins"
New-Item -ItemType Directory -Path $pluginsDir -Force | Out-Null
$zipPath = "$env:TEMP\agy-plugin-notes.zip"
Invoke-WebRequest -Uri "https://github.com/yanguirong/agy-plugin-notes/releases/latest/download/agy-plugin-notes.zip" -OutFile $zipPath
Expand-Archive -Path $zipPath -DestinationPath $pluginsDir -Force
```

**macOS / Linux：**

```bash
mkdir -p ~/.gemini/config/plugins
curl -fsSL "https://github.com/yanguirong/agy-plugin-notes/releases/latest/download/agy-plugin-notes.zip" -o /tmp/agy-plugin-notes.zip
unzip -oq /tmp/agy-plugin-notes.zip -d ~/.gemini/config/plugins/
```

</details>

### 方式二：源码克隆与本地构建

若你希望直接从源码开发或二次定制，需本机已安装 Node.js `>= 22` 与 `pnpm >= 10`：

```bash
git clone https://github.com/yanguirong/agy-plugin-notes.git ~/.gemini/config/plugins/agy-plugin-notes
cd ~/.gemini/config/plugins/agy-plugin-notes
pnpm install --frozen-lockfile
pnpm run build
```

---

## 使用指南

### 打开入口

- **左侧栏全屏**：点击左侧栏 **Plugins → 智能便签**；
- **右侧辅助面板**：在对话旁点击 `+` → **Plugins → 智能便签**，或在对话中直接让助手“打开智能便签面板”（`open_notes_board`）；
- **内置引导提示词**：可直接在对话中尝试 *“把当前讨论整理成一张待办便签并绑定当前工作区”* 或 *“查看今日到期和正在执行的便签任务”*。

### 快捷键一览

| 操作 | 快捷键 | 适用场景 |
| :--- | :--- | :--- |
| 全局检索便签 | `Ctrl+K` 或 `/` | 纸卡墙 / 看板 / 日历 |
| 保存当前便签（不关闭弹窗） | `Ctrl+S`（macOS `Cmd+S`） | 便签编辑页 |
| 保存并关闭编辑页 | `Ctrl+Enter`（macOS `Cmd+Enter`） | 便签编辑页 |
| 插入或编辑超链接 | `Ctrl+K`（macOS `Cmd+K`） | 富文本编辑区 |
| 看板任务跨列迁移 | `Alt+←` / `Alt+→` | 看板聚焦任务卡片时 |
| 打开聚焦的便签/任务卡片 | `Space` / `Enter` | 纸卡墙 / 看板卡片 |
| 停顿自动保存 | 停止输入约 `1s` 自动触发 | 便签编辑页 |
| 关闭当前浮层或确认框 | `Esc` | 任意弹窗 |

### 进阶说明

<details>
<summary>数据存储位置、旧版自动迁移与升级保护</summary>

- **独立用户数据目录**：所有便签（`notes.json`）、附件（`assets/`）、设置（`settings.json`）及更新状态默认保存在 `~/.agy-plugin-notes/`（Windows 为 `%USERPROFILE%\.agy-plugin-notes\`），与插件安装目录和宿主 `plugin_data` 彻底解耦。可通过环境变量 `AGY_NOTES_DATA_DIR` 自定义位置。
- **卸载重装不丢失数据**：覆盖插件目录升级或在 Antigravity 中移除重装后，既有便签与附件均完整保留；若检测到旧版 `plugin_data/agy-plugin-notes/` 数据，首次启动会自动无损迁移。
- **内置更新器**：在 **设置 → 关于** 中可手动检查或配置自动检查（每 12 小时）与同大版本空闲自动更新，安装包经过 `SHA-256` 校验，替换异常时自动回滚（含 `.git` 的源码开发目录受保护，不会被自动覆盖）。

</details>

<details>
<summary>定时任务调度与工作区自动派发机制</summary>

- **5 种定时模式**：支持一次性（`once`）、固定间隔（`interval`）、每日（`daily`）、每周指定星期（`weekly`）与每月指定日期（`monthly`）。
- **单实例租约锁**：后台调度器通过 `scheduler.lock` 保证多开窗口下仅由单一 Leader 触发定时任务，避免重复派发。
- **30 分钟执行租约与安全回写**：任务派发后会携带 `⇲ <标题>` 发起目标工作区的后台 Antigravity 会话并授予 30 分钟执行租约；执行会话通过 `notes_task_report` 回写结果并切换至 `已完成` / `已失败`，严禁擅自修改用户正文或标题。若任务卡在运行中，可在看板或编辑页点击「重置」并二次确认释放租约。

</details>

<details>
<summary>WebDAV 云备份/恢复与 DSH 一键导入</summary>

- **WebDAV 同步**：在 **设置 → WebDAV** 填写地址、账号、密码与远端路径即可测试连接、手动立即备份或开启定时快照并按保留份数自动清理旧快照；WebDAV 密码仅存储在服务端 `settings.json`，不会明文回传前端。
- **安全恢复机制**：在弹窗修改配置后可直接用草稿参数「测试连接」或「恢复…」，不会静默覆盖已保存配置；执行恢复前会在本地自动保留一份恢复前快照以防误操作。
- **DSH 便签导入**：自动探测 `~/.dsh`（或 `DSH_HOME`）下的存量便签与图片附件，支持在 **设置 → 通用** 或引导横幅中幂等一键导入。

</details>

---

## MCP 工具与能力

插件通过单进程 stdio 服务（命名空间 `agy-plugin-notes_notes`）向模型提供以下工具，并额外注册仅供前端沙箱调用的内部网关 `notes_app_rpc`（`visibility: ["app"]`）：

| 工具名称 | 用途说明 |
| :--- | :--- |
| `open_notes_board` | 打开智能便签面板，所有参数可选（`view` / `noteId` / `lane` / `search` / `workspace`），返回 `< 4 KB` 轻量化摘要 |
| `notes_list` | 列出便签摘要（支持按 `workspace` 路径或项目名称过滤，`__none__` 筛选未关联项目） |
| `notes_get` | 按 `note_id` 读取单条便签的完整 Markdown 正文、标记与最近执行摘要 |
| `notes_create` | 创建普通便签或带 `laneStatus` / `dueAt` / `workspace` 的任务便签 |
| `notes_update` | 更新便签的标题、正文、颜色、置顶、归档或截止日期（支持 `dueAt: 0` 清除） |
| `notes_set_pinned` | 快速置顶或取消置顶指定便签 |
| `notes_delete` | 按 `note_id` 删除便签（仅在用户明确要求时调用） |
| `notes_task_dispatch` | 将任务便签派发至绑定工作区的后台 Antigravity 会话并返回可点击会话链接 |
| `notes_task_set_status` | 后台任务会话确认进入 `running` 租约态 |
| `notes_task_report` | 后台任务结束时汇报 `ok` 与执行摘要，结算为 `done` / `failed` 并释放租约 |

---

## 本地开发与构建

> 运行与构建要求：**Node.js `>= 22`**、**`pnpm >= 10`**（项目锁定 `pnpm-lock.yaml`）。

```bash
# 安装依赖
pnpm install --frozen-lockfile

# 全量严格类型检查（tsc --noEmit）
pnpm run typecheck

# 构建服务端 (dist/mcp-server.mjs) 与前端单文件 (dist/app.html) 并校验体积与 CSP
pnpm run build

# 运行单测与集成测试
pnpm test

# 运行全量测试（单测 + stdio E2E 端到端协议与 CSP 验收，需先 build）
pnpm run test:all

# 生成发布包 release/agy-plugin-notes.zip 与 .sha256
pnpm run pack:release
```

若本机已安装 Antigravity CLI，可执行以下命令校验插件清单与目录合法性：

```powershell
& "$env:LOCALAPPDATA\agy\bin\agy.exe" plugin validate .
```

### 更多项目文档

- 架构与模块设计：[docs/agy-architecture.md](docs/agy-architecture.md)
- DSH 能力对照参考：[docs/dsh-reference.md](docs/dsh-reference.md)
- 动效与交互打磨规范：[docs/motion-polish-spec.md](docs/motion-polish-spec.md)
- GitHub 协作与发版流程：[docs/github/open-source-workflow.md](docs/github/open-source-workflow.md)

---

## 致谢与灵感来源

本插件的交互理念、纸卡墙与看板视觉设计以及 DSH 便签数据格式兼容灵感来自 [0x7A7A](https://github.com/0x7A7A6572) 开源的 DeepSeek Harness 插件 [`@zzerx/dsh-plugin-notes`](https://github.com/0x7A7A6572/dsh-forge-studio/tree/main/packages/plugin-notes)（MIT License）。  
本项目基于 Google Antigravity 原生 MCP App、Language Server 与 `ConversationService` 体系独立编写实现。

## License

[MIT](LICENSE)
