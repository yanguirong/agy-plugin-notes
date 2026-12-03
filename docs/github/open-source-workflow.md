# GitHub 开源协作、CI/CD 与版本发布实战指南

> 本文结合 `agy-plugin-notes` 插件仓库的真实配置，梳理从**日常分支开发 → PR 合并 → 分支保护 → 自动化 CI/CD → 版本发布（Tag & Release）→ 开源长期维护**的完整标准流程。

---

## 1. 核心概念速览（生活化对照 + 专业定义）

| 概念 | 通俗理解 | 专业机制说明 | 本仓库对应物 |
| :--- | :--- | :--- | :--- |
| **主干分支 (`main`)** | 门店“正式展柜” | 始终保持可编译、可测试、可发布的稳定代码主线 | `main` |
| **特性分支 (Feature Branch)** | 工作台“草稿本” | 隔离开发新功能或修复 Bug 的分支，避免污染主干 | 如 `fix/gitignore-progress` |
| **Pull Request (PR)** | 投稿箱 / 合并申请 | 将分支代码提交审查、触发 CI 检验并合入目标分支的协作单元 | GitHub PR 页面 |
| **GitHub Actions** | 云端自动打工机器人 | 基于事件触发，在全新临时虚拟机（Runner）中自动执行工作流 | `.github/workflows/*.yml` |
| **CI（持续集成）** | 质检机器人 | 每次 Push / PR 自动安装依赖、类型检查、构建与全量测试 | `.github/workflows/ci.yml` |
| **CD（持续交付）** | 打包发货机器人 | 满足发布条件后，自动打包最终用户产物并发布到分发页 | `.github/workflows/release.yml` |
| **Git Tag** | 时间封条 / 出厂钢印 | 指向某次特定 Commit 的不可变快照指针，通常遵循 SemVer | `v0.1.0` |
| **GitHub Releases** | 门店橱窗 + 成品礼盒 | 挂载在 Tag 上的发布说明（Changelog）与免编译压缩包资产（Assets） | `agy-plugin-notes.zip` + `.sha256` |
| **Rulesets（分支保护）** | 展柜防盗门禁 | 限制直接推送、强推、删除，并强制要求走 PR 与 CI 绿灯才能合入 | `protect-main` 规则集 |
| **Stash（储藏）** | 临时草稿抽屉 | 本地临时保存未提交的工作区改动，**不会**随 `git push` 上传 | `WIP on ...` (`git stash`) |

---

## 2. 本仓库自动化链路与关键文件

* **`.gitignore`**：声明不被 Git 追踪的文件（如 `node_modules/`、`/dist/`、`/release/`、`progress.txt`）。
* **`.github/workflows/ci.yml`（CI 质检）**：
  * **触发条件**：向 `main` / `master` 分支 `push` 或提交 `pull_request`。
  * **权限**：`contents: read`（最小权限原则）。
  * **矩阵环境**：并行在 `ubuntu-latest`、`windows-latest`、`macos-latest` 三端执行：
    `pnpm install --frozen-lockfile` → `typecheck` → `build` → `test:all` → `pack:release`。
* **`.github/workflows/release.yml`（CD 发版）**：
  * **触发条件**：推送符合 `'v*'` 模式的 Git Tag（如 `v0.2.0`）。
  * **权限**：`contents: write`（用于创建 Release 并上传附件）。
  * **核心校验**：核对 Tag 去掉 `v` 后的版本号必须同时等于 `plugin.json` 与 `package.json` 的 `version`，否则直接失败拦截。
  * **发布动作**：运行检查、构建与 `scripts/pack-release.mjs` 打包后，通过 `softprops/action-gh-release@v2` 自动生成 Release Notes 并上传 `release/agy-plugin-notes.zip` 与 `release/agy-plugin-notes.zip.sha256`。
* **`LICENSE`**：本项目采用 **MIT License**，允许他人自由使用、修改与分发，只需保留原版权与许可声明。

---

## 3. 日常开发与 PR 协作完整流程

### 第 1 步：同步主干并创建新分支

```powershell
git switch main
git pull
git switch -c feat/my-feature   # 或 fix/bug-name
```

> 常见分支命名前缀：`feat/`（新功能）、`fix/`（修 Bug）、`docs/`（文档）、`chore/`（构建/配置/杂项）。

### 第 2 步：修改代码并本地验证

完成代码修改后，在本地先跑一遍关键检查，确保不把低级错误带到云端：

```powershell
pnpm run typecheck
pnpm run build
pnpm run test:all
```

### 第 3 步：暂存、提交并推送到 GitHub

```powershell
git status                               # 检查变动文件是否符合预期
git add <改动的文件>                      # 或 git add -A
git commit -m "fix: describe your change"
git push -u origin feat/my-feature       # 首次推送加 -u 绑定远端分支
```

> **Commit 规范建议（Conventional Commits）**：使用 `feat:`、`fix:`、`docs:`、`chore:` 前缀，配合 Release 的 `generate_release_notes: true` 能生成非常清晰的更新日志。

### 第 4 步：在 GitHub 创建 PR、等待 CI 绿灯并合并

1. 打开 GitHub 仓库主页，点击顶部提示条的 **`Compare & pull request`**。
2. 填写清晰的标题与改动说明，点击 **`Create pull request`**。
3. 等待下方 **Checks**（Linux / Windows / macOS 三端 CI）全部变为绿色通过状态。
4. 点击合并按钮。GitHub 提供三种合并策略：
   * **Create a merge commit**：保留分支完整历史，并在主线生成一个合并节点（提交图会看到分支“分叉再合回”的弧线）。
   * **Squash and merge**（开源推荐）：将分支上的多个零碎提交压缩为 1 条干净提交合入 `main`，保持主干历史线性整洁。
   * **Rebase and merge**：将分支提交按顺序变基拼接到 `main` 顶端，无额外合并节点。
