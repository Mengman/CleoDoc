# CleoDoc 当前技术架构

> 核对日期：2026-10-20。源码基点：M0 提交 `3fbcc28`，并核对 M1 当前工作区。
>
> 本文描述已有代码、运行链路与数据所有权，是讨论 pi Agent 迁移的现状基线。图中的模块对应实际目录、类或函数。
>
> 原后续开发计划已暂停。M0 验证已提交，M1 完成项目业务分层，待用户检查；当前生产对话仍使用自研 Loop 和 SQLite，pi JSONL 尚未切换。

## 1. 范围与读图规则

本文依次说明系统运行位置、模块与源码的对应、任务执行顺序、数据归属，以及 Agent 迁移需要讨论的边界。

- 总览只画主要模块与使用关系，共享支持省略重复连线；不展开内部类或分层。
- 包依赖图表示生产源码的直接引用，包含类型引用，不包含测试依赖。
- 模块图进一步展开实际代码，流程图表示当前执行顺序；候选方案不混入现状图。
- 源码链接指向文件与关键符号，不使用容易随编辑失效的行号。

产品行为见 [PRD](./PRD.md)，实施优先级见[开发计划](./DEVELOPMENT_PLAN.md)，完整字段见[数据库设计](./DATABASE_DESIGN.md)。[pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)记录目标方案，不能作为当前运行结构的说明。

本文同步 M1 后的实际源码边界；不代表性能测量或安装版人工验收。M1 未改界面布局、数据库 Schema 或生产 Agent 执行机制。

## 2. 大模块与主要关系

CleoDoc 是模块化单体。总览采用与仓库对应的主要模块，每个模块只出现一次，不展开内部类、进程或分层。

箭头表示主要使用关系：上游模块使用下游模块的能力。两个应用入口共用相同的 Core；应用入口组的连线由各自宿主代码完成，Desktop Renderer 不直接访问这些 package。config 与 contracts 属于共享支持，放在图中单列，省略多条重复依赖线。完整直接引用仍见第 3.1 节。

```mermaid
flowchart TB
    subgraph APPS["应用入口"]
        DESKTOP["apps/desktop<br/>桌面 UI 功能"]
        CLI["apps/cli<br/>命令行 / TUI 功能"]
    end

    AGENT["agent<br/>Loop、Context、Tool、压缩、Chat 服务"]
    PROJECT["project<br/>项目、文档、资料与检索用例"]
    MATERIAL["material<br/>资料领域规则与索引能力"]
    PROVIDERS["model-providers<br/>模型接入"]
    INGESTION["document-ingestion<br/>文档解析与切片"]
    RAG["rag<br/>Local RAG 系统"]
    CDM["cdm<br/>CleoDoc Document Model 协议"]
    DATABASE["database<br/>数据库读写与业务持久化封装"]

    APPS --> AGENT
    APPS --> PROJECT
    APPS --> MATERIAL
    AGENT --> PROVIDERS
    AGENT --> PROJECT
    AGENT --> DATABASE
    MATERIAL --> INGESTION
    MATERIAL --> RAG
    MATERIAL --> DATABASE
    PROJECT --> MATERIAL
    PROJECT --> INGESTION
    INGESTION --> CDM

    subgraph SHARED["共享支持：省略各模块到此处的依赖线"]
        FILESYSTEM["filesystem<br/>路径边界与原子写入"]
        CONFIG["config<br/>软件配置管理"]
        CONTRACTS["contracts<br/>公共类型、Schema、错误契约"]
    end
```

主要关系可以按三个工作流理解：

- **对话与创作**：应用入口 → agent → model-providers；agent 通过 project 的文档与资料查询用例使用作品和资料，并通过 database 保存会话、Session 和调用记录。
- **资料处理与检索**：应用入口 → project 资料用例 → material / document-ingestion；material 适配 rag / database；document-ingestion 用 cdm 表达临时文档结构，rag 提供本地模型能力、融合与证据选择，database 保存索引和向量。
- **项目与文档**：应用入口 → project → 项目文件与 database；安全文件访问位于共享 filesystem，项目数据库由宿主注入。

project 负责项目生命周期、文档操作、资料导入/删除/索引编排和资料查询用例。资料管理、分页、检索及上下文读取统一由 MaterialService 提供，Desktop 与 Agent Tool 复用该服务；不按调用入口另建资料服务。material 提供资料规则、解码、Tokenizer 与索引能力，database 提供实际持久化。自研 ChatService 暂留 agent，待 M4 替换；新项目用例不依赖旧 Agent。

CLI 向旧 Agent 注入 project 中的 MaterialService，Desktop 当前仍未注入，见第 5.3 节。应用入口对 material 的直接引用用于创建适配器；Desktop 的资料业务流程通过 project 执行。

### 2.1 进程与线程

| 运行位置 | 实际承载代码 | 边界 |
| --- | --- | --- |
| CLI Node.js 主线程 | 命令、应用服务、SQLite、解析、Tokenizer、模型 HTTP 调用 | 直接函数调用；数据库为同步 DatabaseSync。 |
| Electron Main | 窗口、IPC、Desktop Runtime、相同 Core 服务、SQLite、资料解析与 Tokenizer | 当前没有承载这些服务的 Utility Process；async 不代表后台线程。 |
| Electron Preload | 固定 API、Schema 校验、IPC 订阅包装 | Renderer 隔离上下文，不是独立服务进程，不向 UI 暴露原始 Electron event。 |
| Electron Renderer | React、Tailwind、shadcn/ui、Radix UI、阅读与聊天临时状态 | sandbox、context isolation、关闭 Node integration、严格 CSP。 |
| Embedding Worker Thread | 批量文档向量推理、任务内模型复用 | worker_threads 传递纯数据与向量；不持有 SQLite 连接。 |

批量文档 Embedding 使用 Worker，但 Tokenizer 和 Query Embedding 没有全部迁入 Worker：当前模型适配在调用线程创建 Query Runtime，用后释放。Worker 不是常驻统一模型服务。

证据：[桌面组合入口](../apps/desktop/src/main/index.ts)、[构建与 Worker 入口](../electron.vite.config.ts)、[桌面模型适配](../apps/desktop/src/main/desktop-material-service-options.ts)、[CLI RAG 依赖组合](../apps/cli/src/commands/rag-command-dependencies.ts)、[Worker 调度](../packages/rag/src/embedding-worker-task.ts)。

