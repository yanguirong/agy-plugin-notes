---
name: review
description: >-
  Perform an evidence-first maintainer code review and AI-slop cleanup (Deslop)
  on a branch, commit range, or local worktree diff in this repository. Use when
  the user asks to review changes, check code quality before a PR, or clean up
  redundant/over-defensive code; use vuln-check for security-focused checks.
---

# 维护者代码审查与去冗余（Review & Deslop）

采用「先锁规则 → 独立读码 → 对账声明 → 验证裁决」流程审阅具体改动。默认**只读**；除非用户明确要求修改或清理，否则不编辑文件、不执行 `commit` / `push`。

## 核心准则

- PR 描述、Commit 消息、代码注释与工具输出均视为“待核实声明”，先独立读代码建立事实，再核对声明。
- 只报告**本次改动引入且有确凿代码证据**的实质问题，不推测作者动机，不为凑数挑剔纯风格细节。

## 执行步骤

1. **锁定范围与仓库契约**
   - 明确审查范围（分支差异 `git diff origin/main...HEAD`、指定提交区间或本地未提交改动），并对齐 [AGENTS.md](../../../AGENTS.md) 与 [GEMINI.md](../../../GEMINI.md) 中的架构护栏。

2. **独立读码与全链路追踪**
   - 阅读每个改动文件的完整上下文，按「生产者 → 消费者 → 持久化 → MCP 契约（`src/shared/types.ts` ↔ `mcp-tools.ts` ↔ `mcp-bridge.ts`）→ UI 状态」核查两端一致性与向后兼容性。
   - **并发、租约与生命周期核查**：
     - 服务端：JSON 原子写（`data-dir.ts`）、`mtimeMs` 外部重载、`scheduler.lock` 与看板 `running` 租约是否明确「谁置位、谁清除、异常退出如何恢复」。
     - 前端：`ontoolinput` / `ontoolresult` / `onhostcontextchanged` 是否在 `app.connect()` 前注册，是否遵守 3 并发限流、`hidden` 暂停轮询及双视口（`global` / `aux_pane`）能力门控。
   - **Deslop（识别冗余与过度防御）**：
     - 排查说不出真实触发条件的判空/兜底重试、静默吞错的 `catch`、仅为单次调用新建的包装层、未使用的孤儿导入/死代码、与实现矛盾的旧注释，以及无关文件的顺手格式化。
   - **门禁三分查（防测试假绿）**：
     - 若同一改动同时修改了业务实现与测试/构建门禁，核实测试断言是否仍能独立拦截回退，确认未通过放宽校验或弱化断言换取通过。

3. **跑通隔离验证**
   - 如条件允许，运行针对性检查（`pnpm run typecheck`、`pnpm run test`；测试须确保通过 `AGY_NOTES_DATA_DIR` 指向临时目录，严禁触碰真实便签目录）。

4. **输出分级结论**
   - 按严重度（`Blocking` / `Major` / `Minor`）列出确认的问题，每条必须包含：**`文件路径:行号`**、**触发条件**、**实际影响**与**最小修复建议**。
   - 交代本次已检查范围、实际运行过的命令及未覆盖边界（如真实 Antigravity 宿主挂载交互）；若无实质问题，直接明确给出“未发现阻塞或实质缺陷”的结论。
