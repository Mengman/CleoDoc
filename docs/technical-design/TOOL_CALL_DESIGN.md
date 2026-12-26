# CleoDoc 工具接入与授权

工具注册与 Desktop 交互流程见 [对话运行设计](./CHAT_RUNTIME_DESIGN.md)。

## 1. 工具清单

定义与接入集中在 packages/agent-tools，统一返回 pi 原生 ToolDefinition；没有新的 Catalog、Tool Runtime 或自研调用循环。

| 工具                  | 实现来源 / 项目用例                                                                 | 授权   | 开放范围                                                                    |
| --------------------- | ----------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------- |
| list_documents        | CleoDoc 原生定义 → DocumentService.listReadableDocuments                            | 不需要 | 正文 Markdown/TXT 的相对路径、版本与摘要信息                                |
| read                  | pi createReadToolDefinition + ReadOperations → DocumentService.readReadableDocument | 不需要 | 一个明确选择的 UTF-8 正文文件，保留原生 offset/limit 与截断，附 contentHash |
| write                 | pi createWriteToolDefinition + WriteOperations → DocumentService.save               | 需要   | 创建或整体更新一个 Markdown 正文                                            |
| edit                  | pi createEditToolDefinition + EditOperations → DocumentService.read/save            | 需要   | 一个 Markdown 正文的原生多段替换与 Diff                                     |
| list_materials        | CleoDoc 原生定义 → MaterialService.listMaterials                                    | 不需要 | 当前项目资料标题、语言、索引状态与分页                                      |
| search_materials      | CleoDoc 原生定义 → MaterialService.searchMaterials                                  | 不需要 | 当前项目 Local RAG，可按资料标题限定来源                                    |
| read_material_context | CleoDoc 原生定义 → MaterialService.readMaterialContext                              | 不需要 | 已检索片段及每侧最多三个相邻片段                                            |
| web_search | pi-web-access 原生扩展 → Exa 公共 MCP | 不需要 | 本次查询的公开搜索结果与来源 |
| fetch_content | pi-web-access 原生扩展 → HTTP/正文提取 | 不需要 | 明确指定的公开 HTTP/HTTPS 网页 |
| get_search_content | pi-web-access 原生扩展 → 缓存分页 | 不需要 | 当前 Session 分支拥有的原生结果引用 |

read/write/edit 保留 pi 原生名称、原有业务字段和 prepareArguments 参数兼容能力。兼容函数处理参数副本，避免原地修改已保存的 Session 消息。write/edit 另加业务版本前置条件 expectedContentHash；它是保存安全字段，不是授权字段。修改时传 read 返回的 Hash；write 创建新文件时传 null。pi 完成参数兼容处理后仍须通过 Schema 校验，guardTool 执行前还会重新校验最终参数。

正文路径以 manuscript 为业务目录：既可给 chapter.md，也可给 manuscript/chapter.md，批准显示统一后的项目相对路径。TXT 只读；资料由 MaterialService 的查询用例访问。内部 .cleo 状态和资料事实文件不作为普通正文修改对象。

默认不启用 bash、powershell、ls/find/grep、任意 MCP 或第三方工具自动发现。正文发现由 list_documents 提供；显式接入 pi-web-access，仅开放 web_search、fetch_content、get_search_content，均为低风险读取，使用现有 guardTool 执行边界。具体范围与隔离见下文第 6 节。

## 2. 代码与职责

| 位置                                                                               | 职责                                                                |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| [agent-tools/src/index.ts](../../packages/agent-tools/src/index.ts)                   | 集中创建当前项目的原生工具列表                                      |
| [file-tools.ts](../../packages/agent-tools/src/file-tools.ts)                         | pi 文件工具 Operations 适配、文件授权对象、原生结果与已保存版本     |
| [material-tools.ts](../../packages/agent-tools/src/material-tools.ts)                 | 资料工具参数与入口；复用 MaterialService，不复制查询业务            |
| [guard-tool.ts](../../packages/agent-tools/src/guard-tool.ts)                         | 最终参数校验与快照、授权接入、项目任务/取消、稳定错误投影           |
| [tool-authorization.ts](../../packages/agent-tools/src/tool-authorization.ts)         | 单次 ToolAuthorizationExtension、模板消息、应用内批准缓存与等待取消 |
| [contracts/tool-authorization.ts](../../packages/contracts/src/tool-authorization.ts) | 界面无关的授权请求、决定与回调类型                                  |
| [DocumentService](../../packages/project/src/document-service.ts)                     | 正文目录边界、版本检查、应用内按文件写入排队与业务保存结果                |
| [filesystem](../../packages/filesystem/src/index.ts)                                  | 共享符号链接/越界检查、安全原子保存及提交前校验回调                 |

