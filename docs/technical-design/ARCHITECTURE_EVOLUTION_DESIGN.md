# CleoDoc 架构问题诊断与演进设计

> 当前状态：五大架构基础设施改造已作为当前代码库新基线落地（六边形端口反转与工具链守卫、常驻可回收 `EmbeddingWorkerHost` 与只读快查、CDM 节点操作与 `DocumentService` 精准变更事件、声明式 Desktop IPC 与多播活动投影、多槽位安全凭据与多协议路由）。CDM 作品格式迁移、TipTap 编辑器界面、Git 版本历史、多供应商设置界面与多风格主笔界面仍属后续功能阶段，排期以 [开发路线图与待办](../DEVELOPMENT_PLAN.md) 为准。

本文遵循 [开发原则](../../AGENTS.md) 中的设计边界，聚焦当前代码在性能、模块依赖、文档模型、Desktop IPC 与多扩展能力上的真实架构问题，给出不破坏单一事实源与安全边界的渐进式演进方案，并明确每项改造所解决的问题与落地节奏。

## 1. 重构前的历史架构与保留的核心基线

### 1.1 当前模块分层与真实依赖图

```mermaid
flowchart TB
    subgraph Shell["1. 应用宿主与界面层 (apps/desktop)"]
        Renderer["Renderer (React 19 + Tailwind + shadcn/Radix)"]
        Preload["Preload (window.cleodoc + 双端 Zod 校验)"]
        Shared["Shared (desktop-api.ts IPC 契约)"]
        Main["Electron Main (组合根 / IPC / SafeStorage 凭据)"]
        Renderer -->|"contextBridge"| Preload
        Preload --> Shared
        Main --> Shared
    end

    subgraph Adapter["2. Agent 与工具适配层"]
        Agent["packages/agent (PiSessions / 模型注入 / JSONL 预检)"]
        Tools["packages/agent-tools (guardTool / 授权缓存 / 文件+资料+Web 工具)"]
        PiSDK["@earendil-works/pi-coding-agent + pi-web-access"]
        Agent --> Tools
        Agent --> PiSDK
        Tools --> PiSDK
    end

    subgraph Core["3. 项目核心业务层 (packages/project)"]
        PS["ProjectService / ProjectRuntime (生命周期与任务取消)"]
        DS["DocumentService (manuscript 读写队列与 Hash 乐观锁)"]
        MS["MaterialService (资料事实落盘 / 投影同步 / 检索入口)"]
        CS["ChatService / ProjectInstructions (会话互斥与指令快照)"]
        PS --> DS
        PS --> MS
        PS --> CS
    end

    subgraph Infra["4. 领域能力、存储与基础协议层"]
        Mat["packages/material (解码 / MaterialIndexer / Tokenizer 池)"]
        Ingest["packages/document-ingestion (TXT/MD 解析与结构切片)"]
        CDM["packages/cdm (严格 XML / draft-1 Schema / Node ID)"]
        RAG["packages/rag (node-llama-cpp GGUF / Worker / RRF 混合排序)"]
        DB["packages/database (node:sqlite / FTS5 / sqlite-vec / 独立写锁)"]
        Cfg["packages/config (YAML 覆盖链 / state.yaml / 系统指令)"]
        FS["packages/filesystem (路径防越界 / 原子写入)"]
        Contracts["packages/contracts (公共类型 / Schema / AppError)"]
    end

    Main --> PS
    Main --> Agent
    Main --> Cfg
    Main --> DB
    Main --> Mat
    Main --> RAG

    Tools --> PS
    Tools --> Cfg
    Agent --> Cfg

    MS -.->|"越界深层相对导入 (问题 2)"| Mat
    MS --> Ingest
    Mat --> Ingest
    Mat --> DB
    Mat --> RAG
    Ingest --> CDM
    DB --> FS
    PS --> FS
    FS --> Contracts
    DB --> Contracts
    RAG --> Contracts
    Cfg --> Contracts
```

### 1.2 当前多进程运行与数据事实源拓扑图

