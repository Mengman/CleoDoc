# CleoDoc 架构总览与技术设计索引

CleoDoc 是模块化单体，按六边形架构组织项目业务、端口和技术适配器。`project` 拥有业务用例与生命周期；专业模块提供领域能力；Desktop 和 Agent 工具通过统一用例操作项目。

## 架构概览

下面表示运行时调用关系。核心业务通过端口接入具体数据库、Agent 和平台能力；组合根负责注入实现。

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

pi-coding-agent 提供 Agent Loop、模型协议、原生 Session/JSONL、工具调度与压缩。CleoDoc 提供项目业务、领域工具、授权策略、配置与安全凭据、文档、资料、本地 RAG 和 UI。当前入口仅为 Desktop。

## 专题索引

首次阅读可先看本页总览和业务切片，再按领域进入专题。设计中的源码链接指向实际实现；尚未实现的协议单独标明。

### 运行与业务接入

| 文档 | 负责说明 |
| --- | --- |
| [对话运行与 Desktop 接入](./CHAT_RUNTIME_DESIGN.md) | Desktop/IPC、项目用例、原生 Session 对象、并发回收、配置更新、审批、压缩与历史 |
| [工具与授权](./TOOL_CALL_DESIGN.md) | 工具清单、参数边界、授权类图/流程、缓存与文件版本保护 |
| [Web 工具](./PI_WEB_ACCESS_DESIGN.md) | pi-web-access 三工具、配置、网络范围、结果归属与缓存 |

### 项目数据与资料处理

| 文档 | 负责说明 |
| --- | --- |
| [项目存储与数据库](./DATABASE_DESIGN.md) | 项目格式、资料事实源、派生表、JSONL、指令、项目锁与恢复 |
| [资料解析与切片](./DOCUMENT_PARSING_AND_CHUNKING_DESIGN.md) | TXT/Markdown、临时 CDM、Tokenizer 切片与原文定位 |
| [本地 RAG 与索引](./LOCAL_RAG_INGESTION_DESIGN.md) | FTS、GGUF Embedding、sqlite-vec、融合排序、预算与重建 |
| [软件配置](./SOFTWARE_CONFIGURATION_DESIGN.md) | YAML 覆盖、系统指令选择、模型目录、安全凭据与生效规则 |

### 界面与文档协议

| 文档 | 负责说明 | 实现边界 |
| --- | --- | --- |
| [桌面 UI 结构](./DESKTOP_UI_STRUCTURE_DESIGN.md) | 导航、共享工作区、主题、状态与导入历史 | 当前结构 |
| [CDM](./CDM_DOCUMENT_FORMAT_DESIGN.md) | 统一文档语义、Node ID、Schema 与引用 | 最小 Core 已实现；正式 v1 与作品迁移待完成 |
| [文档处理](./文档处理设计.md) | 节点编辑、Draft、安全应用与精确统计 | 后续协议，实施前重新评审 |

产品目标见 [PRD](../PRD.md)，未完成范围见 [待办](../DEVELOPMENT_PLAN.md)，验证方式与发布门见 [发行验收](../RELEASE_VALIDATION.md)。

## project 内部业务切片

```mermaid
flowchart TB
    entry["Desktop / 项目工具"] --> project["project 统一业务入口"]
    project --> lifecycle["ProjectService / ProjectRuntime：项目生命周期"]
    project --> documents["DocumentService：正文读取与保存"]
    project --> materials["MaterialService：资料与索引编排"]
    project --> sessions["ChatService：Session 业务用例"]
```

业务切片对应现有服务类，不要求建立平行的框架或目录模型。`ProjectRuntime` 持有已打开项目的服务与任务，资料导入和索引编排由 `MaterialService` 负责。

## 资料处理

```mermaid
flowchart LR
    input["project 校验来源与资料规则"] --> parse["document-ingestion 解析与切片"]
    parse --> facts["安全提交资料原件与元数据"]
    facts --> index["database 更新 Chunk / FTS"]
    index --> embed["rag 生成本地 Embedding"]
    embed --> publish["核对来源版本，更新索引状态"]
```

