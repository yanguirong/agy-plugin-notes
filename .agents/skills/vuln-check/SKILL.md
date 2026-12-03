---
name: vuln-check
description: >-
  Audit resolved dependencies, MCP server/UI security boundaries, strict CSP,
  filesystem path containment, credential sanitization, and committed files for
  security vulnerabilities or leaked secrets. Use before open-sourcing, before
  cutting a release, or whenever the user asks for a security/privacy check.
---

# 插件安全与隐私脱敏体检（Vuln-Check）

以证据为准绳排查本仓库的依赖风险、安全边界与敏感信息残留。默认**只读报告**；仅在用户明确要求修复时做最小定向改动并验证。

> **防二次泄露铁律**：发现疑似密钥、密码、Token 或个人隐私数据时，**只允许报告「文件路径 + 行号 + 敏感类型」，严禁在终端或回复中打印原始值或包含该值的代码片段**。

## 执行步骤

1. **依赖与锁文件漏洞核查**
   - 检查 [package.json](../../../package.json) 与 `pnpm-lock.yaml`（条件允许时执行只读 `pnpm audit --json`，切勿自动运行 `pnpm audit --fix`）。
   - 记录命中通告的包名、当前解析版本、受影响范围与修复版本；**严格区分“通告版本命中”与“在本插件运行时存在真实可利用路径”**（例如仅构建期开发依赖 vs 打包进入 `dist/` 的运行时代码）。

2. **追踪四大插件安全边界（从不可信输入到敏感操作）**
   - **隔离沙箱与严格 CSP（`src/ui/`、`scripts/build.mjs`、`dist/app.html`）**：
     - 核查 HTML/CSS/JS 是否零外部 `http(s)://` 资源引用；
     - 核查便签正文 Markdown / Tiptap 渲染、媒体 `data:` URL 及外部链接打开（`openLink` 仅限 `http`/`https`）是否存在脚本注入或协议越界风险。
   - **文件系统与路径包含校验（`src/server/asset-store.ts`、`data-dir.ts`、`dsh-importer.ts`）**：
     - 追踪外部传入的 `note_id`、附件引用名、WebDAV 备份恢复解压项与 DSH 导入路径，确认具备严格的目录包含边界校验（注意单纯 `path.normalize` 不足以防御路径穿越或符号链接逃逸）。
   - **凭据脱敏与宿主通信（`src/server/webdav-sync.ts`、`ls-client.ts`、`mcp-tools.ts`）**：
     - 确认 WebDAV 密码仅落地于服务端 `settings.json`，返回给前端或模型工具前必经 `sanitizePublicSettings` 转为布尔值 `hasPassword`；
     - 确认 Language Server `csrf_token`、请求头及异常堆栈不会回显至前端界面或公开日志。
   - **子进程调用边界（`src/server/`）**：
     - 核查系统进程探测等调用是否采用参数数组形式（如 `execFile`），杜绝将外部可控字符串拼接进 shell。

3. **仓库文件与 Git 历史敏感残留扫描**
   - 扫描 `git ls-files` 已追踪文件（含测试夹具、文档示例、配置文件）及近期提交记录，排查是否混入 API Key、Token、Cookie、WebDAV 真实地址/密码、本机个人隐私路径或真实便签内容。

4. **分级输出报告与覆盖声明**
   - 按严重度拆分 **已证实漏洞/泄露**（附 `文件:行号`、触发路径、影响与最小修复建议）与 **待核实线索**。
   - 如实说明检查范围、数据来源与缺口（例如网络受限未能查询在线漏洞库时须明确声明“依赖在线通告检查未完成”，绝不把“未发现问题”表述为“证明绝对无漏洞”）。