5. 合并后在页面点击 **`Delete branch`** 删除远端已合并的临时分支。

### 第 5 步：本地切回主干并清理残留引用

```powershell
git switch main
git pull -p                              # 拉取最新代码，同时 --prune 清理远端已删除的分支缓存
git branch -d feat/my-feature            # 删除本地已合并的临时分支
```

> 提示：如果之前在本地用过 `git stash` 且已不再需要，可执行 `git stash list` 查看，并用 `git stash drop` 清理，保持提交图简洁。

---

## 4. GitHub 分支保护（Rulesets）标准配置

进入 GitHub 仓库 **`Settings → Rules → Rulesets → New branch ruleset`**，推荐按如下标准配置 `protect-main`：

| 配置项 | 推荐值 | 作用与说明 |
| :--- | :--- | :--- |
| **Ruleset Name** | `protect-main` | 规则集名称 |
| **Enforcement status** | `Active` | 正式启用该规则集 |
| **Bypass list** | 留空 | 不允许任何人（含管理员自己）绕过 PR 直推 `main` |
| **Target branches** | `Include default branch` | 自动锁定默认分支（`main`） |
| **Restrict deletions** | 勾选 | 禁止删除 `main` 分支 |
| **Block force pushes** | 勾选 | 禁止 `git push --force` 改写历史 |
| **Require a pull request before merging** | 勾选 | 强制所有修改通过 PR 合入；个人单人维护可将 **Required approvals** 设为 `0`，多人协作设为 `1` 及以上 |
| **Require status checks to pass** | 勾选 | 必须添加具体检查项：`Verify (ubuntu-latest)`、`Verify (windows-latest)`、`Verify (macos-latest)`，并勾选 **`Require branches to be up to date before merging`** |

> **边界提示**：GitHub 免费个人账号的 **Private（私有）** 仓库可以创建和保存 Rulesets，但**不会实际强制拦截**（页面会提示升级 Team 组织）；将仓库设为 **Public（公开）** 后，所有保护规则立即正式生效。

---

## 5. 版本发布流程（SemVer + Tag + Release）

遵循语义化版本 **SemVer (`MAJOR.MINOR.PATCH`)**：
* `PATCH`（如 `0.1.1`）：向下兼容的 Bug 修复。
* `MINOR`（如 `0.2.0`）：向下兼容的新功能。
* `MAJOR`（如 `1.0.0`）：不兼容的破坏性变更。

**标准发版步骤：**

1. **同步更新版本号**：同时修改 `package.json` 和 `plugin.json` 中的 `"version"` 字段（例如从 `"0.1.0"` 改为 `"0.2.0"`），通过 PR 合入 `main`。
2. **拉取最新 `main` 并打附注标签（Annotated Tag）**：
   ```powershell
   git switch main
   git pull
   git tag -a v0.2.0 -m "Release v0.2.0"
   ```
3. **显式推送 Tag 触发 CD 发布流水线**：
   ```powershell
   git push origin v0.2.0
   ```
4. **验收 Release**：到 GitHub 的 **Actions** 和 **Releases** 页面确认 `release.yml` 运行成功，检查生成的新版本页面是否包含 `agy-plugin-notes.zip` 和 `agy-plugin-notes.zip.sha256`，并按 `README.md` 实机解压验证一次。

---

## 6. 开源后续治理与高频避坑指南

### 长期维护要点
* **Issue 分诊**：善用 Labels（`bug`、`enhancement`、`question`、`good first issue`）分类反馈，用 Milestones 规划下一版本。
* **外部贡献（Fork & PR）**：外部开发者只能 Fork 仓库并在自己仓库开发后提交 PR；GitHub 会自动隔离 Fork PR 的权限，使其无法读取仓库 Secrets。
* **防泄露底线**：永远不要把密码、Token、API Key 提交进 Git 历史；若不慎提交，必须立即作废轮换凭据，不能只靠下一次提交删除。
* **Tag 保护（进阶）**：正式开源后，可额外建一条针对 `v*` Tag 的 Ruleset（勾选 `Restrict deletions` 和 `Block force pushes`），防止已发布版本标签被误删或篡改。

### 6 个最常见踩坑点

1. **改了 `.gitignore` 但文件还是被提交/追踪**：`.gitignore` 只对未追踪的新文件有效；对已入库文件需执行 `git rm --cached <文件路径>`（移出 Git 追踪但保留本地文件）。
2. **`git push` 没把标签推上去**：默认 `git push` 只推分支不推 Tag，必须显式执行 `git push origin vX.Y.Z`。
3. **打 Tag 时忘了先同步改版本号**：`release.yml` 会强制校验 Tag、`package.json`、`plugin.json` 三者版本完全一致，不一致会直接报错退出。
4. **开启了 Status Checks 却忘了点 `Add checks`**：只勾选总开关不添加具体检查名，PR 依然可以在 CI 失败时直接合并。
5. **给个人仓库开了 `Required approvals >= 1`**：GitHub 不允许 PR 作者自己批准自己的 PR，单人维护时会导致自己无法合并，应设为 `0`。
6. **在 GitHub 网页删了分支，本地图形界面却还看得到 `origin/xxx`**：这是本地缓存的远端跟踪分支，运行 `git fetch --prune`（或 `git pull -p`）即可清理同步。
