# CleoDoc 当前技术架构

> 核对日期：2026-10-21，M0～M3 已提交，M4 服务层已实现、待检查。当前是模块化单体，按六边形目标架构逐步改造；目标方案见 [pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)。

## 当前可用边界

项目创建、打开、关闭、正文读取、资料导入与本地检索继续可用。数据库已重构为新基线；旧 SQL 对话、自研 Loop、压缩与 Tool Runtime 已删除。原生 pi Session 存储可以独立验证，Desktop 聊天暂时返回 FEATURE_UNAVAILABLE。M3 已实现集中工具与授权，M4 已组装 pi 模型与 Chat 用例并通过 fake/本地 HTTP 验证；真实模型待验收，M5 接回界面。

## 模块与实际代码

| 模块                     | 当前职责与源码                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Desktop                  | Electron Main 负责装配技术适配器，Preload 暴露固定 IPC，React Renderer 展示状态。项目入口：[desktop-project-runtime.ts](../apps/desktop/src/main/desktop-project-runtime.ts)。布局未改。                                                                                                                                                                                                                                                                                                                                                  |
| project                  | [ProjectService](../packages/project/src/project-service.ts) 负责创建、打开、切换、关闭与显式数据库恢复；[ProjectRuntime](../packages/project/src/project-runtime.ts) 持有已打开项目、任务取消和资源生命周期。                                                                                                                                                                                                                                                                                                                            |
| project 内部用例         | [MaterialService](../packages/project/src/material-service.ts) 集中导入、删除、改名、查询与索引编排；[DocumentService](../packages/project/src/document-service.ts) 处理正文文件；[ProjectInstructions](../packages/project/src/project-instructions.ts) 管理单份当前项目指令；[ChatService](../packages/project/src/chat-service.ts) 集中 Session、发送、压缩、取消与指令刷新业务。                                                                                                                                                      |
| agent                    | [PiSessions](../packages/agent/src/pi-sessions.ts) 使用 pi SessionManager 管理原生身份、标题、归属、发现和恢复；[session-validation.ts](../packages/agent/src/session-validation.ts) 严格预检 JSONL；[session-resources.ts](../packages/agent/src/session-resources.ts) 提供原生受控资源加载器。[PiSessions](../packages/agent/src/pi-sessions.ts) 与 [createConfiguredAgentSession](../packages/agent/src/configured-agent-session.ts) 接入模型、受控工具和原生压缩；[session-history](../packages/agent/src/session-history.ts) 投影完整当前分支。一个 Map 管理每条 Session 的原生对象与运行状态，允许跨 Session 并行；没有新的自研 Loop。 |
| agent-tools              | [集中工具入口](../packages/agent-tools/src/index.ts) 提供原生文件与 RAG 定义；授权在最终 execute 入口执行，使用应用内批准缓存；业务调用 project。                                                                                                                                                                                                                                                                                                                                                                                         |
| material                 | 资料规则、文件解码、Tokenizer/Embedding 索引能力；[createMaterialCapabilities](../packages/material/src/material-capabilities.ts) 装配数据库与 RAG 适配器，供 project 注入使用。                                                                                                                                                                                                                                                                                                                                                          |
| database                 | [ProjectDatabase](../packages/database/src/project-database.ts) 绑定项目 ID，管理短事务、一致性备份和完整性检查；独立 SQLite 连接持有项目写锁；Repositories 只访问资料派生投影。                                                                                                                                                                                                                                                                                                                                                          |
| document-ingestion / cdm | TXT、Markdown 解析与切片；CDM 是临时文档表达协议，尚未迁移作品事实格式。                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| rag                      | 本地 GGUF 模型、Embedding Worker、混合排序、去重和证据预算；database 提供 FTS5 与 sqlite-vec。                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| config                   | 软件 YAML、主题、凭据配置及系统指令文件选择；安装默认 system.md 与用户替代文件分离。                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| contracts / filesystem   | 公共 Schema、类型、稳定错误；共享路径边界与原子文件保存。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| model-providers          | 暂供现有模型设置使用；M4 新对话已使用 pi 模型接入，设置页残留依赖在 M7 清理。                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| CLI                      | 旧非聊天命令暂留，聊天/TUI 已停用；不建设新的 CLI 功能，M7 删除入口。                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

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

完整字段、故障规则和验收入口见 [数据库与项目存储设计](./DATABASE_DESIGN.md)，实施状态以 [开发计划](./DEVELOPMENT_PLAN.md) 为准。当前验证使用真实 SQLite/pi SDK 和 fake 模型，未代替真实供应商、安装版或断电测试。

M4 运行流程与验证边界见 [pi 主笔对话运行](./PI_CHAT_RUNTIME_DESIGN.md)。
