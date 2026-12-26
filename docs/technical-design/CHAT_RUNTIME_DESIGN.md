# CleoDoc 对话运行设计

本文统一说明 Desktop 交互、项目对话用例与 pi 原生 Session 的装配、调用、状态和生命周期。一个 Session 对应一份 JSONL，Project 拥有业务与资源边界，Desktop 负责平台接入和视图投影。

## 职责、装配与对象

一个 Session 是一份持续增长的对话记录，对应一个原生 JSONL。SessionManager 管记录，AgentSession 执行生成和压缩；释放运行对象不会删除已保存的记录。

| 代码 | 职责 |
| --- | --- |
| [desktop-chat-runtime.ts](../../apps/desktop/src/main/desktop-chat-runtime.ts) | 提供软件配置、指令与安全凭据回调，调用 Agent 装配入口并创建 ChatService。 |
| [DesktopProjectRuntime](../../apps/desktop/src/main/desktop-project-runtime.ts) | 将对话纳入项目打开/关闭，只接受当前项目身份。 |
| [DesktopChatService](../../apps/desktop/src/main/desktop-chat-service.ts) | 委托项目用例，绑定命令事件与审批等待，持有应用级 ApplicationApprovals。 |
| [desktop-chat-ipc.ts](../../apps/desktop/src/main/desktop-chat-ipc.ts)、[desktop-chat-api.ts](../../apps/desktop/src/shared/desktop-chat-api.ts)、[desktop-ipc-contracts.ts](../../apps/desktop/src/shared/desktop-ipc-contracts.ts)、[Preload](../../apps/desktop/src/preload/index.ts) | 声明式命令与事件契约、可信窗口校验和安全错误返回。 |
| [desktop-chat-client.ts](../../apps/desktop/src/renderer/src/desktop-chat-client.ts) | 先订阅后调用，按项目、Session 与命令过滤事件，结束后取消订阅。 |
| [ChatPanel](../../apps/desktop/src/renderer/src/components/creative/ChatPanel.tsx) | 管理各 Session 的草稿、运行视图、历史与审批请求。 |
| [SessionList](../../apps/desktop/src/renderer/src/components/creative/SessionList.tsx)、[SessionChat](../../apps/desktop/src/renderer/src/components/creative/SessionChat.tsx)、[SessionHistoryEntryView](../../apps/desktop/src/renderer/src/components/creative/SessionHistoryEntryView.tsx) | 展示原生列表、标题、完整历史、工具证据、压缩边界与部分输出。 |
| [FeatureArea](../../apps/desktop/src/renderer/src/components/FeatureArea.tsx) | 设置切换时保留工作区，收到 `DocumentChangedEvent` 后仅精准重读对应正文标签页并更新 `revision`。 |
| [ChatService](../../packages/project/src/chat-service.ts) | 项目对话用例、指令读取、项目任务跟踪与取消。依赖 AgentSessions，不依赖 pi。 |
| [AgentSessions](../../packages/contracts/src/chat.ts) | 创建、列表、重命名、历史、生成、压缩和项目关闭端口。 |
| [openProjectAgent](../../packages/agent/src/project-agent.ts) | Agent 统一装配入口，加载 Web 插件、创建项目工具并打开 PiSessions；不依赖 Desktop。 |
| [PiSessions](../../packages/agent/src/pi-sessions.ts) | 实现端口；一个 Map 管缓存、每条 Session 的运行状态、配置更新、事件和闲置回收。 |
| [createConfiguredAgentSession](../../packages/agent/src/configured-agent-session.ts) | 首次执行时装配并返回 Promise<AgentSession>。没有 PiHost 包装对象。 |
| [pi-model](../../packages/agent/src/pi-model.ts) | 将明确选择的供应商、模型、能力和 Key 配置到该 Session 独立的 ModelRuntime。 |
| [session-resources](../../packages/agent/src/session-resources.ts) | 返回原生 DefaultResourceLoader，加载当前操作的系统/项目指令和宿主明确选择的扩展。 |
| [pi-stream-errors](../../packages/agent/src/pi-stream-errors.ts) | 仅通过 sanitizePiStreamErrors 脱敏错误，保留原生事件、部分输出和上下文溢出识别。生成和摘要共用此入口。 |
| [session-files](../../packages/agent/src/session-files.ts) | JSONL 项目边界、损坏/重复 ID 检查、保存核对与同步；只有函数，没有 SessionStore。 |
| [session-history](../../packages/agent/src/session-history.ts) | 投影当前分支完整记录，包括压缩前消息、工具结果、思考和压缩边界。 |
| [DocumentService](../../packages/project/src/document-service.ts) | UI 与工具共用的正文保存入口，按文件排队并检查版本。 |