```mermaid
flowchart LR
    subgraph RendererProc["Renderer 进程 (Sandbox / 无 Node)"]
        UI["CreativeWorkspace (共享 DocumentWorkspace + ChatPanel) / Settings"]
    end

    subgraph MainProc["Electron Main 主进程"]
        IPC["desktop-ipc + desktop-chat-ipc (窗口身份与 Schema 校验)"]
        DPR["DesktopProjectRuntime + DesktopChatService"]
        CoreSvc["ProjectRuntime (DocumentService / MaterialService / ChatService)"]
        PiRun["PiSessions (SessionManager + AgentSession 缓存与闲置回收)"]
        SQLiteSync["ProjectDatabase (同步 DatabaseSync) + TokenizerPool + 主线程 embedQuery"]
        IPC --> DPR --> CoreSvc
        CoreSvc --> PiRun
        CoreSvc --> SQLiteSync
    end

    subgraph WorkerProc["Worker Thread (按次临时线程)"]
        EmbWorker["embedding-worker.ts (node-llama-cpp 批量向量推理)"]
    end

    subgraph Storage["本地磁盘与系统安全存储"]
        SysStore["OS SafeStorage (credentials/openai-compatible.bin) + config/state.yaml"]
        Facts["项目事实源 (.cleo/project.json, manuscript, materials, sources/metadata, INSTRUCTIONS.md)"]
        Sessions[".cleo/sessions/*.jsonl (pi 原生会话与压缩历史)"]
        Derived[".cleo/project.sqlite (5表+FTS5可重建索引) + write-lock.sqlite (排他写锁)"]
    end

    subgraph Remote["外部网络 (仅按需最小数据)"]
        LLM["OpenAI-compatible LLM API"]
        Web["Exa 公共 MCP + 公开 HTTP 网页"]
    end

    UI <-->|"Typed IPC"| IPC
    MainProc <-->|"postMessage 分批 Chunk"| EmbWorker
    MainProc <--> SysStore
    CoreSvc <--> Facts
    PiRun <--> Sessions
    SQLiteSync <--> Derived
    PiRun <-->|"流式推理 (内存注入 Key)"| LLM
    PiRun <-->|"只读搜索/抓取"| Web
```

### 1.3 演进中必须保留的四项架构基线

1. **单一事实源与零双写**：SQLite（`.cleo/project.sqlite`）仅存 5 张普通表和 1 张 FTS5 资料派生表，不存会话、消息或正文副本；独立 `.cleo/write-lock.sqlite` 持有跨进程排他锁；只读/临时副本数据库预检保证对旧格式项目零字节改写。
2. **工具执行与授权安全边界**：[guard-tool.ts](../../packages/agent-tools/src/guard-tool.ts) 在原生 hook 之后二次校验参数并用 `structuredClone + Object.freeze` 冻结执行快照，[tool-authorization.ts](../../packages/agent-tools/src/tool-authorization.ts) 按 `projectId + toolName + authKey` 管理内存授权缓存。
3. **原子写入与乐观并发**：[DocumentService](../../packages/project/src/document-service.ts) 按规范化路径串行排队写入，并在原子替换前二次核对 `expectedContentHash`。
4. **原生 Session 生命周期与凭据隔离**：[PiSessions](../../packages/agent/src/pi-sessions.ts) 支持多 Session 并行、30 分钟闲置回收、下一轮边界配置同步与 API Key 仅内存注入。

## 2. 重构前存在的五大架构问题（已清理）

### 2.1 问题一：本地 RAG 与资料链路的主线程阻塞、重复全盘扫描与 GGUF 反复冷加载

1. **查询向量在 Electron Main 主线程逐次冷加载与销毁 GGUF**：
   - 在 [desktop-material-service-options.ts](../../apps/desktop/src/main/desktop-material-service-options.ts) 中，`embedQuery` 未通过 Worker 执行，而是直接在 Main 主线程每次调用 `NodeLlamaCppEmbeddingRuntime.open()`（[node-llama-cpp-embedding.ts](../../packages/rag/src/node-llama-cpp-embedding.ts)）执行 `getLlama`、`loadModel` 与 `createEmbeddingContext`，算完单条查询向量后立即 `dispose()`。
   - 同时，导入批量向量化在 [embedding-worker-task.ts](../../packages/rag/src/embedding-worker-task.ts) 中按次新建并终止 `Worker`，而 [material-tokenizers.ts](../../packages/material/src/material-tokenizers.ts) 又在 Main 进程常驻另一份 `vocabOnly` 模型实例。这既违背了“CPU 密集的本地 Embedding 在 Worker 运行”的架构约束，又阻塞主进程 IPC 事件循环并造成模型重复加载抖动。
