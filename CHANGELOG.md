# 更新日志 (Changelog)

## 0.1.0 - 2026-12-03

### 新功能

- **智能便签插件首个公开版本。** 基于 Google Antigravity 原生单进程 MCP App 架构，提供左侧栏全屏（`global`）与右侧辅助面板（`aux_pane`）双入口交互界面，单文件产物 `dist/app.html` 运行于严格 `default-src 'none'` 沙箱。
- **三视图联动与项目过滤。** 支持 **纸卡墙**（6 色角标光晕纸卡、SVG 折角置顶、待办进度徽章与归档抽屉）、**5 列任务看板**（`待规划 / 待办 / 进行中 / 已完成 / 已失败` 拖拽流转、紧凑卡片切换与 `Alt+←/→` 键盘跨列迁移）及 **42 格月历**（截止、定时、执行成功、执行失败四形态标记），支持按关键词、颜色与项目工作区叠加筛选。
- **Tiptap 富文本编辑器与附件剥离。** 支持标题、列表、可勾选待办清单、代码块高亮、表格、链接及图片/文件附件（正文内联 `data:image/*` 自动落盘为 `notes-asset:` 引用），编辑停顿约 1 秒自动保存并支持报错就地重试。
- **后台 Cron 调度与工作区任务派发。** 内置带单实例租约锁（`scheduler.lock`）的调度引擎，支持单次 / 间隔 / 每日 / 每周 / 每月 5 种定时模式；通过 `LanguageServerService` 与 `ConversationService` 在绑定工作区项目中自动发起并追踪任务会话，支持 30 分钟执行租约与重置二次确认。
- **独立数据目录、WebDAV 同步与 DSH 导入。** 数据默认持久化于 `~/.agy-plugin-notes/`（与宿主 `plugin_data` 卸载周期解耦并兼容自动迁移），支持 WebDAV 快照备份、恢复前自动安全快照、`~/.dsh` 幂等一键导入以及内置 GitHub Release `SHA-256` 安全更新检查。
- **暗/亮双主题与全键盘无障碍。** 适配 Antigravity 深/浅双主题对比度与 `400px` 窄侧栏布局，全弹窗接入焦点陷阱与关闭焦距回溯。

### 验证情况

本版已通过 `pnpm run typecheck`、`pnpm run build`、`pnpm run test:all`（25/25 全部通过，含单测、集成测试与 stdio E2E/CSP 验收）、`pnpm run pack:release`、`pnpm run release:notes` 与 `agy plugin validate .` 本地全量校验，并在隔离预览浏览器中完成暗/亮双主题与窄侧栏截图验收。
