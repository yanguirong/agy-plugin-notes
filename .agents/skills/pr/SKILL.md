---
name: pr
description: >-
  Open or update an internal pull request in this repository, including drafting
  or refreshing its four-part Chinese description from the full diff and actual
  verification results. Use whenever the user asks to open/submit/update a PR or
  invokes /pr. External pull requests are not accepted (see AGENTS.md).
---

# 内部 Pull Request 创建与更新流程

将当前工作分支上的改动整理为结构清晰、仅凭正文即可看懂来龙去脉与验证边界的内部 PR（外部 PR 一律不收，见 [AGENTS.md](../../../AGENTS.md)）。

## 执行步骤

1. **核对分支与主题边界**
   - 执行 `git branch --show-current` 检查当前分支：若仍在 `main`，先同步 `origin/main` 并新建语义化工作分支；若已在工作分支，确认改动聚焦单一主题（如多轮迭代后分支名不再贴切，先用 `git branch -m <type>/<new-slug>` 改名）。
   - 未经用户明确指令，不得仅因某个 Issue 存在就自动创建 PR。

2. **按改动面跑通验证并精确暂存提交**
   - 涉及源码、脚本或配置变更时，依次执行 `pnpm run typecheck` → `pnpm run build` → `pnpm run test:all`（发版准备额外执行 `pnpm run pack:release` 与 `pnpm run release:notes`）。
   - 检查 `git status` 与 `git diff`，**只暂存明确文件路径（`git add <file>...`），严禁使用 `git add .` / `git add -A`**，确认未混入凭据、真实便签隐私、`dist/`、`release/` 或临时脚本。
   - 按 Conventional Commits 提交（如已提交则跳过），并推送分支：`git push -u origin <branch>`。

3. **通读完整差异并撰写四段式中文正文**
   - 运行 `git diff origin/main...HEAD` 通读全部改动与关联上下文，对照 [.github/PULL_REQUEST_TEMPLATE.md](../../../.github/PULL_REQUEST_TEMPLATE.md) 编写正文（自然清晰的中文，像工程师面对面交代重点，去除 HTML 注释）：
     - **Why the change**：一句话讲清解决什么问题及改后行为（关联 Issue 如有）。
     - **Special things to note**：1–3 条审阅提醒（契约兼容、迁移影响、残余风险或刻意未做范围；无则写“无”）。
     - **Change outline**：用最短调用链、状态流或短段落说明核心结构变化，**不写逐文件修改流水账**。
     - **Verification**：如实填写三列表格（检查项 / 实际结果 / 环境与未覆盖范围），严格区分本地自动化测试与 Antigravity 宿主真机验证，未运行项如实写“未运行”及原因。

4. **发布或更新 PR 并核验渲染**
   - 将正文写入系统临时目录文件（切勿在仓库根目录留存临时 Markdown），调用 `gh pr create --title "<type>: <summary>" --body-file <tmpfile>`（若当前分支已有打开的 PR，改用 `gh pr edit --body-file <tmpfile>`），随后删除临时文件。
   - 执行 `gh pr view` 检查标题与正文渲染无误。

5. **盯紧三端 CI 并在合并前停下等确认**
   - 执行 `gh pr checks --watch` 等待 `Verify (ubuntu-latest)`、`Verify (windows-latest)`、`Verify (macos-latest)` 全部变绿。
   - 向用户报告 PR 链接与 CI 结果；**未经用户明确授权合并，严禁擅自执行 `gh pr merge`**。