2. **只读查询触发多轮全项目资料读盘、SHA-256 重算与 SQLite 写事务**：
   - 在 [material-service.ts](../../packages/project/src/material-service.ts) 中，`list()`、`get()`、`readByTitle()`、`getIndexStatus()`、`searchHybrid()`、`embedIndex()` 均无条件调用 `synchronizeProjection()`。
   - `synchronizeProjection()` 每次遍历 `sources/metadata/*.json`、读取 `materials/` 下**全部资料原文**并重算 SHA-256，随后调用 [MaterialRepository.synchronize()](../../packages/database/src/material-repository.ts) 开启 `BEGIN IMMEDIATE` 同步写事务，将全表 `title` 临时改名再逐行重写（配合 `PRAGMA synchronous = FULL` 触发落盘同步）。
   - 一次普通的 `search_materials` 工具调用依次经过 `readSourceSnapshot()`（内含 `list()` 与 `getIndexStatus()`）和 `searchHybrid()`，**单次只读检索即触发 3 轮全盘资料读取、3 轮全量 SHA-256 计算和至少 3 次同步 SQLite 写事务**。资料规模增长或后续接入 PDF/EPUB/MOBI 大文件时，检索与界面交互延迟会急剧恶化。

### 2.2 问题二：六边形依赖方向在 `project ↔ material` 失守，且缺乏编译期/Lint 期物理边界守卫

1. **核心业务层反向耦合存储与 RAG 聚合包**：
   - [material-capabilities.ts](../../packages/material/src/material-capabilities.ts) 与 [material-indexer.ts](../../packages/material/src/material-indexer.ts) 直接导入 `packages/database` 与 `packages/rag`；而核心业务包 `packages/project`（[project-service.ts](../../packages/project/src/project-service.ts)、[material-service.ts](../../packages/project/src/material-service.ts)）不仅依赖 `@cleodoc/material`，还通过 `../../material/src/*` 深层相对路径直接导入 `material` 内部 7 个源文件，使 `project` 在模块图上与具体 SQLite/RAG 实现耦合。
   - 同时 796 行的 `MaterialService` 与 347 行的 `MaterialIndexer` 在参数校验、`.cleo/derived/` 调试文件管理与检索编排上职责交叉。
2. **缺乏工具链边界强制，浏览器 DOM 类型全局泄漏至所有后端包**：
   - 根 [tsconfig.json](../../tsconfig.json) 全局配置 `"lib": ["ES2023", "DOM", "DOM.Iterable"]`，使 `packages/*` 与 Electron Main 均可无报错访问 `window`、`document` 等浏览器 DOM 类型（下一阶段引入 TipTap 时极易造成 Core 包误依赖 DOM）。
   - [eslint.config.js](../../eslint.config.js) 缺少跨层 `no-restricted-imports` 约束；多个 `packages/*/package.json` 缺失实际依赖声明，跨包大量使用 `../../../../packages/.../src/...` 绕过包公开入口 `src/index.ts`。

### 2.3 问题三：文档领域模型停留在“物理路径 + 整文件纯文本”，与 CDM v1 / TipTap 协同编辑存在结构断层

1. **`packages/cdm` 尚未接入核心业务层，缺少书籍逻辑结构与轻量目录投影**：
   - [packages/cdm](../../packages/cdm/src/index.ts) 目前仅在 `document-ingestion` 中充当临时切片中间态；[document-service.ts](../../packages/project/src/document-service.ts) 硬编码 `.md`/`.txt` 物理扩展名与整文件文本读写，且 `list()` 为生成摘要列表会 `Promise.all` 读取 `manuscript/` 下全部 `.md` 正文全文（打开项目仅统计 `documentCount` 时也触发全量读盘），尚无 `book.cdm.xml` 卷/章逻辑模型与节点级编辑能力。
