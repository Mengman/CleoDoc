# CleoDoc pi Agent 迁移设计

> 日期：2026-10-21。状态：目标架构与第 6 节授权流程已确认；M0～M4 已提交，M5 Desktop 接入已实现、待检查；真实模型/GGUF 待验收。
>
> 本文统一维护迁移范围、架构、Session、工具授权和阶段验收。当前实现见[技术架构](./TECHNICAL_ARCHITECTURE.md)，任务状态见[开发计划](./DEVELOPMENT_PLAN.md)。接口工作命名和存储字段在相应阶段落实，不视为已发布能力。

## 1. 范围与分工

CleoDoc 是本地优先的中文小说 AI 主笔。迁移旨在复用通用 Agent 能力，让项目代码集中于作品、资料、本地 RAG 和桌面体验。

| pi 负责                                               | CleoDoc 负责                               |
| ----------------------------------------------------- | ------------------------------------------ |
| Agent Loop、原生工具调度、流式输出与取消机制          | 项目业务用例、主笔指令、业务错误与运行限制 |
| AgentSession、SessionManager、JSONL、上下文重建和压缩 | 项目资源边界、摘要输入规则、历史与 UI 投影 |
| ModelRuntime / pi-ai 的模型协议接入                   | 用户模型选择、软件配置、系统安全凭据       |
| ToolDefinition、执行前 hook、阻止和交互接入点         | 领域工具、授权标记、消息模板和用户批准范围 |

本次只面向 Desktop，最终删除 CLI 和自研 model-providers。使用 pi-coding-agent SDK，不在 agent-core 上另建 Session 或工具执行引擎。

不兼容旧项目，不做旧消息转换、双写或永久兼容开关；旧项目被明确拒绝，不自动改写或删除。作品继续使用当前 Markdown/TXT，保留已有资料原件、CDM 解析能力和本地 RAG。编辑器、Draft、Git、Diff、工作流引擎、插件市场及新格式导入不在本次范围。

验收闭环：创建项目 → 导入资料与索引 → 对话 → 文档/RAG 工具 → 授权保存 → 退出重开继续对话。M6 已直接接入 pi-web-access 的三个 Web 工具，使用 Exa 公共 MCP 与 HTTP；接入和检查方式见 [Web 工具接入](./PI_WEB_ACCESS_DESIGN.md)。

## 2. 目标架构

采用模块化单体和六边形架构：project 拥有业务用例，专业模块提供能力，Desktop 与项目工具使用同一业务入口。独立 Web 工具不必经过 project。

下图表示业务调用与外部能力依赖；具体实现由 Desktop Main 装配注入，不表示 project 导入适配器实现。

```mermaid
flowchart TB
    desktop["Desktop：UI 与 IPC"] --> project["project：业务用例与生命周期"]
    tools["agent-tools：工具与授权"] --> project
    tools --> web["独立 Web 搜索与访问"]
    project --> domain["专业能力：material / cdm / document-ingestion / rag"]
    project --> ports["外部能力接口"]
    ports --> agent["agent：pi SDK / 模型协议 / JSONL"]
    ports --> storage["database / 文件适配 / 本地模型"]
    agent -->|"工具调用入口"| tools
```

### 2.1 模块改造