ProjectRuntime 只拥有项目与任务生命周期。工具通过 runtime.startTask 使用 DocumentService/MaterialService，不在 Runtime 中添加文件或 RAG 业务副本。SDK 使用原生 ToolDefinition.execute 调度；嵌套调用继续走 ctx.executeTool。

```mermaid
classDiagram
    class CleoDocTool {
        requiresAuthorization
        createAuthorization(args)
    }
    class ToolDefinition {
        <<pi>>
        name
        parameters
        execute()
    }
    class ToolAuthorizationExtension {
        <<interface>>
        args
        authorizationMessageTemplate
        getAuthKey() string
    }
    class FileAuthorization {
        constructor(args)
        getAuthKey() string
    }
    class ApplicationApprovals {
        -Set~string~ allowed
        authorize(call, extension, signal)
    }
    CleoDocTool ..> ToolDefinition : guardTool 返回受控定义
    CleoDocTool ..> ToolAuthorizationExtension : 按调用参数创建
    FileAuthorization ..|> ToolAuthorizationExtension
    ApplicationApprovals ..> ToolAuthorizationExtension : 渲染消息及核验授权键
```

## 3. 一次调用如何执行

1. pi 完成原生调度和 tool_call hooks，进入已包装的 execute。
2. CleoDoc 用工具参数 Schema 再次校验最终值，复制参数，规范业务路径并冻结本次快照。这样原生 hook 的改参也不能绕过校验。
3. 低风险工具直接执行；需要授权时才创建本次 ToolAuthorizationExtension，实现类构造时保存参数，getAuthKey() 无参。
4. ApplicationApprovals 按项目 ID、工具名和工具定义的键查找批准；未命中时用模板填充实际参数并请求三选一决定。LLM 不提交 message 或 authKey。
5. 操作在当前 ProjectRuntime 任务中执行，取消信号合并项目与原生工具调用信号。文件真实操作继续通过公共路径边界和业务版本检查；授权对象不保存工作目录规则。
6. 返回原生 content/details；不可预期错误转换为稳定应用错误，不把底层路径、堆栈或凭据发给模型。

模板只引用存在的标量业务参数；文件名按 JSON 字符串引用，换行等字符不会伪造额外说明。例如：LLM 请求修改 "manuscript/chapter.md"。缺模板、无效占位符或空授权键都拒绝执行，不降级为只按工具名放行。

文件授权键由 FileAuthorization.getAuthKey() 返回规范相对路径。write 与 edit 的工具名不同，因此授权互不通用。未来多动作工具自行把动作等真实范围纳入键；公共逻辑不从消息模板推断键。

```mermaid
flowchart TD
    A["收到 Tool Call，校验业务参数"] --> B{"工具需要授权？"}
    B -->|"否"| E["进入工具执行"]
    B -->|"是"| C["创建本次授权对象<br/>构造函数保存 args"]
    C --> D["校验授权键并生成模板消息"]
    D --> F{"已有总是允许？"}
    F -->|"是"| E
    F -->|"否"| G["展示已生成的授权请求"]
    G --> H{"用户选择"}
    H -->|"本次允许"| E
    H -->|"本次拒绝"| I["阻止调用"]
    H -->|"总是允许"| J["缓存项目 ID、工具名与 authKey"]
    J --> E
    E --> K["通过项目公共资源边界<br/>检查工作路径并执行实际操作"]
```

## 4. 三种决定与生命周期

- 本次允许：只放行这个调用，不写缓存。
- 本次拒绝：阻止这个调用，不保留长期拒绝。
- 总是允许：只在同一 ApplicationApprovals 实例内复用；键是项目 ID＋工具名＋getAuthKey()。跨 Session 有效，同一项目重开可复用；换项目、换工具或换目标不能命中。

ApplicationApprovals 由应用组合根创建一次并注入各项目工具；每个项目另有独立 Runtime。程序重新启动时创建新实例，不从文件、数据库或 Session 恢复缓存。Desktop 组合根保持此实例生命周期。

授权端每个询问都生成独立 requestId，并携带 projectId、sessionId、toolCallId、toolName 和 message。Desktop IPC 将它明确命名为 approvalId，与外层生成命令的 requestId 区分。等待响应项目关闭与原生取消；不依赖 UI 一定回应。取消后迟到的批准不会执行操作或进入缓存，也不会批准新请求。

## 5. 文件保存与取消

DocumentService.save 的 options 可指定 overwrite、expectedContentHash 与 signal。所有正文修改经过同一个服务，按规范化文件路径排队；同一文件依次提交，不同文件可并行；准备安全写入前和临时文件同步后、替换目标前再次检查版本与路径。授权缓存不包含正文 Hash，不能代替版本检查。

版本不符返回 DOCUMENT_CONFLICT 并保留当前正文。提交前取消不替换目标；原子写入已经完成时，即使 pi 在之后观察到取消，也返回已保存文件和版本，不反报为“未保存”。提交完成后无法读取文件状态时返回 DOCUMENT_SAVE_UNCONFIRMED，要求重新读取确认。