## 3. 包依赖与模块职责

### 3.1 生产源码包依赖图

箭头表示“左侧引用右侧”。为减少重复连线，contracts 的入边在图后集中说明，其余包间直接引用在图中展开。

```mermaid
flowchart LR
    AG["agent"] --> DB["database"]
    AG --> PR["project"]
    PR --> KN["material"]
    PR --> FS["filesystem"]
    PR --> ING["document-ingestion"]
    KN --> DB
    KN --> FS
    KN --> ING["document-ingestion"]
    KN --> RAG["rag"]
    ING --> CDM["cdm"]
    MP["model-providers"] --> CFG["config"]
    CONTRACTS["contracts：公共类型、Schema、错误码"]
```

agent、config、database、filesystem、material、model-providers、project、rag 直接引用 contracts。CDM 与 Document Ingestion 不依赖业务 contracts；后者只依赖 CDM 和自己定义的 Tokenizer 接口。

静态引用与运行注入需要区别：agent 不直接 import model-providers/config；ChatService 接收 contracts 中的 ModelMessageSender，由宿主注入 ProviderService。rag 不依赖 database；向量 SQLite Adapter 位于 database，检索算法和索引适配位于 material，项目检索用例位于 project。

### 3.2 模块与代码对应表

| 模块 | 实际代码入口 | 当前具体功能 |
| --- | --- | --- |
| CLI | [main.ts](../apps/cli/src/main.ts)、[commands](../apps/cli/src/commands/) | 参数校验、命令路由、服务组合、终端流显示、审批、会话选择与压缩触发。 |
| Desktop | [main/index.ts](../apps/desktop/src/main/index.ts)、[App.tsx](../apps/desktop/src/renderer/src/App.tsx) | 桌面进程组合、系统交互、共享文档工作区、资料管理、聊天、设置与主题。 |
| contracts | [src/index.ts](../packages/contracts/src/index.ts) | Project、Conversation、Session、模型请求/事件、Source、Chunk、检索、VectorIndex 与稳定错误码。Tool 执行接口当前在 agent 包内。 |
| config | [software-config-service.ts](../packages/config/src/software-config-service.ts)、[software-config-runtime.ts](../packages/config/src/software-config-runtime.ts)、[app-state-service.ts](../packages/config/src/app-state-service.ts) | 默认 YAML 与用户覆盖、校验回退、只读配置快照；当前项目、最近目录/项目和主题偏好。 |
| project | [project-service.ts](../packages/project/src/project-service.ts)、[project-runtime.ts](../packages/project/src/project-runtime.ts)、[document-service.ts](../packages/project/src/document-service.ts)、[material-service.ts](../packages/project/src/material-service.ts) | 项目清单与注入存储生命周期；文档 CRUD/阅读；资料业务、检索、项目隔离、任务关闭和导入历史。 |
| filesystem | [safe-path.ts](../packages/filesystem/src/safe-path.ts)、[atomic-file.ts](../packages/filesystem/src/atomic-file.ts) | 项目路径边界、符号链接拒绝和原子文件写入，供 project 与 material 共享。 |
| database | [project-database.ts](../packages/database/src/project-database.ts)、[src/index.ts](../packages/database/src/index.ts) | SQLite、写入队列、短事务、Schema v12/迁移；会话、指令、审计、资料、Chunk 和向量 Repository。 |
| agent | [chat-service.ts](../packages/agent/src/chat-service.ts)、[tool](../packages/agent/src/tool/) | 自研 Loop、消息保存编排、上下文与预算、Tool 发现/加载/审批/执行、压缩、历史查询。 |
| model-providers | [provider-service.ts](../packages/model-providers/src/provider-service.ts)、[openai-compatible-provider.ts](../packages/model-providers/src/openai-compatible-provider.ts) | 当前模型与能力、凭据消费、执行快照、Provider 缓存、HTTP/SSE、错误和超时。 |
| material | [material-capabilities.ts](../packages/material/src/material-capabilities.ts)、[material-indexer.ts](../packages/material/src/material-indexer.ts)、[material-validation.ts](../packages/material/src/material-validation.ts) | 资料领域规则与编码；组合资料存储、上下文读取及索引能力；不创建 ProjectService 或项目数据库，不依赖 project。 |
| document-ingestion | [parse-document.ts](../packages/document-ingestion/src/parse-document.ts)、[chunk-document.ts](../packages/document-ingestion/src/chunk-document.ts)、[language-detection.ts](../packages/document-ingestion/src/language-detection.ts) | 已解码 TXT/Markdown → 临时 CDM、节点 UTF-8 范围、语言检测、Tokenizer 约束下的结构切片和 ChunkDraft。 |
| cdm | [src/index.ts](../packages/cdm/src/index.ts)、[draft-schema.ts](../packages/cdm/src/draft-schema.ts) | 严格 XML、draft-1 Schema、Node/Mark、随机 Node ID、遍历、文字提取与序列化；不处理文件、数据库或审批。 |
| rag | [hybrid-retrieval.ts](../packages/rag/src/hybrid-retrieval.ts)、[node-llama-cpp-embedding.ts](../packages/rag/src/node-llama-cpp-embedding.ts)、[embedding-worker-task.ts](../packages/rag/src/embedding-worker-task.ts) | RRF 融合、范围去重和预算选择；GGUF 模型定义、Tokenizer/推理、Worker 协议与批次调度。 |

当前没有 packages/versioning、packages/diff，也未实现 TipTap、正式 CDM v1、Draft、ChangeSet、知识图或阶段 Agent。生产 Provider 只有 OpenAI-compatible，Fake Provider 用于测试；根依赖已锁定 pi SDK，只有 M0 独立验证入口使用，尚未接入生产对话。

产品规划中的 Markdown/JSON 资产，不等于 DocumentService 支持任意 JSON CRUD：该服务写入和传统文档 Tool 限定 `.md`，Desktop 阅读扩展到 `.md`、`.txt`。

## 4. Desktop 与 CLI 应用层

### 4.1 Desktop 模块图