2. **文件工具绑死 pi 代码行号/子串替换模型**：
   - [file-tools.ts](../../packages/agent-tools/src/file-tools.ts) 直接包装 pi 面向代码的按行 `read(offset, limit)` 与按子串 `edit(oldText, newText)`，无法直接演进为 CDM 基于稳定 `Node ID + Revision` 的结构化节点操作。
3. **Desktop IPC 丢失文档并发版本令牌**：
   - [desktop-ipc.ts](../../apps/desktop/src/main/desktop-ipc.ts) 的 `readManuscriptDocument` 仅返回 `{ relativePath, content }`，丢弃了 `summary.contentHash`（Revision），Renderer 缺乏检测“用户编辑期间 Agent 或外部已修改同一文档”的并发控制凭证。
4. **前端文档刷新硬编码耦合聊天工具名并全量盲刷所有标签页**：
   - [FeatureArea.tsx](../../apps/desktop/src/renderer/src/components/FeatureArea.tsx) 通过监听聊天事件 `event.type === "tool-end" && ["write", "edit"].includes(event.toolName)` 触发刷新，且命中后循环重读**所有已打开的作品标签页**。接入 CDM 新工具、TipTap 编辑与后续 Git 版本恢复后，该机制既无法识别非 `"write"|"edit"` 来源的文档变化，又会直接冲掉用户在其他已打开章节中未保存的 TipTap 编辑状态。

### 2.4 问题四：Desktop IPC 传输层样板膨胀且混入原生弹窗逻辑，事件缺少统一作用域与多订阅能力

1. **四处重复手写样板与传输层混杂交互弹窗**：
   - 每新增一个 IPC 命令需在 [desktop-api.ts](../../apps/desktop/src/shared/desktop-api.ts)、[preload/index.ts](../../apps/desktop/src/preload/index.ts) 与 [desktop-ipc.ts](../../apps/desktop/src/main/desktop-ipc.ts) 手写四处同构校验代码（`desktop-ipc.ts` 已达 578 行，未复用 [desktop-chat-ipc.ts](../../apps/desktop/src/main/desktop-chat-ipc.ts) 的通用声明式注册模式）。
   - `renameMaterial`、`deleteMaterial` 在 IPC handler 内直接调用阻塞式 `dialog.showMessageBox`，将传输适配与应用内 UI 交互策略绑死。
2. **事件缺少统一 `projectId` 作用域、单槽监听器覆盖与运行态孤岛**：
   - `ManuscriptDocumentsChangedEvent` 未携带 `projectId`；[desktop-project-runtime.ts](../../apps/desktop/src/main/desktop-project-runtime.ts) 的 `onManuscriptDocumentsChanged` 和 `onMaterialImportProgress` 采用单回调变量赋值，新订阅会静默覆盖旧订阅。
   - [ChatPanel.tsx](../../apps/desktop/src/renderer/src/components/creative/ChatPanel.tsx) 将所有会话流式状态与待决授权封闭在组件局部 `useState`，导致底部 `StatusBar` 无法展示对话生成/压缩/Embedding 状态，且渲染层重载后无法重新附着后台运行态。

### 2.5 问题五：配置、安全凭据与模型/Web 适配硬编码为单槽位及进程环境变量副作用

1. **单文件凭据存储**：[desktop-credential-store.ts](../../apps/desktop/src/main/desktop-credential-store.ts) 绑死单一 `credentials/openai-compatible.bin`，`saveApiKey` 忽略 `_providerId`，`readApiKey` 拒绝非 `"openai-compatible"` 供应商。
2. **模型协议与配置合并写死单供应商**：[pi-model.ts](../../packages/agent/src/pi-model.ts) 固定写死 `openai-completions` 协议流，未按供应商能力路由 `@earendil-works/pi-ai` 的多协议实现；[software-config-service.ts](../../packages/config/src/software-config-service.ts) 以扁平点路径表硬编码 `llm.providers.openai-compatible.baseUrl`。
3. **Web 插件依赖全局环境变量初始化**：[web-access.ts](../../packages/agent-tools/src/web-access.ts) 通过改写进程全局 `process.env.PI_CODING_AGENT_DIR` 与 `delete process.env.EXA_API_KEY` 初始化插件，并受限于 ESM 首次动态导入缓存，阻碍路线图阶段 4（多模型供应商、可选搜索提供商与网络代理）和阶段 5（基于 skill 的多风格主笔）的动态配置演进。

