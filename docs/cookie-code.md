# Cookie Code 集成指南

本指南说明如何在 Cookie Code（含内置 harness `cookieHarness`，现 `cookieHarness`）中接入 Cookie Page 的作品面板、反馈回传与工作流技能。仓库内配套文件位于 `integrations/cookie-code/` 与 `skills/route/references/cookie-harness-tools.md`。

## 1. 安装技能与集成插件

在本机安装 `adeck` CLI 与共享技能目录（`~/.agents/skills`），并向 Cookie Page 注册 Cookie Code 集成插件：

```bash
npx artideck install --mode full --harness agents --yes   # 仅作品模式用 --mode artifacts
node /path/to/artideck/integrations/cookie-code/src/cli.mjs install        # 等价于 adeck integration add ./integrations/cookie-code
```

- **Skills 存放位置**：统一放在用户级 `~/.agents/skills/`（或项目级 `<workspace>/.agents/skills/`）。
- **路径边界注意**：内置 harness 的 `read_file` / `write_file` / `edit_file` 带工作区 `realPath` 守卫（`packages/cookie-harness/src/tools/workspace.ts`），会拦截工作区外的 `~/.agents/skills/` 及指向 `~/.artideck/` 的 `.artideck` 软链。工具映射已指示模型通过 `bash` 读取外部 `SKILL.md`，并通过 `adeck` CLI（`adeck get` / `adeck start` / `adeck check`）读写作品。

## 2. MCP Server 与面板 `frameDomains`

启动 `adeck` 后，本地服务在 `27319–27321` 首个空闲端口提供 Streamable HTTP MCP 服务，在 Cookie Code 添加：

```json
{
  "mcpServers": {
    "artideck": {
      "type": "http",
      "url": "http://127.0.0.1:27319/mcp"
    }
  }
}
```

- **工具暴露**：仅提供 `open_artifact`（供模型打开/列出作品）与 `artifact_view`（面板自用），写作品仍走 `adeck` CLI。
- **CSP `frameDomains`**：Cookie Page 面板在 `_meta.ui.csp.frameDomains` 中声明 `http://*.localhost:27319`。Cookie Code 的 `packages/shared/src/mcpApp.ts`（`DOMAIN_PATTERN` 与 `mcpAppContentSecurityPolicy`）已原生解析该字段并注入 `frame-src blob: http://*.localhost:27319`（若落在 27320/27321 端口同理）。
- **Cookie Code 侧待核对项**：
  1. `apps/web/src/components/chat/McpAppFrame.tsx` 外层 iframe 使用 `sandbox="allow-scripts allow-forms"`（不含 `allow-same-origin`），嵌套的 `http://*.localhost:27319` 子 frame 会继承 opaque origin，需实测 Loro/WebSocket 与存储是否受限。
  2. `packages/provider-cookieharness/src/server/capabilities.ts` 当前 `tools.supportsMcpTools` 为 `false`；内置 harness 需接入 Cookie Code 的 MCP 工具桥后，模型才能直接调用 `open_artifact`（Claude / Codex / ACP provider 已支持）。

## 3. 内置 Harness Bootstrap 注入点

内置 harness（`packages/cookie-harness`）无独立 `Skill` 工具，也没有内置技能扫描器。`integrations/cookie-code/harness.mjs` 提供了零依赖的 Shape B 组装与注入实现，可在 Cookie Code 侧直接复用或按同契约移植：

- **推荐注入点（Shape B 用户消息）**：在 `packages/provider-cookieharness/src/server/adapter.ts` 的 `runTurn`（或 `packages/cookie-harness/src/loop.ts` 的 `executeTurnWithServices`）构造 `messages` 时调用 `injectBootstrapMessages(messages, { workspaceRoot, subagentDepth })`：
  1. **单次去重**：检测消息数组中是否已含 `adeck:route bootstrap for cookie-harness`，已存在则原样返回，保持 prompt cache 前缀稳定。
  2. **压缩后重注入**：当 `packages/cookie-harness/src/context.ts` 的 `compactMessagesIfNeeded` 将历史折叠为首条 `isCompactionSummary: true` 消息后，标记消失，下一轮自动在压缩摘要之后重注入。
  3. **跳过子代理**：`subagentDepth > 0`（`packages/cookie-harness/src/subagent.ts`）时跳过注入，防止子代理重跑头脑风暴流程。
  4. **技能索引**：自动扫描 `<workspace>/.agents/skills` 与 `~/.agents/skills` 的 frontmatter，生成带绝对路径的 `## Available skills` 清单，补齐无内置技能系统时的发现路径。