```mermaid
flowchart TB
    APP["App：窗口骨架与导航"] --> FEATURE["FeatureArea：项目级文档标签状态"]
    APP --> STATUS["StatusBar / useMaterialImports"]
    FEATURE --> HOME["ProjectHome"]
    FEATURE --> WORK["CreativeWorkspace"]
    FEATURE --> SETTINGS["SettingsWorkspace"]
    WORK --> SIDE["WorksSidebar / MaterialsSidebar"]
    WORK --> DOC["DocumentWorkspace"]
    WORK --> CHAT["ChatPanel"]
    CHAT --> VIEWS["ConversationList / ConversationChat / ChatComposer"]
    CHAT --> CLIENT["DesktopChatClient"]
    SIDE --> API["window.cleodoc / preload/index.ts"]
    FEATURE --> API
    CLIENT --> API
    SETTINGS --> API
    API --> IPC["desktop-ipc.ts + shared/desktop-api.ts"]
    IPC --> RUNTIME["DesktopProjectRuntime"]
    IPC --> CHATAPP["DesktopChatService"]
    IPC --> LLM["DesktopLlmSettingsService"]
    RUNTIME --> SERVICE["project / ProjectService"]
    SERVICE --> SCOPE["project / ProjectRuntime"]
    SCOPE --> MATERIAL["MaterialService"]
    MATERIAL --> TRACK["MaterialImportTracker"]
```

| 代码入口 | 职责与状态所有权 |
| --- | --- |
| [FeatureArea](../apps/desktop/src/renderer/src/components/FeatureArea.tsx)、[CreativeWorkspace](../apps/desktop/src/renderer/src/components/creative/CreativeWorkspace.tsx) | 作品/资料共用标签集合，两者切换只改变左栏；进入设置保留 FeatureArea 的文档标签状态，但会卸载 CreativeWorkspace，不能据此承诺保留 ChatPanel 内存。 |
| [DocumentWorkspace](../apps/desktop/src/renderer/src/components/creative/DocumentWorkspace.tsx) | 标签与保留换行的纯文本阅读，不解析 Markdown，不承载 CDM 编辑状态。 |
| [ChatPanel](../apps/desktop/src/renderer/src/components/creative/ChatPanel.tsx) | Conversation、已加载消息、对话草稿、临时流内容和待审批 UI；都是内存投影。 |
| [DesktopChatClient](../apps/desktop/src/renderer/src/desktop-chat-client.ts) | 发起发送前订阅，按 requestId + conversationId 过滤事件，Promise 完成后解除订阅。 |
| [desktop-api.ts](../apps/desktop/src/shared/desktop-api.ts)、[preload/index.ts](../apps/desktop/src/preload/index.ts) | channel、DTO、Zod Schema、API 类型与数据校验，隐藏 ipcRenderer。 |
| [desktop-ipc.ts](../apps/desktop/src/main/desktop-ipc.ts) | 校验主窗口/主 Frame，注册 handler、打开系统选择器/确认框、转发事件、投影安全错误；目前仍集中实现。 |
| [DesktopChatService](../apps/desktop/src/main/desktop-chat-service.ts) | 校验 Conversation、调用 Core、转换 ModelEvent，保存按请求关联的待审批 Promise。 |
| [DesktopProjectRuntime](../apps/desktop/src/main/desktop-project-runtime.ts) | 应用状态保存、技术依赖注入、窗口监听和 DTO 投影；创建、打开、切换及关闭委托 ProjectService，资料导入与索引编排委托 MaterialService。 |
| [MaterialService](../packages/project/src/material-service.ts)、[MaterialImportTracker](../packages/project/src/material-import-tracker.ts)、[useMaterialImports](../apps/desktop/src/renderer/src/hooks/useMaterialImports.ts) | project 在内存保存当前打开作用域的最近 50 条导入记录；Main 转发当前作用域快照，Renderer 管理展开/确认状态，不持久化。 |

### 4.2 项目资源生命周期

ProjectService 统一负责创建、打开、切换与关闭；open 返回 ProjectRuntime，createAndOpen 提供创建后打开的用例。它通过注入函数打开存储、创建资料能力并接入宿主服务，不引用具体数据库、Agent 或窗口实现。ProjectRuntime 持有项目、共享存储、文档与资料服务，管理任务、取消和资源释放；每次打开创建独立实例。MaterialService 负责资料导入、索引编排、运行期导入历史和失败清理，关闭服务时清空历史。Desktop 的 ActiveProject 类型只是该 Runtime 的类型别名，窗口监听与暂留的旧 Chat/Conversation 通过宿主服务工厂接入。

ProjectService 串行处理生命周期操作：先准备候选 Runtime，再调用注入的激活前回调保存应用状态；成功后发布活动实例并关闭旧实例。准备失败只回收候选，原项目继续可用。Desktop 不持有另一套活动项目状态，也不编排数据库和业务服务的关闭顺序。

释放顺序为：ProjectRuntime 停止接收任务并发出取消 → 等待已跟踪任务 settled → 关闭注入的宿主资源（manuscript 监听、旧 ChatService），再关闭 MaterialService 和共享数据库。排队但尚未开始的任务不会在关闭后执行；Main 的监听回调只接受当前作用域。导入中的切换/退出另有[护栏](../apps/desktop/src/main/desktop-import-guard.ts)。

`startTask()` 返回内部 cancel 句柄，`runChatTask()` 仅返回 Promise。白名单 API 当前没有聊天取消、Session 列表、预算或压缩通道，内部 AbortController 不等于这些功能已向用户开放。

### 4.3 CLI 组合与额外编排

[main.ts](../apps/cli/src/main.ts) 与 [command-context.ts](../apps/cli/src/commands/command-context.ts) 建立命令环境。[chat-command.ts](../apps/cli/src/commands/chat-command.ts) 通过 ProjectService 打开 Runtime 并复用其中的 MaterialService，再接入旧 ChatService 和可选 Debug Logger，按所有权关闭资源。

