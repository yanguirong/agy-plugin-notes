# AGENTS.md — 工程红线、Git 协作、代码审查与版本发布规约

本文件定义 AI Agent 在本仓库执行编码、自审、分支管理、Pull Request 合并及版本发布（Release）时的强制准则。项目架构与技术栈规范见 `GEMINI.md`，GitHub 协作背景说明见 `docs/github/open-source-workflow.md`。

## 1. 最高优先级红线（外部 PR 与凭据隐私）

### 1.1 暂不接受外部 PR

- 本仓库**暂不接受任何外部 Pull Request**（代码、文档、配置、模板均不收）。
- **严禁合并任何外部 PR**：不得通过 `gh pr merge`、GitHub API、网页合并、`rebase` 或 `cherry-pick` 将外部提交带入 `main`。
- 收到外部 PR 时：关闭并回复“暂不接受外部 PR，请改用 Issue 提供建议”，人工与自动化均按同一政策处理，绝不“先合并再说”。
- 不要因为某个 Issue 存在或讨论出了方案，就擅自把实现包装成 PR 合入；禁止替用户创建 PR，除非用户在当次对话中明确要求。

### 1.2 凭据与隐私

- 不记录、不回显、不持久化完整 API Key、Token、Cookie、CSRF 令牌、WebDAV 密码或登录态。
- 日志、终端输出、诊断信息、PR 正文与截图外发前必须人工检查个人路径与真实便签隐私数据；自动打码不能当成保证。

## 2. 分支、Git 安全与日常改动准则（GitHub Flow）

- **严禁直推与强推主干**：禁止在 `main` 分支直接执行 `git commit`，禁止对 `main` 执行 `git push --force` 或重写共享历史（除非用户在当前对话明确要求）。任何入库改动均须走工作分支 + 内部 PR 合入。
- **分支复用与按需新建（禁止跨会话擅自重开分支）**：
  - 动手前先用 `git branch --show-current` 检查当前所在分支。
  - **若已在非 `main` 的工作分支上**：默认**直接沿用当前分支**继续修改，严禁未经用户要求擅自切回 `main` 另建分支。
  - **仅当处于 `main` 分支且需开启新一轮改动/提交时**，先同步最新远端基线再新建隔离分支：
    ```powershell
    git switch main
    git pull --ff-only -p
    git switch -c <type>/<short-slug>
    ```
    分支前缀使用：`feat/`（新功能）、`fix/`（缺陷修复）、`docs/`（文档）、`chore/`（构建/配置/发版准备）、`wip/`（范围未定的临时打磨分支）。
- **未提交改动保护与基线同步**：
  - 开工或提 PR 前如需拉平 `origin/main` 基线，用户或其他任务的未提交改动**严禁丢弃、`reset`、`stash` 或覆盖**；拉不平或存在冲突时必须停下来询问用户。
- **分支重命名**：若多轮迭代后分支名不再贴切，在提 PR 前通过 `git branch -m <type>/<new-slug>` 直接重命名；若旧分支已推送远端且尚未创建 PR，再配合 `git push origin --delete <old>` 与 `git push -u origin <new>` 同步。
- **按需 Commit 与精确路径暂存（禁止自动抢跑）**：
  - 日常跨多轮对话修 Bug 或打磨需求时，默认**仅修改文件并执行本地验证，未经要求不 commit、不 push、不提 PR、不打 tag、不发布**。
  - 仅在用户明确要求“提交 / 存档（commit）”或“提 PR”时才执行 `git commit`；允许在同一工作分支多次 `commit` 阶段性修改，待整轮打磨完成后统一提一次 PR。
  - **只暂存明确路径，禁用 `git add .` / `git add -A`**，防止将临时脚本、测试截图或无关杂物误带入库。
- **已追踪文件的忽略处理**：修改 `.gitignore` 忽略此前已入库的文件（如本地 `progress.txt`）时，必须同步执行 `git rm --cached <file>` 仅移除 Git 追踪并保留本地磁盘文件，严禁不带 `--cached` 误删用户本地文件。
- **提交前本地门禁与 Commit 规范**：
  - 在 `git commit` 前按改动面跑通本地验证（涉及源码/构建/脚本改动时依次执行 `pnpm run typecheck` → `pnpm run build` → `pnpm run test:all`），确保不在最后一次编辑后跳过重验。
  - 遵循 Conventional Commits（如 `feat: ...`、`fix: ...`、`docs: ...`、`chore: ...`），使用英文半角冒号加空格（`: `）。

