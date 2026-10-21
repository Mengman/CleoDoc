# CleoDoc 文档索引

本目录记录 CleoDoc 的产品、当前实现和专题设计。v0.1 CLI 与 v0.2 Desktop 已完成，v0.3 已完成 UI 框架、页面迁移和资料导入进度/历史。原后续开发计划已暂停；pi 六边形目标架构已通过审核，M0～M6 已提交，M7 已交付 Windows 安装包与运行包验证，最终人工发布门待完成，旧 CLI/Provider 与无用途实现已按批准清理；真实供应商与安装版人工验收仍单独执行。

## 阅读顺序

1. [产品需求](./PRD.md)：产品定位、版本边界和验收目标。
2. [技术架构](./TECHNICAL_ARCHITECTURE.md)：当前运行架构、模块与源码映射、关键流程、数据所有权和迁移讨论边界。
3. [开发计划](./DEVELOPMENT_PLAN.md)：唯一的实施状态、任务顺序和发布门来源。
4. 按工作领域阅读下方专题设计。

## 文档职责

| 文档                                                                 | 唯一职责                                                                                        | 不负责                                         |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| [开发原则](../AGENTS.md)                                             | 产品定位、长期设计原则和编码与测试要求；未经用户明确批准 AI 不得修改                            | 版本计划、项目状态、具体技术方案或 README 导航 |
| [PRD](./PRD.md)                                                      | 产品行为、用户价值、版本范围和验收口径                                                          | 代码结构、表字段和实施日志                     |
| [技术架构](./TECHNICAL_ARCHITECTURE.md)                              | 当前源码对应的运行/模块图、调用流程、数据所有权及与旧描述的差异                                 | pi 最终实施方案、逐项进度、完整字段字典        |
| [开发计划](./DEVELOPMENT_PLAN.md)                                    | 当前迁移调研优先级、原计划暂停范围、已有状态与发布门                                            | 重复领域设计                                   |
| [数据库与项目存储设计](./DATABASE_DESIGN.md)                         | M2 已通过审核的表结构、文件事实源、Session/指令存储、项目锁与恢复；新项目格式 v2、数据库基线 v1 | RAG 排序算法、实际 SDK/数据库实现和 UI 设计    |
| [旧会话压缩方案（历史对照）](./SESSION_COMPACTION_DESIGN.md)                       | 旧自研预算、分段压缩与输入设计；当前实现见 pi 主笔对话运行                                                        | 通用 Tool 规范                                 |
| [Tool Call 设计](./TOOL_CALL_DESIGN.md)                              | 当前原生工具清单、授权与缓存、文件版本保护及 M3 验收                                            | 文档编辑模型和 RAG 排序算法                    |
| [pi 迁移发行与验收](./PI_RELEASE_VALIDATION.md) | M7 安装包、运行包验证和人工发布门 | 不把固定模型响应当作真实模型验收 |
| [Web 工具接入](./PI_WEB_ACCESS_DESIGN.md) | M6 的 pi-web-access 三工具、软件策略、隔离、原生生命周期与验证 | 额外插件、认证浏览与资料自动导入 |
| [pi 主笔对话运行](./PI_CHAT_RUNTIME_DESIGN.md)                       | M4 的 Session 类图、并发/回收、环境更新、原生压缩、历史和验证入口                              | Desktop UI 与 Web 能力                         |
| [Desktop 与 pi 对话接入](./DESKTOP_PI_CHAT_DESIGN.md) | M5 的生产装配、Typed IPC、并行视图、授权和真实窗口验证 | pi SDK 内部运行与 Web 能力 |
| [pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)                  | 统一的迁移范围、目标架构、SDK/Session、工具授权和阶段验收                                       | 当前实现与执行状态；状态由开发计划维护         |
| [Electron IPC 模块化调研](./ELECTRON_IPC_MODULARIZATION_RESEARCH.md) | 成熟应用源码对照、桌面领域通信分层、生命周期与性能边界                                          | 已实施的 IPC 重构或性能结论；尚未修改桌面代码  |
| [CDM 设计](./CDM_DOCUMENT_FORMAT_DESIGN.md)                          | CleoDoc 统一文档协议、标签、Node ID 和开放 Schema 问题                                          | 导入流水线和数据库存储                         |
| [文档处理设计](./文档处理设计.md)                                    | 待实现的节点编辑、Draft 写入和文本统计；版本以开发计划为准                                      | CDM 标签白名单                                 |
| [资料解析与切片](./DOCUMENT_PARSING_AND_CHUNKING_DESIGN.md)          | TXT/Markdown 到临时 CDM、ChunkDraft 和原文定位                                                  | Embedding、检索排序和表字段                    |
| [本地 RAG 与索引](./LOCAL_RAG_INGESTION_DESIGN.md)                   | Chunk 入库、FTS、Embedding、向量与混合检索                                                      | 解析器细节和 Tool 通用协议                     |
| [软件配置设计](./SOFTWARE_CONFIGURATION_DESIGN.md)                   | 默认 YAML、用户覆盖和配置生效规则                                                               | Provider 协议实现                              |
| [桌面 UI 结构设计](./DESKTOP_UI_STRUCTURE_DESIGN.md)                 | Windows-titlebar、全局导航、功能区，以及作品/资料共享文档工作区和聊天窗口的结构关系             | 视觉样式、尺寸、具体控件和未授权的 UI 元素     |
| [Embedding 基准](./EMBEDDING_BENCHMARK_BASELINE.md)                  | 可复现的 CPU/GPU 测量记录                                                                       | 产品要求和路线图                               |