[interactive-chat.ts](../apps/cli/src/commands/interactive-chat.ts) 承担会话选择、/read、项目指令历史、Session 列表、上下文预检与压缩调度。[send-chat-message.ts](../apps/cli/src/commands/send-chat-message.ts) 绑定中断信号、显示 Reasoning/Content；[ChatInputController](../packages/agent/src/chat-input-controller.ts) 保留压缩期间草稿并阻止提交。这些是待删除的旧 CLI 编排。本轮仅调整必要的导入和依赖装配，不为 CLI 增加功能；最终在 M7 删除入口。

## 5. 自研 Agent 内部结构

### 5.1 模块图与职责

```mermaid
flowchart TB
    HOST["CLI / DesktopChatService"] --> CHAT["ChatService"]
    CHAT --> LOOP["send()：多轮模型与工具循环"]
    CHAT --> BUILDER["ContextBuilder"]
    CHAT --> BUDGET["ContextBudgetService"]
    CHAT --> COMPACT["CompactionService"]
    CHAT --> CAT["ProjectToolCatalog：项目内工具目录"]
    CHAT --> RT["ProjectToolRuntime：每个 Conversation 一个"]
    LOOP --> RT
    RT --> CAT
    CAT --> DOC["document-tools.ts"]
    CAT --> INS["project-instructions-tools.ts"]
    CAT --> HIST["conversation-history-tools.ts"]
    CAT -.->|"注入 material 时注册"| KT["material-tools.ts"]
    DOC --> DS["DocumentService"]
    INS --> IR["ProjectInstructionRepository"]
    HIST --> SR["SessionRepository"]
    KT --> KS["MaterialService"]
    CHAT --> CR["ConversationRepository"]
    CHAT --> SR
    CHAT --> IR
    CHAT --> MR["ModelCallRepository"]
    COMPACT --> SR
    COMPACT --> MR
    LOOP --> SENDER["ModelExecution.send：宿主注入 ProviderService"]
    COMPACT --> SENDER
    HISTORYUI["ConversationHistoryService：桌面历史读取"] --> CR
```

Loop 是 ChatService.send 内的代码段，不是独立类或文件。

| 模块 | 源码 | 具体功能 |
| --- | --- | --- |
| ChatService | [chat-service.ts](../packages/agent/src/chat-service.ts) | 持有 Repository、DocumentService、Catalog、Runtime Map；会话恢复、Loop、逐条消息与逐次审计、预算/压缩/指令接口。 |
| 请求与主笔指令 | [chat-request.ts](../packages/agent/src/chat-request.ts) | DEFAULT_SYSTEM_PROMPT、发送输入、用量合并、审计描述、Tool 错误提取。 |
| ContextBuilder | [context-builder.ts](../packages/agent/src/context-builder.ts) | Session System Prompt 快照 → 当前项目指令 → 精确继承的累计摘要 → 当前 Session 消息。 |
| ContextBudgetService | [context-budget.ts](../packages/agent/src/context-budget.ts) | 窗口、最大输出预留、下一次输入预留、安全余量与软/硬状态；当前是字符估算器，不是精确模型 Tokenizer。 |
| CompactionService | [compaction-service.ts](../packages/agent/src/compaction-service.ts) | 冻结输入、白名单投影、独立摘要、回合分段、单层 Reduce、输出校验与 Session 切换。 |
| ProjectToolCatalog | [project-tool-catalog.ts](../packages/agent/src/tool/project-tool-catalog.ts) | 创建 Tool、查询名称/版本/Schema、生成模型定义；自身提供 list/get。 |
| ProjectToolRuntime | [project-tool-runtime.ts](../packages/agent/src/tool/project-tool-runtime.ts) | JSON/Schema、可调用性、审批、执行、成功输出校验、版本化结果、加载状态与压缩投影。 |
| Tool 契约 | [tool-contract.ts](../packages/agent/src/tool/tool-contract.ts) | Tool、ToolOutcome、ToolResult、可信作用域、审批三选一与压缩方法。 |
| ConversationHistoryService | [conversation-history-service.ts](../packages/agent/src/conversation-history-service.ts) | 桌面列表/最近可见消息门面，先校验当前项目归属；不同于模型的已关闭 Session 回查。 |

### 5.2 状态生命周期

| 生命周期 | 实例或状态 | 恢复方式 |
| --- | --- | --- |
| 应用/CLI 命令 | ProviderService、配置快照；Desktop 另有窗口、设置和 DesktopChatService | YAML 与凭据实现。 |
| 项目打开期间 | ProjectService/数据库、ChatService、Catalog、资料服务与 Tokenizer 池 | 项目文件和 SQLite；ChatService.open 恢复未完成压缩和 ModelCall 状态。 |
| Conversation | ProjectToolRuntime、已加载版本、退出前授权 | Runtime 懒创建；版本从成功 Catalog get 的 Tool Message 恢复，授权只在内存。 |
| Session | System Prompt 快照、当前消息、继承的 CompactionJob、预算 | SQLite 按当前 Session 与 inherited_compaction_job_id 精确读取。 |
| 一次用户发送 | Provider 执行快照、用量、每轮文本/Reasoning/Tool Call | 完整消息逐条落库，未完成流缓冲不作为完整 Assistant Message 保存。 |

Catalog 不保存 Conversation 授权，Runtime 不持有 Session ID。压缩不清空同一 Conversation 的加载和授权状态。

### 5.3 Tool 清单与入口接线

| Tool | 实现文件 | 披露 / 审批 | CLI chat | Desktop chat |
| --- | --- | --- | --- | --- |
| list_project_documents | [document-tools.ts](../packages/agent/src/tool/document-tools.ts) | full / auto | 注册 | 注册 |
| read_project_document | 同上 | full / auto | 注册 | 注册 |
| write_project_document | 同上 | full / ask | 注册 | 注册 |
| read_project_instructions | [project-instructions-tools.ts](../packages/agent/src/tool/project-instructions-tools.ts) | catalog / auto | 注册 | 注册 |
| append_project_instructions | 同上 | catalog / ask | 注册 | 注册 |
| set_project_instructions | 同上 | catalog / ask | 注册 | 注册 |
| search_conversation_history | [conversation-history-tools.ts](../packages/agent/src/tool/conversation-history-tools.ts) | catalog / auto | 注册 | 注册 |
| read_conversation_message | 同上 | catalog / auto | 注册 | 注册 |
| list_materials | [material-tools.ts](../packages/agent/src/tool/material-tools.ts) | full / auto | 注册 | 未注入 |
| search_materials | 同上 | full / auto | 注册 | 未注入 |
| read_material_context | 同上 | catalog / auto | 注册 | 未注入 |
| project_tool_catalog | [project-tool-catalog.ts](../packages/agent/src/tool/project-tool-catalog.ts) | full / auto | 可用 | 可用 |

