# Desktop 与 pi 对话接入（M5）

M5 保留现有工作区布局，将聊天接到已实现的项目用例。Session 对应一份 pi JSONL；Desktop 不保存另一份对话，也不实现 Agent Loop。当前代码待用户检查，真实供应商与 GGUF 验收仍单独执行。

## 职责和源码

| 位置 | 职责 |
| --- | --- |
| `main/index.ts`、`desktop-chat-runtime.ts` | 提供配置、系统指令和安全凭据回调；调用 `agent.openProjectAgent` 后装配 `ChatService`，不直接初始化插件或拼装工具。 |
| `desktop-project-runtime.ts` | 把 ChatService 纳入 ProjectService 的打开和关闭流程；只接受当前项目 ID。 |
| `desktop-chat-service.ts` | 将桌面命令委托给 ChatService；绑定命令事件、等待用户决定，持有应用级 ApplicationApprovals。 |
| `desktop-chat-ipc.ts`、`shared/desktop-chat-api.ts`、`preload/index.ts` | 固定命令与事件 Schema、可信窗口校验和安全错误返回。 |
| `renderer/src/desktop-chat-client.ts` | 先订阅后调用，以项目、Session、命令三项身份过滤事件，结束后取消订阅。 |
| `creative/ChatPanel.tsx` | 分别保存各 Session 的草稿、展示历史、运行状态和待审批请求。 |
| `SessionList`、`SessionChat`、`SessionHistoryEntryView` | 展示原生列表、标题、完整历史、工具证据、压缩摘要和取消后的部分输出。 |
| `FeatureArea.tsx` | 设置页切换时保留工作区；文件工具结束后重新读取打开的正文，不推测保存结果。 |

业务链路为 Renderer → Preload/IPC → DesktopChatService → project.ChatService → agent.PiSessions → pi AgentSession/SessionManager。工具仍经 agent-tools 调用项目业务；正文保存统一经过 DocumentService。

## 命令与身份

桌面提供 listSessions、createSession、getSessionHistory、renameSession、sendChatMessage、compactSession、cancelChat、resolveToolApproval。历史读出完整当前分支，包含原始消息、工具调用/结果及压缩边界，不截为旧版的前 20 条。

生成和压缩各有一个命令 requestId。事件带 `projectId + sessionId + requestId`，取消必须匹配正在运行的命令。审批另有唯一 approvalId，不能把命令 ID 当作审批 ID。原生消息 ID 按原样传递，不要求 UUID。

标题使用 pi 的 Session 名称。没有标题时仅用原生 firstMessage 做列表预览，不把预览另存为标题。空白 Session 未产生真实消息前不落盘；回收后再次使用旧 ID 会明确报错，由用户新建草稿。

## 并行和生命周期

每个 Session 的发送、压缩和标题写入互斥；不同 Session 可以同时运行。A 等待授权或执行长任务时，可以返回列表，在 B 继续工作。列表显示后台运行/待授权状态，停止按钮只取消选定 Session 的当前命令。

工作区切到设置时保持挂载，任务和草稿继续存在。切换项目后重建对应视图；旧事件不能进入新项目。项目关闭等待任务取消、审批结束和 pi 空闲后释放资源，资料导入仍走已有关闭确认护栏。没有单独关闭 Session 的产品操作，内存回收由 PiSessions 负责。

Renderer 的视图状态只供展示；操作结束后重新加载 JSONL 历史，失败也保留已经接受的用户输入和部分输出，不自动重放工具。整页刷新后的运行视图重建不属于本阶段保证的恢复能力；持久历史以 JSONL 为准。

同文件写入由 DocumentService 按提交顺序登记，再按规范化目标分别排队。版本冲突检查、审批后路径检查和原子提交继续生效；不同文件不互相等待。

## 工具审批

低风险读取、资料查询和 RAG 直接运行。需批准的工具由开发者模板和实际参数产生完整消息；UI 展示操作及目标资源，并提供“本次允许 / 本次拒绝 / 总是允许”。“总是允许”仅在本次程序运行期间有效，缓存仍由 ApplicationApprovals 按项目、工具及工具定义的 getAuthKey 隔离，不由 UI 按工具名猜测。

每个审批等待原生取消信号。取消或项目关闭会移除等待并使迟到决定失效；同时存在多个请求时按独立 approvalId 处理，不覆盖另一工具的请求。缓存随应用退出清空，项目重开不会额外清空仍有效的应用内批准。

## 配置与安全

Desktop 设置读取配置中明确声明的 OpenAI-compatible 模型目录，允许从目录选择模型并更新接口地址；当前发行目录只有一个模型时仍显示一个。不存在的模型或其他 Provider 明确失败，不偷偷切换。更改在下一次生成/压缩前进入 pi，当前操作继续使用自己的快照。

API Key 通过 Main 的系统安全存储保护，只向对应 Provider 的运行时内存提供。Renderer 只读取是否配置、密钥长度和模型目录，不读取已存密钥。系统不支持安全存储时拒绝保存。

## 验证和检查

- `npm test -- apps/desktop/src`：原生 SDK/SQLite 集成与确定性 fake 模型，覆盖实际资料/RAG、三种决定及缓存、并行/取消/关闭、长历史/压缩、模型选择与安全 UI 投影。
- `npm run validate:desktop:interaction`：构建后启动隔离的隐藏 Electron 窗口，使用真实 Renderer、Preload、可信 IPC、项目与 Session；只替换模型推理和测试索引能力。实际点击检索、审批、写入/编辑、正文刷新、改名、设置切换、A/B 并行与停止、重开，输出 report.json 和截图到 `.npm-cache/desktop-interaction/`。
- 全仓库继续执行 format:check、lint、typecheck、test、build 与 desktop:build。

人工检查重点：授权消息和三种决定是否清楚；A/B 切换是否符合预期；压缩后完整历史仍可查；保存后正文与 JSONL 重开一致。真实供应商/GGUF、安装包和 Web 工具不由 fake 验证代替，Web 仍属 M6。