Desktop 调用 agent.openProjectAgent 获得 PiSessions，再将其注入 ChatService，交给 ProjectRuntime 管理项目关闭。插件初始化与工具列表的装配都位于 agent，Desktop 仅提供配置和平台回调。可运行装配见 [测试夹具](../../test/pi-chat-fixture.ts) 和 [真实模型验证入口](../../scripts/validate-agent-real-model.ts)。

调用链为：

```text
Renderer → Preload/IPC → DesktopChatService → project.ChatService
         → agent.PiSessions → pi AgentSession / SessionManager
```

业务用例归属 project；工具经 agent-tools 调用项目服务。Desktop 不保存第二份对话，也不实现 Agent Loop。

### 原生对象与缓存

```mermaid
classDiagram
    class AgentSessions {
        <<interface>>
        create() SessionSummary
        list() Promise~SessionList~
        rename(sessionId, title) Promise~void~
        history(sessionId) Promise~SessionHistoryEntry[]~
        prompt(input) Promise~ChatRunResult~
        compact(input) Promise~void~
        close() Promise~void~
    }
    class PiSessions {
        -Map~string,CachedSession~ sessions
        -boolean closed
        -Promise~void~ closing
        -Promise~void~ idleCleanup
        -Timer idleTimer
        -PiSessionsOptions options
        +open(options) Promise~PiSessions~
        -loadSession(id) Promise~CachedSession~
        -beginRun(cached, signal, input) SessionRunState
        -ensureAgent(cached, config) Promise~AgentSession~
        -syncConfiguration(cached, config) Promise~void~
        -runOperation(input, action) Promise
        -reclaimIdle(timeoutMs) void
        -releaseAgent(agent) Promise~void~
        -finishClose() Promise~void~
    }
    class CachedSession {
        +SessionManager manager
        +AgentSession agent
        +SessionRunState runState
        +number lastUsedAt
    }
    class SessionRunState {
        +AgentRunInput input
        +AbortController controller
        +AbortSignal signal
        +Promise~void~ completion
        +Timer timeoutHandle
        +number maxToolRounds
        +number toolRounds
        +AppError error
    }
    class SessionManager {
        <<pi>>
        +getSessionId() string
        +getEntries() SessionEntry[]
        +getBranch() SessionEntry[]
        +appendSessionInfo(title) void
    }
    class AgentSession {
        <<pi>>
        +SessionManager sessionManager
        +ModelRuntime modelRuntime
        +ResourceLoader resourceLoader
        +SettingsManager settingsManager
        +prompt(text) Promise~void~
        +compact() Promise
        +setModel(model) Promise~void~
        +reload() Promise~void~
        +abort() Promise~void~
        +dispose() void
    }
    AgentSessions <|.. PiSessions
    PiSessions "1" *-- "0..*" CachedSession
    CachedSession "1" --> "1" SessionManager
    CachedSession "1" --> "0..1" AgentSession
    CachedSession "1" *-- "0..1" SessionRunState
    AgentSession --> SessionManager
```

AgentSession 首次生成/压缩时创建，空白记录和历史查询无需创建模型运行实例。每条缓存只保存一组 manager/agent；没有第二张宿主缓存或全局当前操作。上图省略参数细节，具体类型以代码为准；agent、runState 等属性在对应阶段可以为空。

## 桌面命令与身份

桌面提供 listSessions、createSession、getSessionHistory、renameSession、sendChatMessage、compactSession、cancelChat、resolveToolApproval。历史读出完整当前分支，包含原始消息、工具调用/结果及压缩边界。

生成和压缩各有一个命令 requestId。事件带 `projectId + sessionId + requestId`，取消必须匹配正在运行的命令。审批另有唯一 approvalId，不能把命令 ID 当作审批 ID。原生消息 ID 按原样传递，不要求 UUID。

标题使用 pi 的 Session 名称。没有标题时仅用原生 firstMessage 做列表预览，不把预览另存为标题。空白 Session 未产生真实消息前不落盘；回收后再次使用旧 ID 会明确报错，由用户新建草稿。

## 生成与压缩执行

1. ChatService 检查同一 Session 是否忙，将工作纳入 ProjectRuntime；读取系统与项目指令。
2. PiSessions 查找缓存或从项目目录恢复原生记录，为该 Session 建立 SessionRunState，固定本次配置快照。
3. 首次装配 AgentSession；后续操作复用并在空闲边界同步环境。事件订阅和 finishTurn 包装每个实例只安装一次，回调读取当前 runState。
4. 明确调用原生 prompt 或 compact，等待原生空闲，核对并同步 JSONL 后才确认完成。
5. 清理本轮取消监听、超时和 runState，更新最后使用时间；保留原生对象以便继续。