CLI 从 ProjectRuntime 取得 MaterialService，以 `{ material, provider }` 注入。Desktop 的宿主服务工厂当前仅以 `{ provider }` 打开旧 ChatService，独立 MaterialService 没有自动进入 Catalog。Catalog 只有 material 非空才注册三个资料 Tool。

所以当前是 **11 个业务 Tool 加一个 Catalog 已实现，Desktop 注册其中 8 个业务 Tool 加 Catalog**。旧文档“Desktop 模型已调用 RAG Tool”的描述与本次源码接线不一致；本文不据此推定过去验收使用的运行版本。

审批只发送静态 approvalLabel。退出前授权按 Runtime 内 name@version 记忆，项目关闭销毁 Runtime 时也清空；不持久化批准参数，没有通用的正文 Diff 预览。

### 5.4 当前发送流程

```mermaid
sequenceDiagram
    participant H as CLI 或 DesktopChatService
    participant C as ChatService
    participant DB as Conversation/Session Repository
    participant P as ProviderService/ModelExecution
    participant T as ProjectToolRuntime
    participant S as 文档、资料或指令服务
    H->>C: send(projectId, conversationId?, prompt, signal)
    C->>P: createExecution 冻结配置
    C->>DB: 创建/读取 Conversation，取得初始或当前 Session
    C->>DB: 保存 User Message
    loop 最多 maxToolRounds 轮
        C->>T: 获取当前可调用 Tool 定义
        C->>DB: 当前指令、继承摘要、当前 Session 消息
        Note over C: ContextBuilder 组装请求；ModelCall begin
        C->>P: execution.send(request, signal)
        P-->>C: ModelEvent 流与完整 Tool Call
        C-->>H: 回调转发事件
        Note over C: ModelCall finish
        alt 有 Tool Call
            C->>DB: 保存 Assistant Content/Reasoning/Tool Calls
            C->>T: 按返回顺序 execute
            T->>T: 可调用性、输入 Schema、审批
            opt ask 且无临时授权
                T->>H: approvalLabel
                H-->>T: reject / allow_once / allow_until_exit
            end
            T->>S: 获准后通过可信作用域调用
            S-->>T: 业务结果
            T-->>C: ok + tool名称/版本 + data或error
            C->>DB: 保存每条 Tool Result Message
        else 有有效正文且无 Tool Call
            C->>DB: 保存最终 Assistant，更新 Session 预算
            C-->>H: ChatTurnResult，含本轮真实消息
        end
    end
```

每个模型请求单独记录 ModelCall；消息完成后插入，不把每个 delta 写入 SQLite。Tool 顺序执行。完整回合不是跨网络的大事务，保存文档与 Tool Result 也不是同一事务；中断时可能已有 Tool Call 或文件副作用但缺少 Result，恢复不自动重放写入。

send 会拒绝 compacting Session，并在最终回答后更新预算，但不自行压缩，也没有每轮预算硬阻塞。CLI 的预检/压缩在交互层，Desktop 没有相同接线。取消信号传给 Provider 和桌面审批等待；公共 Tool.execute 不接收信号，不能承诺全部工具协作取消。

### 5.5 压缩流程

```mermaid
flowchart LR
    CLI["CLI 回合后预算检查 / 手动命令"] --> CALL["ChatService.compactConversation"]
    CALL --> FREEZE["消息边界与前次摘要"]
    FREEZE --> JOB["SessionRepository.beginCompaction"]
    JOB --> PROJ["User/Assistant Content + Tool 白名单事件"]
    PROJ --> FIT{"Payload 在安全上限内？"}
    FIT -->|"是"| ONE["独立摘要请求"]
    FIT -->|"否"| SEG["完整回合与 Tool 原子单元分段"]
    SEG --> REDUCE["分段摘要 + 单层 Reduce"]
    ONE --> CHECK["非空、非 length、无 Tool Call、长度校验"]
    REDUCE --> CHECK
    CHECK --> COMMIT["单事务：旧 Session closed、新 Session active、Job.summary"]
    COMMIT --> INPUT["CLI 解除提交阻塞；用户再次主动发送"]
```

输入排除 Reasoning、项目指令全文、文档/RAG Tool 原文及写入参数正文。未知/版本不匹配 Tool 降级为最小状态。摘要是参考记忆，不升级为作品事实。

失败将来源 Session 恢复 active；启动时未完成 Job 标为失败。当前单层 Map-Reduce 的 Reduce 仍超限时失败，没有递归归并。摘要在 compaction_jobs.summary，没有独立 session_summaries 表。

## 6. Provider、配置与凭据

ProviderService 管理模型选择、能力校验、配置更新与 Provider 缓存。ChatService 从 ModelMessageSender.createExecution 取得模型、参数、能力和 send 的快照；Conversation 不绑定模型，同一操作不会因设置改变而换模型。

[OpenAICompatibleProvider](../packages/model-providers/src/openai-compatible-provider.ts) 负责 POST /chat/completions、SSE、Tool 参数拼接与统一 ModelEvent；[http-errors.ts](../packages/model-providers/src/http-errors.ts) 处理连接、流空闲、总超时和错误。协议层不执行工具、不拥有会话数据库；ModelCall begin/finish 在 ChatService/CompactionService 中。

CLI 的 [EnvironmentProviderCredentialStore](../packages/model-providers/src/provider-service.ts) 读取 CLEODOC_API_KEY。Desktop 的 [DesktopCredentialStore](../apps/desktop/src/main/desktop-credential-store.ts) 由 Main 注入 safeStorage，加密文件在用户配置目录。Renderer 可以提交新输入的密钥，但不能从存储读回，只收到配置状态和掩码长度。

