# Web 搜索与网页访问

M6 直接加载 [pi-web-access](https://github.com/nicobailon/pi-web-access)，固定 npm 版本 `0.44.0`。搜索、HTTP 访问、正文提取、结果分页和磁盘缓存复用插件，不复制其实现。

后续已确认增加用户自行选择 Web 搜索提供商的能力，尚未排期；范围见 [开发计划](./DEVELOPMENT_PLAN.md#7-后续版本候选范围)。当前实现仍固定使用 Exa。

## 1. 功能范围

| 工具 | 功能 | 当前允许的输入 |
| --- | --- | --- |
| `web_search` | 通过 Exa 公共 MCP 搜索，返回标题、链接与摘要 | `query` / `queries`、`numResults`、`recencyFilter`、`domainFilter` |
| `fetch_content` | 读取公开 HTTP/HTTPS 地址，提取可读正文；长内容返回 `responseId` | `url` / `urls` |
| `get_search_content` | 用原生结果 ID 获取缓存的完整内容或后续片段 | 保留插件原生参数，包括 `responseId`、`urlIndex`、`offset`、`limit` |

三个工具均为低风险读取，无需审批。搜索只提交本次查询；抓取只访问明确给出的 URL，不自动发送项目、资料或聊天历史。结果可以成为当前对话的上下文，但不会自动导入资料或 RAG。

当前搜索固定为无需 Key 的 Exa MCP，正文读取固定为 HTTP。本阶段不提供切换服务、登录、认证请求、代理、远端写入、GitHub 克隆、图片/PDF/视频解析、浏览器自动化或插件命令。模型看到的参数 Schema 和说明与这一范围一致，不能通过参数启用额外能力。

## 2. 接入与职责

| 代码 | 职责 |
| --- | --- |
| `agent-tools/web-access.ts::initializeWebAccess` | 由 Agent 装配入口调用，生成插件策略，再动态导入原生 `ExtensionFactory` |
| `agent-tools/web-access.ts::createWebAccessExtension` | 筛选三个工具，收窄参数，复用 `guardTool` 接入项目取消、授权和错误边界；保留原生事件 hooks |
| `agent/project-agent.ts::openProjectAgent` | 统一加载插件、创建项目工具、包装 Web 工具，并将受控工厂与工具名注入 `PiSessions` |
| `apps/desktop/src/main/index.ts`、`desktop-chat-runtime.ts` | 提供软件目录、配置与凭据回调，调用 Agent 装配入口后创建项目 `ChatService`；不直接初始化 Web 插件 |
| `agent/session-resources.ts` | 通过原生 `extensionFactories` 显式加载，拒绝加载错误；继续关闭环境中的自动发现 |
| `agent/configured-agent-session.ts` | 创建、绑定原生 `AgentSession`，只激活项目工具与这三个 Web 工具 |
| `agent/pi-sessions.ts` | 复用 Session 内的插件实例；调用原生关闭事件后再 `dispose`，关闭项目等待清理完成 |
| `pi-web-access/dist/index.js` | 注册工具，执行搜索/提取/分页，保存原生 custom 条目，恢复和释放缓存引用 |

不增加 Web Service、另一套 Session、插件管理器或结果数据库。独立网络功能不经过 `MaterialService`；项目生命周期和取消仍经过 `ProjectRuntime`。

## 3. 隔离、持久化与失败

- 文件与资料工具继续使用统一项目路径检查。Web 参数拒绝文件协议、URL 登录凭据及视频入口；插件 HTTP 层验证私网地址与重定向目标。
- 上游缓存位于软件级插件目录。`get_search_content` 额外要求 `responseId` 出现在当前 Session 分支的原生 `web-search-results` custom 条目中，不能凭另一个 Session 的 ID 读取结果。没有额外的所有权注册表。
- JSONL 保存插件原生引用；正文属于可清理缓存。重开由插件恢复，缓存不存在或过期时需要重新抓取，不能把缓存当作资料事实源。
- 每个原生 Session 绑定自己的插件事件。取消使用 `guardTool` 合并后的信号；关闭项目或闲置回收先发 `session_shutdown`，再释放原生对象。指令 reload 使用 SDK 自带的关闭/重载/启动事件。
- 网络失败、私网拒绝、超时、超大响应作为工具失败返回；不删除对话或原件，之后可以重试。使用原生 HTTP 超时和当前 5 MiB 响应上限，不另建重试或请求引擎。M7 将失败结果转换为安全的应用错误，保留超时/响应过大提示，丢弃上游路径、诊断 details 和未开放的配置建议。

## 4. 软件配置

默认值：

```yaml
web:
  enabled: true
  fetchTimeoutMs: 30000
  maxInlineChars: 12000
```

`enabled` 决定是否加载工具；另外两项控制原生网页超时和首段正文长度。修改软件 YAML 后重启生效，本阶段没有新增设置页控件。

`<CleoDoc 软件目录>/pi/web-search.json` 是从这些字段生成的插件策略，不是另一份用户配置或事实源。打开项目时由 `openProjectAgent` 调用初始化；同一进程复用已导入的模块。初始化在插件首次 import 前设置进程内 `PI_CODING_AGENT_DIR`，插件缓存也位于这个目录；不加载用户已有 pi 配置。当前固定无 Key 模式会清除本进程继承的 `EXA_API_KEY`，避免意外使用已有付费账号，不修改操作系统环境或原有 pi 文件。

## 5. 验证与人工检查

- `npm test -- packages/agent-tools/src/web-access.test.ts`：真实原生 SDK、插件、SQLite 和 Desktop 服务，HTTP 与模型为固定样例。覆盖三工具、来源、分页、同 Session 重开、跨 Session 隔离、取消、超时、响应上限、私网/重定向拒绝、关闭开关、扩展加载失败与资源清理。
- `npm run validate:web:live`：真实 Exa 公共 MCP 搜索及 RFC Editor 文档读取，模型仍为 fake；结果在 `.npm-cache/web-live/`。只访问独立验证样例，不使用用户项目或模型密钥。
- `npm run validate:desktop:interaction`：真实隐藏 Electron 窗口，从输入框发送三个工具请求，检查零审批、正文与后续片段，同时检查正文刷新、改名、并行任务和独立停止；推理和 HTTP 为固定样例。报告和截图位于 `.npm-cache/desktop-interaction/`。

用户检查时可在 Desktop 请求搜索资料，再读取指定结果并继续读取后文。检查来源可追溯、没有公开读取审批、项目重开后对话保留，以及关闭 `web.enabled` 后工具不可用。真实模型自主选工具与最终安装包属于后续人工验收，不由固定推理样例替代。

本次验证：13 项 Web 专项、51 个文件共 265 项全量测试通过；真实 Exa/RFC 服务验证通过，真实 Electron 的 13 项检查通过。format、lint、typecheck、Core 与 Desktop 构建通过。推理与安装版的人工检查仍独立保留。

M7 增加了 Web 错误信息泄露回归与真实运行包验证，最新检查记录见 [发行验收](./PI_RELEASE_VALIDATION.md)。