- **备选注入点（系统提示词）**：若在 `packages/cookie-harness/src/context.ts` 的 `assembleSystemPrompt` 装配，可在 `subagentDepth === 0` 时调用 `appendBootstrapSystemSection(baseInstructions, { workspaceRoot })`（仅在确认目标模型不受长 system prompt 影响时使用）。

## 4. 会话环境变量传递与反馈闭环

`integrations/cookie-code/integration.json` 声明了 `envPrefix: "COOKIE_CODE_"` 与以下环境变量，供 `adeck start` / `adeck check` 绑定作品归属会话：

| 变量 | 作用 | Cookie Code 现状与待配合项 |
| --- | --- | --- |
| `COOKIE_CODE_THREAD_ID` | `conversation.id`（必填） | ACP / Codex / Pi / Copilot / Muse 已注入；**内置 harness 需在 `packages/cookie-harness/src/tools/commandRunner.ts`（`createBashTool`）或 `provider-cookieharness` 的 `CommandRunner` 中按回合把 `context.threadId` 注入子进程 `env.COOKIE_CODE_THREAD_ID`**（ClaudeAdapter 若未注入也需对齐）。 |
| `COOKIE_CODE_TURN_ID` | `conversation.turn`（触发 `checked` 事件） | 在各 provider 启动回合时将当前 `runId` / `providerTurn.id` 注入 `COOKIE_CODE_TURN_ID`。 |
| `COOKIE_CODE_HOME` | `context.cookieHome`（自定义数据目录） | 非默认数据目录运行时传入，插件回调会自动附带 `--base-dir`。 |
| `COOKIE_CODE_ACP_MCP_NODE` / `COOKIE_CODE_ACP_MCP_ENTRYPOINT`（或 `COOKIE_CODE_BIN`） | `context` 中的 CLI 路径回退 | Electron 桌面端未将 `cookie-code` 放入全局 `PATH` 时，插件用 `ELECTRON_RUN_AS_NODE=1` 直接调用内置 CLI。 |

用户在浏览器或面板中提交选择/评论后，Cookie Page 调用 `integrations/cookie-code/src/main.mjs feedback`，通过 stdin 执行 `cookie-code thread send <threadId> - --json`（队列模式，不打断运行中回合；若服务重启或不可达则以退出码 `75` 交由 Cookie Page 自动重试）。

## 5. 看板卡片：waiting / settled / checked

插件把 Cookie Code 的线程与 Cookie Page 看板（`cookie-code item` 子命令，写本机 server 的 `/api/cookie/items*`）连起来：

| 事件 | 插件动作 | 说明 |
| --- | --- | --- |
| `waiting` | `cookie-code item create --status needs_you --thread <会话> --ask "Waiting for your input on <标题>" --json`，把返回的 `item.id` 以 `{"itemId": "<id>"}` 打印为 state | 线程停下等人回答时在看板上放一张 `needs_you` 卡；标题取 `title`，没有就取 `artifact` |
| `settled` | `cookie-code item transition <itemId> done --json` | 用 `waiting` 打印的 state 关掉那张卡；卡已 `done`/`canceled`（404/422）视为幂等成功，无 state 时什么都不做 |
| `checked` | `cookie-code item list --thread <会话> --json` 取最近一张卡，再 `item link add <itemId> --kind thread --ref <会话> --note <url>` | 线程的卡指回产生它的线程，看板上能看到来源；线程没有卡时只查询不写入 |

这些命令依赖 0.1.21 起内置的 `cookie-code item` 子命令；`--base-dir` 仍由 `COOKIE_CODE_HOME` 推出。`checked` 事件只有 10 秒预算，两次 CLI 调用都在其内。

插件依赖 `context.cookieHome` 或环境变量 `COOKIE_CODE_HOME` 定位 Cookie Code 数据目录：两者都缺失时 CLI 回退到默认 home，卡片会静默落进默认数据目录，而不是当前会话所在的数据目录。