| 模块                       | 保留或改造                                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- |
| apps/desktop               | Renderer 展示 DTO；Main 装配、IPC、窗口/对话框和凭据桥接。业务编排上移 project。                               |
| project                    | 创建/打开/关闭项目，文档、资料、检索、Session 和指令用例；拥有当前项目运行作用域。                             |
| agent                      | 管理原生 Session 与并发运行，接模型配置、主笔指令和 SDK 事件；替换旧 ChatService 的 Loop/存储机制。            |
| agent-tools                | 集中接入 pi 内置工具与自有工具、授权实现和 Web 工具，使用 pi 原生定义。                                        |
| 文件基础能力               | 共享 filesystem 提供 safe-path/atomic-file；项目统一配置工作路径，适配器执行安全读写。M1 已落实为独立包。      |
| material                   | 保留资料身份、元数据与内容规则；完整导入/删除/索引用例移至 project，工具定义移至 agent-tools。                 |
| document-ingestion / cdm   | 保留解析、切片和协议；接收数据及注入 Tokenizer，不访问 SQLite、项目目录或 SDK。                                |
| rag                        | 保留融合、去重、预算和本地 Embedding；算法与 GGUF/Worker 适配按职责隔离。                                      |
| database                   | 只保留可重建的资料索引、数据库归属信息及存储适配；删除旧消息、Session、压缩、模型调用审计表和相关 Repository。 |
| config / contracts         | 保留配置、跨模块 DTO、Schema、错误；删除仅服务旧 Loop 的类型，不向 Renderer 暴露 SDK 对象。                    |
| model-providers / apps/cli | M5 后按用户批准已删除；模型接入使用 pi，必要配置与安全凭据由 config/Desktop 提供。                                                  |

project 不依赖 Electron、React、具体 pi SDK、node:sqlite 或 GGUF 运行库。只为真实外部依赖定义接口；不为每个函数增加转发层或 DI 框架。

M1 已下沉共享文件能力，project 调用 material 注入的资料/索引能力，删除 `material → project` 的生产依赖。专业模块不反向依赖 apps；数据库和工具不成为另一套业务入口。

## 3. project 的业务组织

按用例组织垂直切片，不强制 Controller → Service → Repository 模板。ProjectService 统一组织创建、打开和关闭，open 返回 ProjectRuntime；后者持有本次打开的服务与运行状态，负责任务和资源释放。Desktop 注入技术依赖与窗口状态回调，不编排核心项目生命周期。

```mermaid
flowchart TB
    entry["Desktop / 项目工具"] --> project["project 统一业务入口"]
    project --> lifecycle["lifecycle：创建、打开、关闭"]
    project --> documents["documents：读取、创建、修改"]
    project --> materials["materials：导入、删除、检索、索引"]
    project --> sessions["sessions：原生会话、发送、取消、压缩、指令"]
```

业务 Chat/Session 服务属于 project，负责项目归属、指令选择和用例结果；agent 只实现 SDK 运行能力。删除旧 Conversation 分段语义，不能把整个旧 ChatService 搬到 project。

### 3.1 资料处理

```mermaid
flowchart LR
    input["project 校验来源与资料规则"] --> parse["document-ingestion 解析与切片"]
    parse --> facts["安全提交资料原件与元数据"]
    facts --> index["database 更新 Chunk / FTS"]
    index --> embed["rag 生成本地 Embedding"]
    embed --> publish["核对来源版本，更新索引状态"]
```

解析在内存进行，不修改导入源文件；耗时解析、模型调用和 Embedding 不放在数据库写事务中。资料事实源提交成功而索引失败时，保留原件并标记待重建，不能报告为“文件未保存”。

修改仅更新受影响 Chunk；异步结果提交前核对来源版本。删除资料清理关联索引。检索通过 project 用例调用专业能力，不能把 Repository 直接交给 Agent；普通检索不写审计，实际发给模型的证据由 Tool Result 还原。

## 4. pi SDK 接入

### 4.1 宿主配置

由 Main 组合根提供受控的 SessionManager、SettingsManager、ModelRuntime 和 ResourceLoader，再创建 AgentSession。使用公开 API，不依赖 pi 仓库私有路径或生产环境本地源码引用。