SessionRunState 记录当前操作的输入、取消、完成信号、超时、工具轮数和错误；它不是另一份对话模型。ChatService 的任务表还覆盖读取指令阶段，PiSessions 的 runState 管原生执行阶段。

Session 保存检查通过统一的项目路径解析器规范化文件路径与预期目录后比较，避免 macOS 临时目录别名等造成误判；项目内符号链接、目录越界以及内存与 JSONL 记录不一致仍然拒绝。

## 并发、关闭与闲置回收

- 不提供单条 Session 的用户关闭操作。关闭项目或退出程序时，停止接收操作，取消所有运行任务，等待保存检查，再释放原生实例、业务资源与项目锁。
- 默认闲置 30 分钟回收，每分钟检查；宿主可通过 idleTimeoutMs 调整。仅回收无当前操作且原生实例空闲的条目，运行多久都不会因闲置策略被回收。历史访问、标题修改和操作完成会更新使用时间；列表刷新不会唤醒全部缓存。
- 未写入真实消息的空白 Session 只存在于内存。标题和项目归属条目不单独创建 JSONL；项目关闭或闲置回收后不保留。Desktop 遇到过期空白 ID 时明确提示，由用户新建草稿。
- 已保存 Session 回收后，原 JSONL 不变；下次访问按原 ID 恢复，首次再次执行时重新装配 AgentSession。
- 普通取消、配置错误、供应商失败或压缩失败保留可继续使用的对象。保存核对失败会清除不安全缓存并报告错误，原文件保留，后续恢复仍需通过校验。

### Desktop 视图与后台任务

同一 Session 的生成、压缩和标题写入互斥，不同 Session 可同时运行。A 等待授权或执行长任务时，用户可以在 B 继续工作；列表显示后台运行/待授权状态，停止只取消选定 Session 的当前命令。

工作区切到设置时保持挂载，任务和草稿继续存在；切换项目后重建视图。项目关闭等待任务取消、审批结束和 pi 空闲，资料导入仍遵守既有关闭确认护栏。项目、Session 和 requestId 共同限制事件作用域，迟到的旧事件不能进入新视图。

Renderer 状态只供展示。操作结束后重新加载 JSONL 历史，失败保留已经接受的输入与部分输出，不自动重放工具。整页刷新后的运行视图重建尚无保证，持久历史以 JSONL 为准。

## 配置更新与安全

更新在该 Session 的下一次操作开始时生效；正在运行的任务保持其配置快照，不抢占、不自动重放。

| 更新项 | 原生更新方式 | 是否重建缓存、manager、agent |
| --- | --- | --- |
| 系统/项目指令 | 内容变化才调用 AgentSession.reload；受控 loader 读取本轮指令 | 否 |
| API 地址、Key、模型能力、请求超时 | 更新同一 ModelRuntime 的供应商注册和内存凭据；请求超时通过原生 SettingsManager 更新 | 否 |
| 切换模型/供应商、推理设置 | setModel、setThinkingLevel；模型变化写原生记录 | 否 |
| 自动压缩设置、普通请求重试设置 | SettingsManager.applyOverrides；reload 后重新应用 | 否 |
| 工具轮数、总超时 | 当前 SessionRunState | 否 |

已有 sessionId、历史和标题保持不变。指令更新影响下一轮模型请求，历史中的原有快照不会被改写。需要立即切换模型时，先取消当前任务，再发送新一轮请求。

缺失、不可用或不支持的选择明确失败；拒绝 SDK 的隐式模型替换。Key 仅由 readApiKey 注入内存，不生成 pi auth.json/models.json，不进入 JSONL 或业务事件。资源加载关闭环境中的扩展、AGENTS、skills、模板和内置 MCP 自动发现；工具来自 createProjectTools，以及显式注入的 pi-web-access 三个 Web 工具。关闭原生 AgentSession 前发送 session_shutdown，等待扩展释放资源后再 dispose；指令重载的扩展生命周期由 SDK 负责。Web 的 Exa MCP 是插件固定的搜索传输，不是开放 MCP 自动发现，见 [Web 工具接入](./PI_WEB_ACCESS_DESIGN.md)。

### Desktop 模型设置与凭据

设置页读取明确声明的 OpenAI-compatible 模型目录，允许选择模型并更新接口地址；目录只有一个模型时仍显示该模型。未声明的模型或其他 Provider 明确失败，不静默替换。变更按上表在下一次生成/压缩生效。

API Key 由 Main 的系统安全存储保护，仅提供给对应 Provider 的运行时内存。Renderer 只读取是否配置、密钥长度和模型目录，不读取已存密钥；系统不支持安全存储时拒绝保存。

## 工具审批与文件修改