## 当前基线

- 已完成基线：v0.1 CLI、v0.2 Windows Desktop；v0.3 UI 框架、页面迁移和资料导入进度/历史已完成，剩余计划暂停。
- 数据库：新项目格式 v2、数据库基线 v1，仅存资料索引与归属；不接受旧项目，不提供历史数据升级。
- 文档事实源：当前作品使用 Markdown/JSON，资料保留原 TXT/Markdown 文件；CDM 是已实现最小 Core、尚未完成作品迁移的目标协议。
- 本地知识：TXT/Markdown 解析、Tokenizer 切片、FTS5、GGUF Embedding、sqlite-vec 精确向量检索和混合 RAG 已完成。
- Agent：旧 SQL 对话与自研执行链已移除，原生 pi Session 存储与指令加载可独立验证；M4/M5 已接入原生 Session、完整历史、模型、工具授权、并行运行和取消；M6 已接入三种 Web 工具，真实模型仍待人工验收。
- 发布：CLI 跨平台打包与闭环、v0.2 Windows 安装验证按开发计划已有记录；v0.3 发布门未因文档调研而视为完成。
- 迁移方向：使用 pi-coding-agent SDK 接管 Agent、Session、压缩与模型接入，会话事实源迁往 JSONL；数据库直接重构、抛弃遗留数据库数据并删除历史升级链路，不提供旧项目兼容。M0 已提交；M1 已集中项目、文档、资料和检索用例并抽出 filesystem，提交为 `c963398`；M2 已提交 `30b8e48`；M3 已提交 `eebbae4`；M4/M5 的运行服务与 Desktop 接线已提交；M6 Web 已实现待检查，入口见开发计划。
- 目标会话模型：统一使用 pi Session，不保留独立 Conversation 或压缩分段 Session；标题、身份与列表复用 pi，项目归属以项目目录和原生 custom 元数据核验。
- 目标产品：后续废弃 CLI，新架构与新功能仅面向 Desktop；现状文档中的 CLI 为已有实现记录，不构成新功能兼容要求。

部分 PRD 与专题文档仍保留旧的 v0.2/v0.3 版本表述。当前版本边界和实施状态以开发计划为准，代码现状以技术架构的源码核对为准；候选调研不自动授权实施。AGENTS.md 仅承载长期开发原则，不维护版本或项目进度。

## 未决事项的维护规则

未决问题保留在最接近其语义的专题文档中，不复制到多个文件：

- CDM 正式 v1 Schema、扩展标签和作品迁移：CDM 与文档处理设计。
- Chunk ID 在资料更新后的继承、混合语言多模型向量：资料解析与本地 RAG 设计。
- 跨 Session 历史查询的产品范围：PRD 与会话压缩设计；当前迁移只开放明确授权的历史范围，目标对象模型见 pi Agent 迁移设计。
- 原后续计划暂停、pi 迁移排期、版本范围和发布门：开发计划。
- pi 替换边界、目标架构、SDK 接入、JSONL 和已确认的工具授权流程：[pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)；具体字段在实施阶段同步领域文档。
- v0.4 编辑器、Draft、版本、Diff，以及尚未进入确定版本的候选能力：开发计划；现阶段不继续实施。

任何问题一旦确定，应直接更新对应专题文档并从“待确认”清单移除，不保留决策前后的过程记录。