## 3. Pull Request 与 `gh` CLI 自动化闭环

仅在用户明确下达“提 PR / 推送交审”指令时启动以下远程流程（本机已登录 `gh`，优先使用命令行闭环）：

1. **推送并创建内部 PR**（具体四段式正文规范走 `.agents/skills/pr` 与 `.github/PULL_REQUEST_TEMPLATE.md`）：
   ```powershell
   git push -u origin <branch>
   gh pr create --title "<type>: <summary>" --body-file <tmp-body.md>
   ```
   若 PR 打开后需继续追补修改，直接在同一分支继续 `git commit` + `git push`（必要时 `gh pr edit --body-file` 同步验证记录），无需关闭重开 PR。
2. **等待多端 CI 门禁全绿**：
   ```powershell
   gh pr checks --watch
   ```
   必须确认 `Verify (ubuntu-latest)`、`Verify (windows-latest)`、`Verify (macos-latest)` 三项检查全部通过，严禁绕过失败的 CI 强行合并。
3. **压缩合并与安全清理**（须获用户明确授权合并后执行）：
   ```powershell
   gh pr merge --squash --delete-branch
   ```
   默认采用 `--squash` 保持 `main` 线性历史整洁。清理本地分支或工作树前，必须确认提交已合入目标且无未保存成果；不强制删除含未合入改动的分支，不删除其他任务的分支；主工作树如有无关改动须保留并向用户说明。废弃不合并的实验分支及时通过 `git push origin --delete <branch>` 清理。

## 4. 代码审查与编码克制原则

### 4.1 代码审查五原则

审查 PR 或自审改动时，以**不引入新 Bug、最小必要改动、保持代码简洁**为核心：

1. **防止回归**：优先检查新增 Bug、异步竞态、资源/定时器泄漏、性能退化与兼容性问题，特别关注共享契约与状态核心层（`src/shared/`、`mcp-tools.ts`、`mcp-bridge.ts`、`note-store.ts`、`scheduler.ts`）对双端及宿主连接的影响。
2. **避免过度设计**：识别重复实现、无必要的抽象、冗余封装和过度防御性编程；只在存在更简单等效方案时报告，不误判必要的安全校验和错误处理。
3. **严格控制范围**：改动应围绕当前目标与关联 Issue，不夹带无关重构、格式化、依赖升级或其他功能修改（必要的测试与文档同步除外）。
4. **保证实质价值**：关注无效代码、重复逻辑、无意义拆分和缺乏有效断言的测试；不以代码行数或提交次数判断贡献。
5. **审查必须有据**：只报告本次改动引入的实质问题，说明具体位置、触发条件和实际影响，优先给出最小修复建议。

### 4.2 过度防御也是缺陷（写代码时就按这个判）

防御不是越多越好。判断标准只有一条：**这个分支挡住的事情，真的会发生吗？**

- 只对能说出明确触发条件的失败加防御；说不出触发条件的分支删掉。
- 能靠 TypeScript 类型、单点入口或既有调用顺序保证的，不加运行时校验、不加兜底重试、不加多层状态机。
- 错误处理只有两种出口：可恢复的给出可执行结果，不可恢复的明确失败。不许静默吞错、不许无限重试、不许为了“更安全”把正常功能锁死。
- 安全边界（宿主能力门控、文件原子写与租约锁、外部输入校验）该严就严，但必须留恢复路径：拒绝或失败之后用户要走得回来，不能让界面或任务状态永久卡死。
- 新增的状态标记、门禁、锁或握手（如 `scheduler.lock`、看板 `running` 执行租约），必须写清**「谁置位、谁清除、清不掉会怎样」**；写不清就别加。

### 4.3 UI 空间稳定性与样式约束