| 接入点                              | 要求                                                                                                                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| createAgentSession / bindExtensions | 显式设置工作目录、会话目录、模型、工具和扩展；必需资源加载失败则宿主创建失败。                                                                      |
| ResourceLoader                      | 显式选择安装默认 system.md 或用户自定义系统文件，再装配当前项目 INSTRUCTIONS.md 和受信扩展；关闭任意项目/全局脚本、skills、编程指令和包的自动发现。 |
| ModelRuntime / pi-ai                | 替换自有模型协议；保留明确模型选择，模型缺失/不可用时报错，不静默 fallback。                                                                        |
| config / 系统凭据                   | 仍是唯一设置与密钥来源；不生成第二份 pi 明文 auth/config，不回传密钥给 Renderer。                                                                   |
| 运行限制                            | 明确轮数、时间、预算、重试与取消；缺少能力时通过原生事件/扩展限制，不另写 Loop。                                                                    |
| Extension UI                        | 只桥接已支持的确认/选择；TUI 组件不能直接变成 React。                                                                                               |

同一项目一次只执行一个模型生成操作，同一 Session 不并发 prompt/compact。命令结束、取消和项目关闭必须等待 SDK 空闲，不只发送 abort。

### 4.2 上下文与工具结果

压缩和上下文重建先完整采用 pi 默认实现，不增加摘要扩展或额外工具结果投影。CleoDoc 提供系统与项目指令，摘要仍是参考记忆，不升级为作品事实。M4 验证原生阈值和溢出恢复，不继承旧“关闭分段再建 Session”的流程。

工具直接使用原生 ToolDefinition、parameters、execute 和 content/details/structuredContent 等结果。保留稳定业务错误和必要版本语义，不强行给内置工具包旧 JSON 外壳。参数默认值、严格校验等业务语义不能因换 Schema 工具而丢失，也不长期维护两份相同 Schema。

嵌套工具走 pi 原生调用与授权链。工具可见/激活不等于权限；Shell、MCP、任意第三方扩展不默认启用。本轮不建设插件平台。

## 5. Session 与数据归属

一个用户可见对话直接使用一个 **pi Session**。只保留原生 sessionId，不再维护 Conversation、conversation.json、ID 映射、旧 Session 序号或压缩摘要继承链。

| 信息                           | 使用方式                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| 身份                           | SessionHeader.id，贯穿业务与 IPC。                                                         |
| 标题                           | pi session_info / setSessionName，不另存标题。                                             |
| 列表与统计                     | 原生 SessionInfo/条目投影，可缓存重建。                                                    |
| 项目归属                       | 当前项目 sessions 目录＋原生 custom 条目中的 projectId；cwd 仅是运行目录，不代替归属检查。 |
| 消息、工具结果、压缩、模型选择 | 原生 JSONL。压缩、取消、模型变化和重启不改变 sessionId。                                   |
| 运行实例                       | AgentSession 可释放/重建，不能把实例重建当成新对话。                                       |

PiSessions 用一个 Map 缓存每条记录的 SessionManager、按需创建的 AgentSession、当前 SessionRunState 和最后使用时间。不同 Session 并行，同一 Session 操作互斥。配置在下一轮通过原生接口更新，不重建缓存；关闭项目时释放全部实例，闲置回收只影响空闲缓存。正文修改由项目 DocumentService 按文件排队并核对版本。具体类图与流程见 [pi 主笔对话运行](./PI_CHAT_RUNTIME_DESIGN.md)。

UI 完整消息历史与模型工作上下文分别投影：不能用压缩后的 buildSessionContext 代替完整聊天记录，也不把其他分支内容拼入当前历史。

空白聊天可只存在于 UI/内存。SDK 可能在首次用户消息时才落盘；不伪造消息或自建空会话清单。显式恢复必须找到当前项目内准确的 Session，缺失/损坏/ID 重复时报告错误，不用最近会话或隐式新建替代。项目移动后从当前目录发现文件，以核验后的根目录恢复运行，不让旧 cwd 过滤掉有效会话。

### 5.1 新项目存储

M2 的格式版本、字段、表结构、Session 校验、指令文件及独占写入方案见[数据库与项目存储设计](./DATABASE_DESIGN.md)。该方案已提交实现 `30b8e48`；生产对话接入属于 M4/M5。