软件配置为发行默认 resources/config/software-default.yaml 与用户 config.yaml；state.yaml 保存应用状态。启动形成只读快照，不监听手工编辑；Provider 的已实现设置保存方法会重载快照，不能笼统描述为所有修改必须重启。主题由 Main 解析，在首次 React 渲染前初始化 Renderer。

## 7. 资料、文档协议与本地 RAG

### 7.1 资料处理模块图

```mermaid
flowchart TB
    HOST["DesktopProjectRuntime"] --> SERVICE["project / ProjectService"]
    SERVICE --> SCOPE["project / ProjectRuntime"]
    SCOPE --> MAT["project / MaterialService"]
    TOOL["material-tools.ts"] --> MAT
    MAT --> FILE["material-files / text-decoding / material-validation"]
    MAT --> MR["MaterialRepository：Source 投影"]
    MAT --> PARSE["parseDocument / detectDocumentLanguages"]
    PARSE --> CDM["cdm：临时结构与严格 Schema"]
    MAT --> IDX["MaterialIndexer"]
    IDX --> CHUNK["chunkDocument：ChunkDraft + 字节范围"]
    IDX --> POOL["MaterialTokenizerPool"]
    IDX --> KR["MaterialChunkRepository：Chunk、Exact、FTS"]
    IDX --> VE["SqliteVectorIndex：精确余弦"]
    IDX --> FUSION["fuseAndSelectHybridResults：RRF 与预算"]
    IDX --> EI["MaterialEmbeddingIndexer"]
    EI --> WORKER["runEmbeddingWorkerTask / embedding-worker"]
    EI --> ER["ChunkEmbeddingRepository：待生成与防陈旧写回"]
    MAT --> CTX["MaterialContextRepository：相邻 Chunk"]
    POOL --> MODEL["注入的模型能力：GGUF Tokenizer 与推理"]
    WORKER --> GGUF["Worker 自行打开 NodeLlamaCppEmbeddingRuntime"]
```

图中 project 到资料 Repository、上下文读取与索引器的调用均通过注入的 MaterialCapabilities，不是 project 导入数据库实现。旧 CLI 暂时直接调用 MaterialService。模型能力由应用组合层注入；跨 Worker 的是模型定义与任务数据，不是宿主 JavaScript 对象。Document Ingestion 只消费 Tokenizer 接口，不直接引用 node-llama-cpp。

### 7.2 实际摄取顺序

1. MaterialService.addFile/addText 同步 Source 投影、校验唯一 title 和目标文件名；导入边界完成 BOM/UTF-8/GB18030 解码，不改外部原件。
2. addContent 检查 Hash。不同 title/目标文件通过检查但内容重复时返回已有 Source、created=false，并非所有重复内容都报错。
3. 写入新资料前解析 CDM、检测语言、使用主语言 GGUF Tokenizer 生成 ChunkDraft。解析或切片失败时尚未提交新事实文件。
4. 安全写入资料副本、Source JSON、临时 CDM，再 upsert Source、写切片预览和替换 Chunk/FTS；失败尝试回滚本次文件与投影。这是补偿流程，不是跨存储事务。
5. MaterialService.importMaterial 在新资料建立后调用 embedIndex；它按语言处理项目全部待生成向量，不只按新 Source ID 过滤。Embedding 失败可保留已落盘资料，由导入历史提供清理。

状态阶段 sync → extract → chunk → embed 只是粗粒度进展，不表示每阶段已持久化。导入不提供 UI 取消/重试；历史最多 50 条，关闭或切换项目清空。

### 7.3 检索与向量边界

MaterialService.searchHybrid 进入 MaterialIndexer.searchHybrid，先同步资料投影，再限定当前项目/material，依次执行 Exact、FTS、Query Embedding/Vector。三路逻辑并列，当前不是 Promise.all 并行查询。

候选交给 rag/hybrid-retrieval.ts：按 Chunk ID 融合 RRF，跳过同 Source 高度重叠范围，再应用结果数、Unicode 字符预算和单来源占比。RetrievalContext 只含最终采用项。可恢复向量错误记录诊断码后继续 Exact/FTS。

向量为归一化 Float32 Little-Endian BLOB。database/sqlite-vector-index.ts 使用 sqlite-vec 精确余弦，没有 vec0、ANN 或独立向量数据库。批次写回通过 [ChunkEmbeddingRepository](../packages/database/src/chunk-embedding-repository.ts) 核对原始快照，过期结果丢弃。

MaterialService 将结果压成 title + chunkId + content，校验项目、资料 title、索引状态和邻接归属。Source UUID、Hash、绝对路径、距离和排序诊断不进入模型结果。普通检索不持久化；实际发给模型的证据保存在版本化 Tool Result Message。

### 7.4 CDM 当前边界

CDM 用于资料解析临时结构；长期 Chunk 定位依靠 Source、当前 UTF-8 原件 Hash 与半开字节范围，不依赖临时 Node ID。临时 CDM/切片预览可删可重建。

作品未迁移为 CDM，阅读和文档服务仍处理 Markdown/TXT。draft-1 不是正式 v1，XML/Node ID 能力不代表已实现节点编辑、Revision、Draft 或编辑器往返。正式引用 source 绑定、资料改名和 Chunk ID 继承仍待确定。

## 8. 数据架构与事实源

### 8.1 数据归属图

```mermaid
flowchart TB
    subgraph PORTABLE["项目事实文件"]
        MANIFEST["cleo.project.json"]
        MANUSCRIPT["manuscript：Markdown/TXT"]
        MATERIAL["materials：原格式 UTF-8 副本"]
        META["sources/metadata：Source JSON"]
    end
    subgraph SQLITE[".cleo/project.sqlite：Schema v12"]
        CHAT["conversations / conversation_sessions / messages"]
        COMP["compaction_jobs：含 summary"]
        AUDIT["model_calls / compaction_job_model_call_mapping"]
        INST["project_instruction_revisions"]
        SOURCES["sources"]
        CHUNKS["material_chunks / material_chunk_fts"]
        VECTOR["embedding_models / chunk_embeddings"]
        HISTORY["conversation_message_fts"]
        CHAT --> HISTORY
        CHAT --> COMP
        COMP --> AUDIT
        SOURCES --> CHUNKS
        CHUNKS --> VECTOR
    end
    MATERIAL -->|"验证 Hash 与读取内容"| SOURCES
    META -->|"同步投影"| SOURCES
    DERIVED[".cleo/derived：临时 CDM、切片 JSON"]
    MATERIAL --> DERIVED
    USER["用户目录：config.yaml / state.yaml / 加密凭据"]
```