资料原件与元数据提交后才更新派生索引。索引失败保留事实源，允许重新建立 Chunk、FTS 和向量。

## 事件与状态

```mermaid
sequenceDiagram
    participant U as Desktop
    participant P as project 用例
    participant C as 专业能力或 pi
    U->>P: 业务请求
    P->>C: 调用能力，传取消与进度
    C-->>P: 原生事件或处理进度
    P-->>U: 带项目、会话或请求作用域的状态通知
    C-->>P: 实际执行结果
    P-->>U: 同一操作的最终结果
```

流事件、审批和导入快照用于展示当前状态；最终结果及文件事实源用于确认操作是否完成。项目切换后拒绝旧作用域的事件和迟到批准，恢复历史不重放工具。

## 模块与实际代码

| 模块                     | 当前职责与源码                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop                  | Electron Main 负责装配技术适配器，Preload 暴露固定 IPC，React Renderer 展示状态。项目入口：[desktop-project-runtime.ts](../../apps/desktop/src/main/desktop-project-runtime.ts)。                                                                                                                                                                                                                                                                                                                                                  |
| project                  | [ProjectService](../../packages/project/src/project-service.ts) 负责创建、打开、切换、关闭与显式数据库恢复；[ProjectRuntime](../../packages/project/src/project-runtime.ts) 持有已打开项目、任务取消和资源生命周期。                                                                                                                                                                                                                                                                                                                            |
| project 内部用例         | [MaterialService](../../packages/project/src/material-service.ts) 集中导入、删除、改名、查询与索引编排；[DocumentService](../../packages/project/src/document-service.ts) 处理正文文件；[ProjectInstructions](../../packages/project/src/project-instructions.ts) 管理单份当前项目指令；[ChatService](../../packages/project/src/chat-service.ts) 集中 Session、发送、压缩、取消与指令刷新业务。                                                                                                                                                      |
| agent                    | [PiSessions](../../packages/agent/src/pi-sessions.ts) 使用 pi SessionManager 管理原生身份、标题、归属、发现和恢复；[session-validation.ts](../../packages/agent/src/session-validation.ts) 严格预检 JSONL；[session-resources.ts](../../packages/agent/src/session-resources.ts) 提供原生受控资源加载器。[PiSessions](../../packages/agent/src/pi-sessions.ts) 与 [createConfiguredAgentSession](../../packages/agent/src/configured-agent-session.ts) 接入模型、受控工具和原生压缩；[session-history](../../packages/agent/src/session-history.ts) 投影当前分支的完整历史。一个 Map 管理每条 Session 的原生对象与运行状态，允许跨 Session 并行；没有新的自研 Loop。 |
| agent-tools              | [集中工具入口](../../packages/agent-tools/src/index.ts) 提供原生文件与 RAG 定义；授权在最终 execute 入口执行，使用应用内批准缓存；业务调用 project。                                                                                                                                                                                                                                                                                                                                                                                         |
| material                 | 资料规则、文件解码、Tokenizer/Embedding 索引能力；[createMaterialCapabilities](../../packages/material/src/material-capabilities.ts) 装配数据库与 RAG 适配器，供 project 注入使用。                                                                                                                                                                                                                                                                                                                                                          |
| database                 | [ProjectDatabase](../../packages/database/src/project-database.ts) 绑定项目 ID，管理短事务、一致性备份和完整性检查；独立 SQLite 连接持有项目写锁；Repositories 只访问资料派生投影。                                                                                                                                                                                                                                                                                                                                                          |
| document-ingestion / cdm | TXT、Markdown 解析与切片；CDM 是临时文档表达协议，尚未迁移作品事实格式。                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| rag                      | 本地 GGUF 模型、Embedding Worker、混合排序、去重和证据预算；database 提供 FTS5 与 sqlite-vec。                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| config                   | 软件 YAML、主题、凭据配置及系统指令文件选择；安装默认 system.md 与用户替代文件分离。                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| contracts / filesystem   | 公共 Schema、类型、稳定错误；共享路径边界与原子文件保存。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