```text
<project>/
  <作品与资料目录>/                 保留当前 Markdown/TXT 事实源
  .cleo/
    <项目清单>                     新格式标识与项目身份
    sessions/*.jsonl               pi 管理的会话、标题、归属条目
    INSTRUCTIONS.md                当前项目指令，UTF-8 纯文本
    project.sqlite                 可重建的资料投影
```

| 数据                     | 归属与恢复                                                                                                                       |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 作品、资料、可移植元数据 | 项目文件，安全提交；派生索引可重建。                                                                                             |
| 会话历史                 | pi JSONL，不保留可写 SQL 消息镜像。                                                                                              |
| 项目指令                 | 每个项目只保留 `.cleo/INSTRUCTIONS.md` 当前纯文本，原子替换，不保存历史、Revision 或版本指针。                                   |
| 默认系统指令             | 安装自带公共资源 system.md，默认不暴露给用户；开发时为 `resources/system.md`，安装后为 `process.resourcesPath/system.md`。       |
| 用户自定义系统指令       | 用户软件配置选择独立文本文件，完整替代默认 system.md；不改写默认文件，不复制到项目。选定文件加载失败时报错，清除选择才恢复默认。 |
| Chunk、FTS、向量         | SQLite 投影，绑定内容和算法版本。                                                                                                |
| 模型身份与用量           | 按 pi 原生记录读取，不保留 ModelCall 审计表或额外持久采集链路。                                                                  |
| 任务进度、现有导入历史   | 按现有运行期语义保留；不新增持久任务中心或把导入历史误列为永久数据库事实。                                                       |
| 设置、主题、凭据         | config 与系统安全存储，不放进项目会话。                                                                                          |

本次数据库直接重构，所有遗留数据库数据均不保留、不转换、不回填。删除旧表、旧 Repository 和历史 Schema 升级链路；新数据库直接创建目标结构，不编写本次变更的 migration。目标字段与版本标识见数据库与项目存储设计。旧项目不作为新版本输入，也不自动删除其磁盘文件。当前新基线为数据库 v1 / 项目格式 v2；新基线正式发布后的 Schema 变化仍遵循前向 migration 原则。

JSONL 追加不等于断电安全。验证首次落盘、尾部半行、内部损坏、磁盘满和进程终止；保留损坏原文件，不静默丢记录。恢复历史不自动续发 prompt 或重放写工具；写入已发生而结果未保存时，按真实/未知提交结果处理。

## 6. 工具与授权

工具定义与接入集中在 agent-tools。项目文件、资料和 RAG 工具调用 project 用例；独立 Web 工具调用网络能力。复用 pi 文件工具时可接其 Operations，但默认文件访问、覆盖行为和 cwd 不是项目沙箱；无法满足业务保存规则时改用自有原生工具定义，不补建 Tool Runtime。

### 6.1 工具提供什么

| 信息/方法                    | 含义                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------- |
| requiresAuthorization        | 开发者决定是否需要授权。项目内读取、查询、普通搜索/公开网页通常不需要，修改需要。 |
| authorizationMessageTemplate | 例如“LLM 请求修改 {path}”，只引用正常业务参数。                                   |
| constructor(args)            | 需要授权时，创建本次独立对象，保存已校验参数；不跨调用复用。                      |
| getAuthKey()                 | 无参，使用已保存 args 返回工具定义的授权范围键。                                  |

这属于 CleoDoc 接入补充，不假设 pi ToolDefinition 已有这些字段。沿用 pi 原生工具名、参数定义和执行能力；必要的业务版本校验补充 expectedContentHash，不增加授权参数，LLM 不提供 message 或 authKey。

模板由 CleoDoc 填充，无需判断模型说明是否真实；getAuthKey 由工具决定，不扫描模板推导缓存字段。例如文件工具选规范路径、资料工具选资料 ID，多动作工具还区分动作。模板应向用户表达相应范围，但展示名称和键不必来自同一字段。