审批在进入文件写队列之前完成。所有正文保存和删除均经过同一个项目 DocumentService，按规范化目标路径排队；不同文件可并行，同一文件只能依次提交。Windows/macOS 对大小写差异保守合并队列键。

工具的 expectedContentHash 在队列内检查，替换目标前再次核验；A 已提交后，B 持旧版本修改同一文件时得到 DOCUMENT_CONFLICT。授权缓存不能代替版本检查，取消也不回滚已完成的提交。外部编辑器不受应用队列控制，仍通过提交前复核防止已观察到的版本覆盖；不宣称拥有跨程序文件锁。

低风险读取、资料查询和 RAG 直接运行。修改工具以开发者模板和实际参数生成资源/操作消息，UI 提供“本次允许 / 本次拒绝 / 总是允许”。应用内批准按项目、工具与 getAuthKey 隔离，退出后清空；授权对象和流程详见 [工具与授权](./TOOL_CALL_DESIGN.md)。

每个审批有独立 approvalId，并等待原生取消信号。取消或项目关闭使迟到决定失效；多个请求不能相互覆盖。审批缓存不由 UI 按工具名推断，也不额外因项目重开而清空仍有效的程序内批准。

## 原生压缩与完整历史

先使用 pi 默认压缩：自动阈值与溢出恢复由 SDK 决定，手动调用 AgentSession.compact。不再注入中文主笔摘要扩展，也不额外替换工具结果或维护分段摘要链。参数仅为原生 enabled、reserveTokens、keepRecentTokens；预留与保留总量需小于所选模型窗口。

摘要失败保留原始记录并报告；内容不足时提示无需压缩。模型上下文使用原生压缩投影，完整历史使用 getBranch 的原始消息和压缩条目，不混入兄弟分支，不另存 DTO。摘要不成为作品事实源。

请求超时通过原生 SettingsManager 的 retry.provider.timeoutMs 设置，沿用配置字段 connectionMs；实际语义由 pi 的协议实现决定。普通请求重试关闭，原生上下文溢出恢复保留。旧 streamIdleMs 字段和 Provider 已删除；当前不另建响应体空闲检测，不将原生请求超时描述为流空闲超时。

整轮操作的 overallMs 由 PiSessions 管理，涵盖模型、工具和压缩。输出 Token 上限由原生模型配置和摘要预算决定，取消调用 AgentSession.abort。sanitizePiStreamErrors 不覆盖超时、Token 参数或取消信号，只在保存前脱敏错误文本；保留原生部分输出、用量和终止状态，上下文错误保留安全标记供 pi 判断。工具轮数通过原生 finishTurn 限制，达到上限时已完成结果仍可在原 Session 中继续使用。

## 验证

```sh
npm test -- packages/agent/src
npm test -- apps/desktop/src
```

专项覆盖资料检索与授权写入、同 Session 互斥与不同 Session 并发、取消隔离、闲置回收与恢复、运行中配置快照、模型/地址/Key 更新、原生压缩与取消、完整分支历史、文件写入和工具轮数。默认 OpenAI-compatible 协议、认证错误脱敏和超时通过本地 HTTP 服务验证。

真实模型入口：

```sh
npm run validate:agent:real-model
```

运行前检查 scripts/validate-agent-real-model.ts，并在当前进程设置 CLEODOC_API_KEY 与 CLEODOC_REAL_MODEL_ALLOW_WRITE=1。还需要配置中指定的本地 GGUF 文件。脚本只创建 .npm-cache/agent-real-model/real-* 下的合成样例项目；批准仅供该样例内的文件修改，不操作现有作品。

该入口会调用配置中明确选择的远程模型并消耗其额度，验证 RAG、授权写入、两次压缩、重开与继续对话，保留 JSONL、正文和 report.json。验证专用压缩预算为 reserveTokens=512、keepRecentTokens=128，自动压缩关闭；不修改用户配置。缺凭据或未明确批准样例写入时，在创建样例和发起请求之前失败。

桌面交互验证：

```sh
npm run validate:desktop:interaction
```

该命令构建后启动隐藏 Electron，使用真实 Renderer、Preload、可信 IPC、项目和 Session，推理、索引与 Web 传输使用固定样例。实际检查资料检索、审批、写入/编辑、正文刷新、改名、设置切换、A/B 并行、独立停止、Web 三工具与重开。报告和截图位于 `.npm-cache/desktop-interaction/`。

完整测试继续通过 `npm test` 运行。人工检查授权消息、切换体验、压缩后历史、正文和 JSONL 恢复；真实远程模型与安装版验收见 [发行验收](../RELEASE_VALIDATION.md)，Web 范围见 [Web 工具](./PI_WEB_ACCESS_DESIGN.md)。