## 3. 已落地的新架构基线与扩展边界

### 3.1 目标模块分层与依赖架构图

```mermaid
flowchart TB
    subgraph Shell["1. 应用宿主与界面层 (apps/desktop)"]
        Renderer["Renderer (唯一启用 DOM / 后续接入 TipTap / 共享工作区 / StatusBar)"]
        IPCRegistry["声明式 Typed IPC 契约表 (Preload 与 Main 共用 Schema 包装)"]
        Main["Electron Main 组合根 (多槽位 CredentialStore / DesktopDialogHost / Set 多播总线)"]
        Renderer <--> IPCRegistry <--> Main
    end

    subgraph Adapter["2. 技术适配器层 (单向依赖 Core 与 Contracts)"]
        AgentPkg["packages/agent (PiSessions / 多协议 pi-ai 路由 / Skill 槽位)"]
        ToolsPkg["packages/agent-tools (文件工具 + 资料工具 + Web 扩展 + guardTool)"]
        MatPkg["packages/material (实现 MaterialCapabilities 端口: 索引编排)"]
        DBPkg["packages/database (ProjectDatabase + FTS5 + SqliteVectorIndex + WriteLock)"]
        RAGPkg["packages/rag (常驻且闲置自动卸载的 EmbeddingWorkerHost)"]
        AgentPkg --> ToolsPkg
        MatPkg --> DBPkg
        MatPkg --> RAGPkg
    end

    subgraph Core["3. 纯净核心业务层 (packages/project: 零 DOM / 零 DB / 零 pi / 零 material)"]
        PS["ProjectService / ProjectRuntime (生命周期 + 项目作用域事件总线)"]
        DocSvc["DocumentService (Revision + 轻量计数 + DocumentChangedEvent)"]
        MatSvc["MaterialService (写穿维护 + 只读快速检索 / 读取时哈希核验)"]
        ChatSvc["ChatService / ProjectInstructions"]
        PS --> DocSvc
        PS --> MatSvc
        PS --> ChatSvc
    end

    subgraph Foundation["4. 纯协议与基础层 (严格 ESLint + 分层 tsconfig 守卫)"]
        CDM["packages/cdm (draft-1 Schema / 6 种节点增删改移纯函数 / 确定性序列化)"]
        Ingest["packages/document-ingestion (解析 -> 临时 CDM -> Token 切片)"]
        Cfg["packages/config (多供应商 / 动态覆盖配置 Schema)"]
        FS["packages/filesystem (路径边界与原子写入)"]
        Contracts["packages/contracts (公共契约 + AgentSessions 端口)"]
        Ingest --> CDM
        FS --> Contracts
        Cfg --> Contracts
    end

    Main --> PS
    Main --> AgentPkg
    Main --> MatPkg
    Main --> Cfg
    ToolsPkg --> PS
    DocSvc --> CDM
    MatSvc --> Ingest
    Core --> FS
    Core --> Contracts
    Adapter --> Contracts
```

### 3.2 目标多进程与常驻可回收 Worker 运行拓扑图

```mermaid
flowchart LR
    subgraph RendererProc["Renderer 进程 (唯一 DOM 运行环境)"]
        Reader["共享文档工作区 (后续接入 TipTap 编辑器)"]
        ChatUI["ChatPanel + StatusBar 全局活动摘要"]
    end

    subgraph MainProc["Electron Main 主进程 (无 GGUF 推理阻塞)"]
        IPC["声明式分域 IPC + DesktopDialogHost + Set 多播带 projectId 事件"]
        Core["ProjectRuntime (DocumentService / MaterialService 只读快查 / ChatService)"]
        PiRun["PiSessions (多 Session 并行 / 多协议模型路由)"]
        IPC <--> Core
        Core <--> PiRun
    end

    subgraph WorkerProc["常驻可回收 Embedding Worker (worker_threads)"]
        EmbHost["EmbeddingWorkerHost (统一承载 embedQuery + embedBatch, 闲置超时自动卸载)"]
    end

    RendererProc <-->|"Typed IPC (含 Revision 与精准 DocumentChangedEvent)"| MainProc
    Core <-->|"postMessage (AbortSignal 取消 + 分批读写)"| WorkerProc
```