### 6.2 授权对象关系

```mermaid
classDiagram
    direction LR
    class ToolDefinition {
        <<pi>>
        name
        parameters
        execute()
    }
    class ToolAuthorizationExtension {
        <<CleoDoc>>
        args
        constructor(args)
        authorizationMessageTemplate
        getAuthKey() string
    }
    class AuthorizationUI {
        展示模板消息
        本次允许
        本次拒绝
        总是允许
    }
    class ApplicationApprovals {
        工具名与authKey
        有效至程序退出
    }
    ToolDefinition ..> ToolAuthorizationExtension : 需要授权时按本次参数创建
    ToolAuthorizationExtension ..> AuthorizationUI : 公共授权逻辑展示消息
    ToolAuthorizationExtension ..> ApplicationApprovals : 公共授权逻辑使用返回键
```

授权对象只提供本次参数、键和消息；公共逻辑管理询问与缓存。项目工作路径由 project 统一确定，共享文件能力对所有工具实施同一检查，不放进授权对象。批准也不能绕过目录边界或并发版本检查。

### 6.3 已确认的授权流程

```mermaid
flowchart TD
    A["收到 Tool Call，校验业务参数"] --> B{"工具需要授权？"}
    B -->|"否"| E["进入工具执行"]
    B -->|"是"| C["创建本次授权对象<br/>构造函数保存 args"]
    C --> D["调用 getAuthKey()"]
    D --> F{"已有总是允许？"}
    F -->|"是"| E
    F -->|"否"| G["用模板和本次参数生成请求"]
    G --> H{"用户选择"}
    H -->|"本次允许"| E
    H -->|"本次拒绝"| I["阻止调用"]
    H -->|"总是允许"| J["缓存工具名与 authKey"]
    J --> E
    E --> K["通过项目公共资源边界<br/>检查工作路径并执行实际操作"]
```

当前项目隔离范围内按 **工具名＋getAuthKey() 返回值**匹配。只有总是允许写可复用缓存；它跨 Session 有效，程序退出清空，不在重启时恢复。

本次允许只放行当前请求，本次拒绝不产生长期拒绝。总是允许同一文件后，正文变化不再逐次询问；换工具、换文件、换动作或换项目不能误命中。需要授权的工具缺模板或有效键属于接入错误，不能降级为按工具名放行。

pi 提供 tool_call、block/reason、confirm/select 等接入能力，但不自带上述缓存模型。选择等待需响应取消；迟到批准不能批准新请求。pi 扩展可能改参且不自动重校验，最终执行仍须使用已核验参数；目标变化重新检查授权，不能显示第三章却执行第四章。

M3 实际接入、工具清单、版本字段与验收入口见 [工具接入与授权](./TOOL_CALL_DESIGN.md)。

### 6.4 Web 工具

普通 Web 搜索与公开网页读取默认无需询问，包括首次调用、新站点和正常公开重定向；工具开发者提供明确标记，不让模型自报低风险。

搜索服务/凭据在 M6 选择，普通服务 API Key 不等于访问用户登录账户。网络能力负责协议、实际目标/重定向、超时、响应大小和取消，返回来源、状态与截断信息，不自动导入资料或建立索引。明确上传未公开内容、账户访问或远端修改不能混作普通搜索；未支持的能力不开放。

## 7. 项目生命周期、事件与 Desktop

project 创建/打开/关闭项目并持有资源作用域。Main 只负责技术装配；对外部文件、数据库、Agent 和模型依赖使用必要的注入接口，不引入通用容器。

- 单项目只有一个写入宿主；项目切换前处理当前任务并释放旧作用域，不能同时接受两项目写入。初始化部分失败时释放已获取资源。
- 关闭时停止新请求、结束审批等待、取消可取消操作并等待完成，再关闭连接和模型。资料导入继续遵守已有关闭护栏，不新增操作中取消或自动重试。
- 每次打开生成新的 projectRuntimeId；同一项目重开也不能接收上一轮迟到事件。operationId 关联一次用例，sessionId/toolCallId 使用原生身份。
- 应用批准缓存与单项目资源作用域分开：取消旧请求不清空程序内其他有效“总是允许”；按项目归属隔离。