SQLite 内部箭头是关联或派生方向，不是完整外键图。

| 数据 | 当前事实源 | 是否可从作品/资料重建 |
| --- | --- | --- |
| 项目身份、名称、语言 | cleo.project.json | 不能。 |
| 作品正文 | manuscript 文件 | 不能；聊天记录不替代作品备份。 |
| 资料正文/名称/语言/来源 | materials + sources/metadata | 不能；验证两者一致后才能恢复投影。 |
| Conversation/Session/Message/Reasoning/Tool Call与Result | SQLite 会话表 | 不能，当前没有权威 JSONL。 |
| 摘要、冻结边界、压缩状态 | compaction_jobs 与 Session 继承关系 | 不能假定无损重算，完整原消息仍保留。 |
| 当前项目指令及历史 | project_instruction_revisions | 不能；作品项目内 AGENTS.md 不被导入。 |
| 模型身份/选项/用量/状态 | model_calls 与压缩映射 | 不能，不保存完整响应。 |
| Source 投影、Chunk、FTS、向量 | SQLite 资料表 | 可按当前事实文件、算法与模型重建；资料变化后的旧 Chunk 引用继承未决。 |
| 临时 CDM、切片检查 JSON | .cleo/derived | 可以，不是检索读取源。 |
| UI 草稿、流缓冲、临时授权、导入历史 | 进程内存 | 不持久化，不能承诺重启恢复。 |

“SQLite 不是作品唯一事实源”不等于“整个数据库可删后重建”。会话、项目指令和审计目前只有数据库事实源。

### 8.2 数据库模块

| 文件 | 数据与机制 |
| --- | --- |
| [current-schema.ts](../packages/database/src/current-schema.ts)、[schema-migrations.ts](../packages/database/src/schema-migrations.ts) | 完整 v12，v8→v9→v10→v11→v12 前向迁移。 |
| [conversation-repository.ts](../packages/database/src/conversation-repository.ts) | Conversation 创建、消息追加、全历史/最近可见历史、Catalog 恢复消息。 |
| [session-repository.ts](../packages/database/src/session-repository.ts) | 当前 Session、预算、压缩事务、启动恢复、同 Conversation 已关闭历史 FTS/精读。 |
| [model-call-repository.ts](../packages/database/src/model-call-repository.ts) | 每次模型 begin/finish、压缩调用关联、未完成调用恢复。 |
| [project-instruction-repository.ts](../packages/database/src/project-instruction-repository.ts) | 追加式指令 Revision、恢复、并发检查。 |
| [material-repository.ts](../packages/database/src/material-repository.ts) | Source 同步、唯一 title/Hash、删除。 |
| [material-chunk-repository.ts](../packages/database/src/material-chunk-repository.ts) | Chunk 替换、索引状态、Exact/FTS、FTS 重建。 |
| [material-context-repository.ts](../packages/database/src/material-context-repository.ts) | 当前项目 Source/Chunk 相邻上下文。 |
| [chunk-embedding-repository.ts](../packages/database/src/chunk-embedding-repository.ts)、[sqlite-vector-index.ts](../packages/database/src/sqlite-vector-index.ts) | 模型、待生成向量、版本校验写回、覆盖与精确检索。 |

ProjectDatabase 使用 WAL、外键、busy_timeout、synchronous=FULL、单写队列与 BEGIN IMMEDIATE 短事务。查询同步执行，模型调用/解析不在写事务中。新库直接创建 v12，支持完整 v8–v11 顺序升级，拒绝更旧和未来版本。版本门禁不代表损坏库能自动修复；Desktop 打开另执行 quickCheck。

Message 有禁止 UPDATE 的 Trigger，FTS 使用 External Content。Reasoning 独立保存，不进入历史 FTS/压缩。Assistant Message 单向引用 ModelCall，ModelCall 不拥有 Conversation。

### 8.3 文件与安全边界

```text
项目根目录/
├─ cleo.project.json
├─ manuscript/                  当前作品；未迁移原生 CDM
├─ materials/                   导入 UTF-8 副本
├─ sources/metadata/            可移植 Source JSON
└─ .cleo/
   ├─ project.sqlite            会话、指令、审计、资料投影
   ├─ derived/documents/        可重建临时 CDM
   ├─ derived/chunks/           可重建切片检查 JSON
   ├─ logs/                    显式开启的 CLI Debug
   ├─ backups/                 数据库备份位置
   ├─ blobs/                   创建时预建；不是已实现的版本引擎
   └─ models/                  创建时预建；不代表发行模型由此加载

用户配置目录/
├─ config.yaml
├─ state.yaml
└─ credentials/                Desktop 操作系统保护的凭据
```