这些是应用内按文件串行与乐观版本检查；项目写锁不等于锁住外部编辑器。当前不提供跨程序文件锁、Draft 或版本历史。

## 6. Web 工具（pi-web-access）

直接加载 [pi-web-access](https://github.com/nicobailon/pi-web-access)（固定 npm 版本 `0.44.0`），复用其搜索、HTTP 访问、正文提取、结果分页和磁盘缓存，不复制实现，也不增加 Web Service 或结果数据库。后续已确认增加用户自选 Web 搜索提供商能力（尚未排期，见 [开发计划](../DEVELOPMENT_PLAN.md)）。

### 6.1 功能范围与隔离

| 工具 | 功能 | 当前允许的输入 |
| --- | --- | --- |
| `web_search` | 通过 Exa 公共 MCP 搜索，返回标题、链接与摘要 | `query` / `queries`、`numResults`、`recencyFilter`、`domainFilter` |
| `fetch_content` | 读取公开 HTTP/HTTPS 地址，提取可读正文；长内容返回 `responseId` | `url` / `urls` |
| `get_search_content` | 用原生结果 ID 获取缓存的完整内容或后续片段 | 保留插件原生参数（`responseId`、`urlIndex`、`offset`、`limit`） |

- **低风险与最小外发**：三工具均无需审批；搜索只提交本次查询，抓取只访问明确 URL，不自动发送项目、资料或聊天历史；结果不会自动导入资料或 RAG。
- **能力收窄**：当前搜索固定为无需 Key 的 Exa MCP，正文读取固定为 HTTP；不提供切换服务、登录、代理、远端写入、GitHub 克隆、媒体解析或浏览器自动化，参数 Schema 与之保持一致。
- **Session 与缓存隔离**：Web 参数拒绝文件协议、URL 登录凭据及视频入口；插件 HTTP 层校验私网地址与重定向目标。`get_search_content` 要求 `responseId` 属于当前 Session 分支的原生 `web-search-results` custom 条目，禁止跨 Session 读取。缓存属于可清理缓存，不能作为资料事实源。
- **生命周期与失败**：每个原生 Session 绑定插件事件，关闭项目或闲置回收先发 `session_shutdown` 再 `dispose`。网络失败、私网拒绝、超时或超出 5 MiB 响应上限时转为安全应用错误返回，保留必要提示并丢弃上游路径或诊断 details。

### 6.2 装配职责与软件配置

- `agent-tools/web-access.ts`：`initializeWebAccess` 生成插件策略并动态导入原生 `ExtensionFactory`；`createWebAccessExtension` 筛选三工具、收窄参数并复用 `guardTool` 接入取消、授权与错误边界。
- `agent/project-agent.ts::openProjectAgent`：统一加载插件、包装 Web 工具并注入 `PiSessions`；`session-resources.ts` 通过 `extensionFactories` 显式加载（关闭环境自动发现）；`configured-agent-session.ts` 仅激活项目工具与这三个 Web 工具。
- **软件配置**：默认 `web.enabled: true`、`web.fetchTimeoutMs: 30000`、`web.maxInlineChars: 12000`（修改 YAML 后重启生效）。`<CleoDoc 软件目录>/pi/web-search.json` 由宿主从上述字段生成，不是第二配置入口；初始化在首次 import 前设置进程内 `PI_CODING_AGENT_DIR` 并清除进程继承的 `EXA_API_KEY`。

## 7. 验收入口

运行 `npm test -- packages/agent-tools/src`。专项文件通过真实 pi dispatch、真实项目/SQLite 和 fake 模型验证：

- `authorization.test.ts`：三种决定、跨 Session 缓存、文件/工具/项目/应用生命周期隔离、原生 hook 改参、固定执行快照、取消与迟到决定、嵌套调用以及错误接入拒绝。
- `file-tools.test.ts`：读取版本、原生替换与 Diff、过期覆盖拒绝、提交前并发修改、遍历/绝对路径/符号链接、审批期间重定向、提交后取消、TXT 只读、UTF-8 校验与错误脱敏。
- `material-tools.test.ts`：实际资料导入/索引后的低风险零审批链路、RAG 与相邻片段、来源约束、参数范围及显式工具白名单。
- `web-access.test.ts`：三工具、来源、分页、同 Session 重开、跨 Session 隔离、取消、超时、响应上限、私网/重定向拒绝、关闭开关、扩展加载失败与资源清理。

真实网络验证可通过 `npm run validate:web:live`（真实 Exa 公共 MCP 与 RFC 文档读取，fake 模型）和 `npm run validate:desktop:interaction` 执行；真实模型与最终安装包检查见 [发行验收](../RELEASE_VALIDATION.md)。