- **视觉主体零抖动**：弹窗、抽屉、面板等视觉主容器的尺寸须由外部约束稳定决定，不得因内部动态文案长短或状态切换发生伸缩抖动；保存态、复制提示、行内报错等瞬态反馈不得挤压相邻控件、引发工具栏临时换行或改变容器尺寸。
- **防内容裁切与样式隔离**：定高或裁剪容器内的头/底栏与操作区须在极端内容（纯图、空正文、长标题）下始终保持可视；组件局部状态类与全局布局类须做好命名隔离，避免样式级联误覆盖。

## 5. 版本发布与自定义发版说明（SemVer + Tag + Release）

仅在用户明确授权发布新版本时执行以下流程：

1. **语义化版本（SemVer）单一真源同步**：
   - 按变更性质递增 `MAJOR.MINOR.PATCH`，在发版准备 PR 中**同时更新** `package.json`、`plugin.json` 的 `"version"` 字段以及 `CHANGELOG.md` 对应版本章节。
   - 本地执行 `pnpm run pack:release` 与 `pnpm run release:notes` 校验打包及 `release/RELEASE_NOTES.md` 输出无误后，先走第 3 节 PR 流程合入 `main`。
2. **`CHANGELOG.md` 编写规范（面向终端用户）**：
   - 标题格式为 `## X.Y.Z - YYYY-MM-DD`，按 `### 新功能` / `### 改进` / `### 修复` 分类（不附加 `### 验证情况`，工程验证记录统一留在 PR 正文的 `Verification` 表中）。
   - 每条采用 **「`- **一句话核心结论。** 必要时补一句使用方式或影响范围`」** 结构，说人话、3 秒可扫读；**不写内部实现细节**（函数/字段名、缓存/轮询机制、测试条数等），仅在变更影响外部可见契约、用户配置或破坏性升级迁移时说明。
   - **严禁在 `CHANGELOG.md` 中使用仓库相对路径 Markdown 链接**（在 GitHub Releases 页面会解析为 404），文件路径统一用反引号包裹（如 `` `docs/...` ``）或使用完整 HTTPS URL。
3. **打标与触发 CD 发布**（须获用户明确授权后执行）：
   - 确认本地已切回最新 `main`（`git switch main && git pull --ff-only -p`）且版本号修改已合入后，创建**附注标签（Annotated Tag）**并显式推送：
     ```powershell
     git tag -a vX.Y.Z -m "Release vX.Y.Z"
     git push origin vX.Y.Z
     gh run watch
     ```
   - **Tag 不可变铁律**：严禁删除、移动或 `--force` 覆盖任何已推送并触发过 Release 的公开 Tag；若发版后发现遗漏或缺陷，必须递增修订号发布新版本（如 `vX.Y.(Z+1)`）。

## 6. 新建正式开源仓库初始化检查项

将插件迁移至公开仓库（`Public`）时，核对以下基线：
- **敏感信息零残留**：确认 `.gitignore` 已排除 `node_modules/`、`/dist/`、`/release/`、`.data/`、`progress.txt`，且 Git 历史与代码中无任何密码、Token 或个人隐私数据。
- **自动清理已合并分支**：执行 `gh repo edit --delete-branch-on-merge` 开启合并 PR 后自动删除源分支，避免残留历史死分支。
- **分支保护（Rulesets `protect-main`）**：`Enforcement status = Active`，`Bypass list` 留空，目标 `Include default branch`，勾选 `Restrict deletions`、`Block force pushes`、`Require a pull request before merging`（单人维护 `Required approvals = 0`）以及 `Require status checks to pass`（显式添加上述 3 个 `Verify (...)` 检查并勾选 `Require branches to be up to date before merging`）。

## 7. 仓库研发专用技能（`.agents/skills/`）

以下技能仅用于本仓库日常研发与维护（不打包进入用户侧 Release ZIP），按需激活以节省常驻上下文：
- **内部 PR 创建与正文撰写**：走 `.agents/skills/pr`（配合 `.github/PULL_REQUEST_TEMPLATE.md` 输出四段式中文说明与实测表）。
- **代码自审与去冗余（Deslop）**：走 `.agents/skills/review`（独立读码对账契约、排查异步竞态/租约泄漏、过度防御与假绿测试）。
- **安全与隐私脱敏体检**：走 `.agents/skills/vuln-check`（发版或迁往公开仓库前核查依赖漏洞、严格 CSP、路径包含边界与凭据/隐私零残留）。