默认 YAML/GGUF 在应用资源目录，由宿主解析。当前没有 .cleo/agent/sessions/*.jsonl 权威存储，不把候选目录混进现状。

[atomic-file.ts](../packages/filesystem/src/atomic-file.ts) 使用同目录临时文件、文件 sync、rename 和可用时目录 sync。[safe-path.ts](../packages/filesystem/src/safe-path.ts) 拒绝绝对路径、路径穿越和符号链接；模型不能通过 Tool Input 指定 Project ID。文件与数据库无法用一个 SQLite 事务同时提交，资料流程靠有序写入与补偿处理失败。

## 9. 面向 pi 迁移的现有边界清单

本节列出现有职责与讨论接口，不确定最终 SDK、JSONL Schema、迁移表或实施阶段。替换通用 Agent 机制的方向已经确认，具体方案在本文基线上继续讨论。

| 讨论对象 | 当前代码 | 后续方案需要回答 |
| --- | --- | --- |
| Loop 与模型事件 | ChatService.send、ModelMessageSender、DesktopChatEventStream | 哪些执行职责交给 pi，CLI/Desktop 保留什么稳定门面和事件投影？ |
| Tool 协议与调度 | Tool、Catalog、Runtime、四组业务 Tool | 如何删除重复 dispatcher，保留 Schema、发现语义、版本化证据和项目范围？ |
| 权限与审批 | Runtime 授权、Desktop pending approvals、CLI handler | 固定规则、三选一、迟到响应、取消、最终参数检查由谁拥有？ |
| 上下文与压缩 | ContextBuilder、预算、CompactionService、CLI 输入门 | 通用机制与中文摘要、证据隐私、草稿规则如何分开？ |
| JSONL 会话事实源 | Conversation/Session/Message Repository、历史 FTS、Catalog 恢复 | Conversation 与框架 Session 如何映射，旧 ID、摘要、Tool 配对、搜索和重开如何迁移？ |
| 会话外 SQLite | 项目指令、ModelCall、Source/Chunk/FTS/Embedding | 哪些继续保留，哪些变成可重建投影？会话改 JSONL 不代表删除整个数据库。 |
| Provider 与凭据 | ProviderService、协议适配、安全存储 | 网络协议是否一起交给 pi，配置、超时、能力与逐次审计如何保持？ |
| 作品与资料服务 | DocumentService、MaterialService、CDM、RAG | 如何让框架工具调用这些服务，同时不使领域服务反向依赖框架？ |
| 宿主生命周期 | ProjectService 切换/关闭、Runtime 任务释放与宿主审批释放 | 如何避免双引擎驱动同一会话，如何处理切换与中断中的写入？ |
| 发行与依赖 | package.json、electron.vite.config.ts、打包脚本 | Node 要求、动态加载、Worker 和安装版如何验证？ |

[pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)统一记录目标架构、SDK 接入与验收要求，不代表生产链路已切换。M0 已在根依赖中锁定 pi SDK，验证代码位于 `packages/agent/src/pi-validation`，通过独立脚本运行，未从 agent 公共入口导出。当前 Desktop 仍运行自研 Agent 与 SQLite 会话；验证入口和结果见[开发计划](./DEVELOPMENT_PLAN.md#04-m0-交付记录)。

## 10. 代码现状与旧设计描述的差异

| 旧描述或容易产生的理解 | 本次核对结果 |
| --- | --- |
| 全部业务已集中 | M1 已集中项目、文档、资料和检索用例；旧 Chat/Conversation 和 Provider 暂留原模块，待后续替换。 |
| Desktop 模型已使用 RAG Tool | 当前没有注入 MaterialService，CLI 已接入。 |
| ChatService 自动完成压缩闭环 | Core 提供能力，自动触发/提交门主要在 CLI，Desktop 未接线。 |
| Exact、FTS、Vector 并行 | 当前顺序执行。 |
| 创建 Conversation 就创建 Session | Repository 只建 Conversation，初始 Session 在 ChatService.send 创建/取得。 |
| 切换项目前始终先关闭旧项目 | 先完成候选初始化和状态保存，再发布替换并释放旧资源。 |
| Catalog 缓存所有 JSON Schema | 目录持有 Tool 实例；当前取定义时调用 z.toJSONSchema，不能宣称已有完整定义缓存。 |
| 节点编辑、Draft、版本属于当前 v0.3 | PRD/专题有旧口径，开发计划将其放到 v0.4，且后续计划现已暂停。 |
| SQLite 全部可重建 | 会话、指令、审计不可由资料重建，JSONL 尚未成为事实源。 |
| UI 草稿发送失败或退出必定恢复 | 草稿只在 Renderer 内存；ChatPanel 发送时清空，错误分支未显式恢复已提交文本。 |
| 进入设置会保留同一个聊天实例 | FeatureArea 条件渲染 SettingsWorkspace，卸载 CreativeWorkspace/ChatPanel；返回后会话内存与未发送草稿不由父层恢复，文档标签状态仍保留。 |

这些是现状说明，不是本轮修复清单，也不自动恢复原计划。后续先讨论 pi 职责和会话数据，再决定保留、替换与另行修复的行为。

## 11. 工程边界与实现约束

本节约束具体工程实现，不承担长期开发原则或版本排期。模块与源码映射以第 2～3 节为准，pi 目标职责以[已通过的目标架构](./PI_AGENT_MIGRATION_DESIGN.md#2-目标架构)为准，不把当前自研 Agent 或 Provider 包固定为未来架构。

- 使用 TypeScript 和 Node.js 构建模块化单体；Core 不依赖 Electron、React、DOM 或浏览器存储。底层 package 不反向依赖 apps 或 UI。
- 当前 CLI 与 Desktop 通过宿主装配使用 Core/Application Service；Renderer 不复制项目、数据库、RAG 或模型调用逻辑。后续 CLI 废弃按开发计划执行，不要求继续双端接入。
- CDM、领域 JSON 和导入原始资料是目标可移植事实源；当前 Markdown/TXT 作品在明确的 CDM 过渡方案实施前按现状保存，不能静默改写。事实源和缓存的当前清单见第 8 节。
- SQLite 保存索引、向量、资料投影、任务状态及部分不可重建运行记录，不能把整个数据库当作可删除缓存；作品和资料不得只有 SQLite BLOB 副本。
- 索引损坏、Embedding 失败和应用中断不得损坏原始作品，派生缓存必须可重建。
- 项目资料库完全隔离，禁止跨项目检索；个人资料只有经过显式链接才能被项目使用。
- 项目内资源访问必须解析并校验真实路径边界，防止路径穿越。显式选择的外部导入来源经导入边界读取，不授予工具任意外部文件访问。
- 应用参数、项目文件、模型输出和 IPC 等外部输入边界使用 Zod 或等价显式 Schema 校验；Provider 不得静默切换模型或供应商。
- 远程模型只接收当前任务选出的证据，不默认上传整个项目。凭据规则见[配置设计](./SOFTWARE_CONFIGURATION_DESIGN.md)，工具与保存规则见[Tool Call 设计](./TOOL_CALL_DESIGN.md)。

现有包职责中 cdm 为协议、document-ingestion 为解析切片、project 为项目/文档服务、database 为 SQLite/Repository、material 为资料服务、rag 为检索与模型适配、agent 为自研运行、model-providers 为当前模型接入，config/contracts 为共享支持。versioning/diff 属于未实施的原 v0.4 计划，不因目录规划成为本次迁移交付项。