### 3.3 方案一：六边形依赖反转与编译期/Lint 物理边界守卫

1. **反转 `project → material` 依赖**：将 `MaterialCapabilities`、`MaterialServiceOptions` 及检索/重建结果端口提取至 `packages/contracts`（或 `packages/project` 端口定义），将纯文本解码与标题/格式校验函数迁入纯基础层，使 `packages/project` **零依赖 `packages/material`**；`packages/material` 专职作为组合 `database + rag` 的适配器包，仅由 `apps/desktop/src/main` 注入 `ProjectService`。
2. **拆分 `tsconfig` 编译环境**：根 `tsconfig.json`、`packages/*`、`apps/desktop/src/main` 与 `preload` 使用 `"lib": ["ES2023"]`（彻底移除 `DOM`），仅 `apps/desktop/src/renderer` 启用 `["ES2023", "DOM", "DOM.Iterable"]`。
3. **统一包入口与 ESLint 禁令**：全部内部包统一通过 `@cleodoc/<pkg>` 入口导入并补齐各自 `package.json` 依赖声明；在 [eslint.config.js](../../eslint.config.js) 中增加 `no-restricted-imports` 规则，禁止跨包深层 `../packages/*/src/*` 导入，禁止 `packages/cdm` 和 `packages/project` 导入 `apps/*`、`electron`、`@tiptap/*`、`database`、`rag`、`agent`。

### 3.4 方案二：统一常驻（闲置自动卸载）Embedding Worker Host 与轻量资料投影同步

1. **统一长生命周期 `EmbeddingWorkerHost`**：
   - 在 `packages/rag` 中实现 `EmbeddingWorkerHost`：按需懒启动单个后台 `Worker`，按语言保活 GGUF 模型并**统一承载 `embedQuery` 与 `embedBatch`**，移除每次查询在主线程冷加载/销毁 `NodeLlamaCppEmbeddingRuntime` 的阻塞路径；`MaterialTokenizerPool` 继续仅按需懒加载 `vocabOnly` 分词器以支持同步切片。
   - 参考 `PiSessions` 的闲置回收机制，设置闲置定时器（默认 5 分钟无导入与检索请求则自动 `dispose()` 模型并终止 Worker，下次请求透明唤醒），同时响应项目关闭与应用退出立即清理。
2. **将资料投影同步改为“打开时全量核验 + 写穿维护 + 只读快查”**：
   - `MaterialService.open()` 仍在持锁状态下执行一次完整事实核验与 `synchronizeProjection()`。
   - 应用内的导入、重命名、删除在写穿更新事实源的同时更新 SQLite 投影；`list()`、`listMaterials()`、`getIndexStatus()`、`searchMaterials()`、`readMaterialContext()` **直接执行纯只读 SQLite 查询，不再全盘重读 `materials/*` 或开启 `BEGIN IMMEDIATE` 写事务**。
   - 针对外部程序运行期篡改，`readMaterialSourceContent` 在读取具体资料正文时直接核对 UTF-8 字节长度与 SHA-256，与元数据不符时立即拒绝返回。

### 3.5 方案三：面向 CDM v1 的文档领域服务与精准文档变更事件流

```mermaid
sequenceDiagram
    participant U as Renderer (TipTap 编辑器)
    participant D as DocumentService (串行队列 + Revision 检查)
    participant A as Agent (CDM 节点工具)

    U->>D: 读取文档 -> 返回 CDM + revision R1
    A->>D: 读取文档节点 -> 返回节点 CDM + revision R1
    A->>D: 申请修改节点 (baseRevision: R1, 授权通过)
    D->>D: 校验 R1 一致 -> 执行节点操作并原子落盘 -> 生成 R2
    D-->>U: 广播 DocumentChangedEvent (document, revision: R2, origin: "agent")
    alt 用户当前标签页无未保存编辑
        U->>D: 仅重读该受影响文档 (获取 R2)
    else 用户当前标签页有未保存编辑
        U->>U: 保留本地草稿并提示版本冲突 (禁止静默覆盖)
    end
```