project 的生产源码不依赖 Electron、具体数据库或 pi SDK。Desktop 通过 ProjectService 的端口注入存储、写锁、资料适配与宿主服务。PiSessions 属于 agent 技术适配器，直接使用原生 SessionManager 并复用 AgentSession；项目文件检查由 session-files.ts 函数提供。它在宿主服务中装配，随项目取消和关闭；业务 Chat/Session 用例归属 project。

## 运行链路

创建项目先初始化目录、数据库和空项目指令，最后提交 .cleo/project.json，避免把未完成创建当作可打开的项目。

打开时先核验新项目清单和指令，规范化真实根目录，再持有独占写锁，校验资料事实，打开数据库并同步派生投影，最后装配宿主服务。候选项目准备失败时释放其资源，当前项目保持不变。关闭时立即取消任务；原生 Session 响应项目取消而中止运行，等待任务和 SDK 空闲后，依次关闭宿主、资料服务、指令写入与业务数据库，最后释放锁。

资料导入由 MaterialService 解析和切片，再安全保存正文与元数据。元数据提交是资料事实成立的边界；之后索引失败报告“资料已保存但索引未完成”，保留原件供重建。正常检索不写审计。资料事实 Hash 不符、路径越界或归属不符时拒绝操作。

Session 恢复只接受 ID，从当前项目 sessions 目录解析文件。严格 UTF-8、JSON 行、版本、条目和树引用、唯一归属标记先通过校验，再调用原生 open，并传入当前项目 cwdOverride。恢复不会自动执行 prompt 或重放工具。分支历史与压缩后的模型上下文分别使用原生接口读取。

## 事实源与运行数据

| 数据       | 唯一事实源                                                           |
| ---------- | -------------------------------------------------------------------- |
| 项目身份   | .cleo/project.json，format=cleodoc-project、schemaVersion=2          |
| 正文       | manuscript 下 Markdown/TXT                                           |
| 资料       | materials 原文与 sources/metadata 元数据                             |
| 对话与压缩 | .cleo/sessions 下 pi 原生 JSONL，无独立 Conversation 或 SQL 消息副本 |
| 项目指令   | .cleo/INSTRUCTIONS.md，仅当前内容                                    |
| 系统指令   | 安装 system.md，或软件配置明确选择的用户完整替代文件                 |
| 派生索引   | .cleo/project.sqlite，数据库基线 v1；可显式重建                      |
| 运行状态   | 项目任务、导入历史、流式状态、授权缓存仅内存                         |

数据库普通表只有 database_meta、material_sources、material_chunks、embedding_models、chunk_embeddings，另有 material_chunk_fts。旧项目和旧数据库不升级、不转换、不删除。新基线正式发布后的变化仍须提供前向 migration。

完整字段与故障规则见 [数据库与项目存储设计](./DATABASE_DESIGN.md)；未完成事项见 [开发计划](../DEVELOPMENT_PLAN.md)。自动验证覆盖真实 SQLite、pi SDK 和发行包中的 GGUF；真实远程模型与安装版人工验收见 [发行验收](../RELEASE_VALIDATION.md)。

对话装配、运行流程、事件与 UI 状态见 [对话运行设计](./CHAT_RUNTIME_DESIGN.md)。

## Web 能力

`agent-tools/web-access.ts` 装饰上游原生扩展工厂，筛选 `web_search`、`fetch_content`、`get_search_content` 并复用项目执行边界。`agent/project-agent.ts::openProjectAgent` 统一加载插件、创建项目工具并打开 `PiSessions`；Desktop 只提供配置和平台回调。`PiSessions` 通过原生 ResourceLoader 加载并管理每个 Session 的扩展生命周期；搜索、HTTP 与缓存由插件实现。源码职责、隔离与验证见 [Web 工具接入](./PI_WEB_ACCESS_DESIGN.md)。