事件用于观察，不驱动隐式业务步骤。项目用例有明确结果，pi 的会话/工具状态不复制为第二套运行状态。

```mermaid
sequenceDiagram
    participant U as Desktop
    participant P as project 用例
    participant C as 专业能力或 pi
    U->>P: 业务请求
    P->>C: 调用能力，传取消与进度
    C-->>P: 原生事件或处理进度
    P-->>U: 带作用域与序号的状态通知
    C-->>P: 实际执行结果
    P-->>U: 同一操作的最终结果
```

Typed IPC 只传经过 Schema 校验的 DTO；Renderer 不访问文件、SQLite、密钥或原始 SDK。订阅后缓冲事件再读取带版本快照，按序回放并去重；流式文本不漏字。取消请求不等于已取消，提交已完成时不能反报未保存。

界面沿用现有区域，必要新增可见元素先明确授权范围；架构图和计划不自动授权增加 UI。

## 8. 实施阶段与验收

下表维护技术阶段与验收边界；可操作的里程碑检查步骤和完成状态统一见[开发计划](./DEVELOPMENT_PLAN.md#02-里程碑交付与检查方式)，不在此维护任务日志。

| 阶段            | 产物                                                                | 验收门                                                                                            |
| --------------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| M0 SDK 验证     | 锁定制品；最小宿主、fake 模型和原生工具                             | prompt/工具/取消/压缩/JSONL 重开可用；默认资源受控；Electron 实际环境可加载。                     |
| M1 业务边界     | 提取共享文件能力，project 切片，消除循环依赖                        | 项目/资料/文档行为不回退，核心不依赖 UI/SDK 实现，无重复服务。                                    |
| M2 新格式       | 直接重构数据库并删除历史升级链路；项目标识、指令与原生 Session 存储 | 旧项目无写入拒绝；新项目可重开、移动、发现；会话不双写，索引可重建，单写与故障恢复有验证。        |
| M3 工具授权     | 原生工具、单次授权对象、模板、getAuthKey()、应用批准缓存            | 低风险零审批；三种选择准确；同范围跨 Session 可用、退出失效；换目标和越界不误放行。               |
| M4 Session/模型 | 主笔资源、模型/凭据桥接、压缩和历史投影                             | 多轮工具及多次压缩后原 sessionId 不变；重开完整历史仍在；证据可还原，无静默模型切换或副作用重放。 |
| M5 Desktop      | 业务入口、Typed IPC、模板请求与事件投影                             | fake 闭环、取消和切换通过；旧请求无效；真实模型人工验证一次。                                     |
| M6 Web          | 实际 fetch/search 服务与配置                                        | 搜索/公开读取无需审批；目标、重定向、大小/超时与离线错误可验证；不泄漏凭据、不隐式写项目。        |
| M7 清理发行     | 删除旧 Loop/Runtime/压缩、Provider、会话表和 CLI 入口               | 无旧生产链或死依赖；完整检查、桌面构建和 Windows 安装闭环通过。                                   |

M1 可先整理不依赖 SDK 的边界；M2 之后推进 M3/M4，二者通过后切换 Desktop。Web 服务未落实时不能把 M6 或整轮迁移标为完成。正式版本号与原计划恢复另行排期。

测试保留现有业务样例；新增只验证新的用户行为与失败路径，不为目录搬迁/转发函数写镜像测试。远程模型用 fake，RAG 用固定样例，网络用可控服务；真实模型、GGUF 和安装验证另记，不能由 fake 替代。每阶段运行 format、lint、typecheck 和相关测试，最终运行完整 test、desktop:build、打包与安装验证。

## 9. 精简与未决事项

本设计不保留以下额外机制：

| 删除/不建设                                                  | 使用方式                                                      |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| Conversation 外壳、旧 Session 兼容投影、数据转换器、消息双写 | 直接使用原生 Session 与 JSONL。                               |
| 自有 Tool Interface/dispatcher、loadedToolVersions 平行状态  | 使用 pi 原生工具与激活机制；确需 Catalog 时仅作原生能力适配。 |
| 多层授权描述对象、LLM 自写请求、SessionGrant、逐次正文许可   | 单次授权对象＋模板＋getAuthKey()，按程序生命周期缓存。        |
| 通用事件总线、命令总线、持久任务/工作流引擎                  | 显式业务调用、有限状态和项目内事件订阅。                      |
| 每个函数一个接口、提前拆多个 RAG/文件包、全套插件 ABI        | 只在真实外部依赖处加接口，按实际规模组织目录。                |

M0 的 SDK 与运行时、M2 的存储、M3 的集中工具、M4 的原生压缩和 M5 的 Desktop 接入已落实。当前保留真实供应商/GGUF、M5 人工检查及安装版验收；M6 搜索服务与配置仍待选定，不提前搭建假实现。

## 10. 调研依据与验证边界

M0 已锁定 npm `@earendil-works/pi-coding-agent@1.3.0`、`@earendil-works/pi-ai@1.3.0` 和 `typebox@1.3.27`，使用公开导出，在 Node 和真实 Electron Main 进程完成验证。入口、证据和环境边界见[开发计划 M0 记录](./DEVELOPMENT_PLAN.md#04-m0-交付记录)。本地 checkout 标记为 `1.1.0`，不参与运行或作为制品保证。

本次验证使用 createAgentSession、ModelRuntime、SettingsManager.inMemory、DefaultResourceLoader 的资源禁用选项、AgentSession.bindExtensions/prompt/abort/waitForIdle/compact，以及 SessionManager.create/open/list 和原生条目。确定需在 M3 增加最终参数与项目路径校验，在 M2 增加原生 open 前的 JSONL 完整性校验；SDK 会跳过坏行并可能修改缺换行的尾部。M0 没有验证安装包，打包与安装验收仍属于 M7。

主要源码参考（旧调研固定 commit，升级须复验）：

- [SDK 入口](https://github.com/earendil-works/pi/blob/4954d760504c11df9b2cbdc040346107b6a8153d/packages/coding-agent/src/core/sdk.ts)：Session 与依赖注入。
- [工具与扩展接口](https://github.com/earendil-works/pi/blob/4954d760504c11df9b2cbdc040346107b6a8153d/packages/coding-agent/src/core/extensions/types.ts)：ToolDefinition、tool_call、UI 接口。
- [SessionManager](https://github.com/earendil-works/pi/blob/4954d760504c11df9b2cbdc040346107b6a8153d/packages/coding-agent/src/core/session-manager.ts)：原生 JSONL、发现与恢复。
- [ResourceLoader](https://github.com/earendil-works/pi/blob/4954d760504c11df9b2cbdc040346107b6a8153d/packages/coding-agent/src/core/resource-loader.ts)：资源选择与扩展装载。

领域细节继续由[数据库](./DATABASE_DESIGN.md)、[资料解析](./DOCUMENT_PARSING_AND_CHUNKING_DESIGN.md)、[本地 RAG](./LOCAL_RAG_INGESTION_DESIGN.md)和[配置设计](./SOFTWARE_CONFIGURATION_DESIGN.md)维护；实现切换时同步，不在此复制字段字典。

M4 的实际源码、配置映射和验证入口见 [pi 主笔对话运行](./PI_CHAT_RUNTIME_DESIGN.md)。

M5 的生产接线与实际窗口验证见 [Desktop 与 pi 对话接入](./DESKTOP_PI_CHAT_DESIGN.md)。