1. **CDM 节点操作纯函数引擎**：在 `packages/cdm` 已落地 `applyCdmNodeOperation`（`insert_before`、`insert_after`、`replace_content`、`delete`、`move_before`、`move_after`），自动分配缺失 Node ID 并执行 Schema 校验；正式 CDM v1 Schema 与 `book.cdm.xml` 结构在阶段 1 细化接入。
2. **升级 `DocumentService`**：提供轻量计数查询 `countReadableDocuments()`（不再为统计 `documentCount` 读取全部正文全文），统一管理文档 `Revision` 并发令牌，并在每次原子提交或删除后发出带作用域的 `DocumentChangedEvent { projectId, relativePath, revision, origin: "editor" | "agent" | "system" }`。
3. **精准刷新与后续扩展挂载点**：Desktop 文档 IPC 已显式透传 `revision`；`FeatureArea.tsx` 已改由订阅 `DocumentChangedEvent` 仅刷新匹配 `relativePath` 的标签页。阶段 1 的 TipTap 脏草稿冲突提示与阶段 3 的无感 Git 版本管理将直接挂载到该 `Revision` 与提交边界上，不侵入 UI 或 Agent 工具。

### 3.6 方案四：声明式 Typed IPC 契约表与多订阅项目活动投影

1. **声明式 IPC 契约表与领域拆分**：在 `apps/desktop/src/shared/` 建立统一的 `desktop-ipc-contracts.ts` 契约定义，使 `preload` 与 `main` 共用通用 `register/invoke` 包装器，按 `project`、`document`、`material`、`chat`、`settings` 拆解原 `desktop-ipc.ts`。
2. **原生弹窗端口解耦**：通过 `DesktopDialogHost` 在 Main 中封装系统文件选择器、资料删除确认与错误弹窗，保持传输注册层与原生弹窗实现解耦，同时遵守已确认的桌面交互规则。
3. **统一 `projectId` 作用域与 `Set` 多播投影**：`DesktopProjectRuntime` 事件监听器全部改为 `Set<Listener>`；所有跨进程事件强制携带 `projectId`；Main 侧发布轻量的项目运行活动摘要，使底部 `StatusBar` 与工作区共享一致的活动状态源。

### 3.7 方案五：多槽位安全凭据、多协议模型分发与解耦的插件配置

1. **多槽位凭据存储**：`DesktopCredentialStore` 已从单一路径改为目录管理（`credentials/<providerId>.bin`），在 OS `safeStorage` 保护下支持多 LLM 供应商与搜索服务 API Key 隔离存储。
2. **结构化配置与多协议路由**：[software-config-service.ts](../../packages/config/src/software-config-service.ts) 已支持多供应商 `baseUrl`/`api` 动态覆盖校验；[pi-model.ts](../../packages/agent/src/pi-model.ts) 已支持按 `provider.api` 路由至 `@earendil-works/pi-ai` 对应协议流实现（`openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`）；[session-resources.ts](../../packages/agent/src/session-resources.ts) 已预留受控的 `instructions.skills` 注入槽位（保持关闭外部自动发现）。
3. **后续配置界面与 Web 扩展**：阶段 4–5 接入代理配置、多供应商设置界面、可选搜索提供商（替代 `process.env` 全局初始化）与主笔风格切换界面时，将直接复用上述多槽位凭据与协议路由基础。

## 4. 问题—新方案—解决效果对照表（解决了什么问题）

| 调研发现的架构问题 | 对应新架构方案 | 具体解决了什么问题 | 可验证的工程与体验效果 |
| --- | --- | --- | --- |
| 重构前 RAG 查询在 Main 主线程冷加载/销毁 GGUF，导入另起 Worker | 方案二（常驻且闲置自动卸载的 `EmbeddingWorkerHost`） | 消除主线程推理阻塞与每次查询重复初始化模型上下文的开销；`vocabOnly` 分词器保持按需懒加载 | 检索期间 UI 滚动/流式输出零卡顿；连续检索省去模型冷启动耗时；闲置超时自动释放内存 |
| 只读检索/列表触发 1～3 轮全项目读盘、SHA-256 重算与 SQLite `BEGIN IMMEDIATE` 写事务 | 方案二（打开持锁核验 + 写穿维护 + 只读快查） | 消除单次 `search_materials` 的 3 轮全盘资料读取与全表写锁竞争 | 只读列表与检索降为 0 原文全盘扫描与 0 写事务；支撑百份以上资料及后续 PDF/EPUB/MOBI 大文件 |
| `project` 反向穿透 `material/src/*` 耦合数据库/RAG，全局 `tsconfig` 泄漏 `DOM` 类型 | 方案一（端口反转 + 分层 `tsconfig` + ESLint 禁令） | 切断核心业务层对 SQLite/RAG 的编译期耦合，阻止后端包误用浏览器 DOM 类型 | `packages/project` 与 `cdm` 保持纯 Node 零外部依赖；引入 TipTap 后越界导入在 `typecheck`/`lint` 即阻断 |
| 整文件纯文本模型、`list()` 全量读正文、IPC 丢版本号、前端靠聊天工具名全量盲刷标签页 | 方案三（CDM v1 节点引擎 + `DocumentService` 带 `Revision` 与 `DocumentChangedEvent`） | 解决行号编辑不稳定、Renderer 无法检测版本冲突、Agent 改一章冲掉其他章节未保存编辑的问题 | 支持稳定 `Node ID + Revision` 协同读写；单标签页精准刷新与脏草稿保护；为阶段 3 Git 版本提供单点挂载 |
| 重构前 578 行手写 IPC 样板、混入原生弹窗、单槽监听器覆盖、事件缺 `projectId` 与 `StatusBar` 孤岛 | 方案四（声明式 IPC 契约表 + `DesktopDialogHost` + `Set` 多播带 `projectId` 事件 + `ProjectActivityEvent`） | 消除四处重复校验胶水、解耦数据 IPC 与原生弹窗端口、修复订阅覆盖与跨项目串扰 | 新增 IPC 仅需声明一次契约；`StatusBar` 统一展示生成/待授权/导入活动 |
| 单文件 `openai-compatible.bin` 凭据、写死单协议流与 `process.env` 全局副作用 | 方案五（多槽位 `CredentialStore` + 多协议 `pi-ai` 路由 + 受控配置/Skill 槽位） | 解决无法安全保存多供应商/搜索密钥、无法接入多协议模型及动态切换搜索/主笔风格的问题 | 平滑支撑阶段 4 多模型/搜索/代理与阶段 5 多风格主笔扩展，保持密钥零明文落盘红线 |

## 5. 本次落地基线与后续路线图衔接

对照 [开发路线图与待办](../DEVELOPMENT_PLAN.md)：

1. **本次已落地的新架构基线**：方案一（分层 `tsconfig`、ESLint 边界禁令、`project` 与 `material` 端口解耦）、方案二（常驻可回收 `EmbeddingWorkerHost` + 只读快查）、方案三基础设施（`packages/cdm` 节点操作纯函数、`DocumentService` 轻量计数 + `Revision` + `DocumentChangedEvent` + `FeatureArea` 单标签页精准刷新）、方案四（声明式 `desktop-ipc-contracts.ts`、分域 `ipc-*.ts`、`DesktopDialogHost`、`Set` 多播带 `projectId` 事件与 `StatusBar` 活动投影）及方案五基础设施（多槽位 `DesktopCredentialStore`、`provider.api` 多协议流路由与 `instructions.skills` 槽位）。
2. **后续各阶段在新基线上的推进方式**：
   - **阶段 1（CDM 与 TipTap 接入）**：基于 `packages/cdm/src/operations.ts`、`DocumentService` 的 `Revision` 与 `DocumentChangedEvent`，完成正式 CDM v1 Schema、`book.cdm.xml`、TipTap 编辑器与脏状态保护，以及 Agent CDM 节点工具。
   - **阶段 2（UI 与性能体验）**：在常驻 `EmbeddingWorkerHost` 与零扫描只读检索基线上增加性能埋点并重设计桌面 UI。
   - **阶段 3 与阶段 4–5**：在 `DocumentService` 提交边界挂接无感 Git 版本服务；在多槽位凭据、多协议路由与 `skills` 槽位上完成多模型/搜索/代理与多风格主笔界面。
