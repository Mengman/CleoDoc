# CleoDoc 开发计划

> 本文件是实施状态、任务顺序和发布门的唯一来源。
>
> 产品范围见 [PRD](./PRD.md)，系统边界见 [技术架构](./TECHNICAL_ARCHITECTURE.md)，桌面结构和组件技术方案见 [桌面 UI 结构设计](./DESKTOP_UI_STRUCTURE_DESIGN.md)。

## 0. 当前优先事项：pi Agent 迁移

**状态：原后续开发计划暂停。** 自 2026-10-20 起，暂不继续下文 v0.3 剩余任务、v0.4 和后续候选能力，优先讨论以 pi Agent 框架替代自研 Agent Loop、工具执行和上下文压缩等通用机制，让 CleoDoc 集中维护文档处理、UI 与本地 RAG。

当前已完成[技术架构基线](./TECHNICAL_ARCHITECTURE.md)梳理，目标架构与工具授权流程已通过用户审核。统一按[pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)推进改造；M0～M6 已提交，M4 为 `ac831fa`、M5 为 `2c695cc`、M6 为 `7de0107`；M7 已交付 Windows 安装包与运行包验证，最终人工发布门待完成，真实模型/GGUF 验收尚未执行；旧 SQL 对话和执行链已移除。

当前已确认使用 pi-coding-agent SDK 承接 Session、JSONL、上下文压缩与模型接入，复用其底层 Agent Loop 和工具执行；不兼容旧项目，不建设旧数据转换、双写或旧项目升级路径。本次数据库直接重构，抛弃所有遗留数据库数据，删除历史 Schema 升级链路，不编写迁移、转换或回填逻辑。新项目格式为 v2、数据库基线为 v1；M2 已删除旧 SQL 会话和升级链路，字段见数据库与项目存储设计。

**CLI 已移除。** 本次迁移和后续新功能仅面向 Desktop。按用户对审计清单的批准，CLI、model-providers、旧预算/日志及关联配置已提前清理；旧 CLI 内容只作为历史实施记录，不再提供命令或发行入口。M7 仍负责最终安装包与验收收尾。

下文保留已完成状态和原版本范围，供后续重新排期使用；其中“需要实现”和依赖顺序不再表示当前继续执行的授权。迁移按以下阶段推进；正式发布版本号与原计划恢复时机另行排期。

### 0.1 当前迁移执行清单

技术边界见[迁移设计](./PI_AGENT_MIGRATION_DESIGN.md#8-实施阶段与验收)。本节维护执行状态，第 0.2 节列出用户可检查的里程碑成果。

| 阶段     | 交付内容                                                                                                                      | 当前状态                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 架构审核 | 六边形、project 业务切片、集中 agent-tools、事件状态归属                                                                      | 已通过。                                                                     |
| 技术细化 | 模块依赖、端口、数据归属、改造顺序、验收门                                                                                    | 已按里程碑逐步实施；剩余能力见 M5～M7。                                      |
| M0       | 锁定 pi 制品，SDK/JSONL/权限与 Electron 最小验证                                                                              | 已提交 `3fbcc28`；用户已授权继续 M1，结果见第 0.4 节。                       |
| M1       | filesystem 抽取、material 统一命名、project 用例与 Runtime 生命周期                                                           | 已提交 `c963398`；用户已授权进入 M2，交付见第 0.5 节。                       |
| M2       | 数据库直接重构、删除历史升级链路、原生 pi Session 与元数据、指令存储、项目独占写入；删除独立 Conversation 层与 ModelCall 审计 | 已提交 `30b8e48`；`npm run test:m2` 验证新存储，生产对话接入等待 M4/M5。     |
| M3       | 集中工具、单次授权对象保存 args、无参 getAuthKey()、消息模板、公共目录检查与三种决定                                          | 已提交 `eebbae4`；`npm run test:m3` 验证集中工具与授权，正式 UI 在 M5 接入。 |
| M4       | pi Session、模型配置、主笔上下文、同 Session 压缩与完整历史投影，删除旧 Session 分段语义                                      | 已提交 `ac831fa`；`npm run test:m4`，真实供应商/GGUF 待验收。                  |
| M5       | Desktop 接线、事件投影、操作类型/对象/范围及三选一审批、完整项目生命周期                                                      | 已提交 `2c695cc`；`npm run test:m5` 与真实 Electron 窗口验证。                                           |
| M6       | Web 获取/搜索、服务选择；验证普通搜索/公开浏览零审批及真实升级动作的边界                                                      | 已提交 `7de0107`；三工具与实际服务验证通过，真实模型待人工验收。                                                       |
| M7       | 删除旧机制、model-providers 与 CLI，安装包验收                                                                                | 代码清理已完成；已增加 Windows 打包和运行包验证，人工安装/真实模型发布门仍待完成。 |

M0～M6 已提交；M7 交付与验证见 [发行验收](./PI_RELEASE_VALIDATION.md)。M5 依赖 M2～M4，M7 的最终完成依赖全部阶段验收。真实模型与安装版检查不由自动化样例替代。

### 0.2 里程碑交付与检查方式

默认按 **M0 → M1 → M2 → M3 → M4 → M5 → M6 → M7** 推进。M3、M4 在 M2 后可分别开发，但必须共同通过才能完成 M5。每个里程碑单独交付可运行成果、对应提交和验收记录；不能只以代码搬迁或测试数量宣布完成。

M0～M4 先通过可重复运行的开发验证入口检查 SDK、业务和数据；M5 起通过正式 Desktop 检查。这些验证入口不恢复 CLI 产品。具体命令随阶段成果一起交付，未实现前不把示例命令写成可用功能。

#### M0：确认 pi SDK 能承担迁移

- **交付**：锁定 SDK 版本与依赖；最小宿主验证入口；SDK 能力与限制结论，明确后续采用的公开接口。
- **检查**：运行一次多轮工具调用，取消一次生成，压缩后释放并恢复同一 Session；检查 JSONL 文件。在 Electron 实际运行环境验证 SDK 能加载，验证未启用项目/全局资源自动发现。
- **通过标准**：Loop、工具、取消、压缩和 Session 恢复均走 pi；关键接入点有可运行证据。发现 SDK 缺口先调整方案，不以自建另一套运行机制补齐。
- **依赖**：无。通过后再进行大规模替换。

#### M1：项目业务集中到 project

- **交付**：项目生命周期、文档、资料和检索用例；共享路径检查与安全文件能力；更新后的模块与源码对应关系。
- **检查**：通过 project 入口创建/打开/关闭项目，读写一份文档，导入一份资料并检索，再删除资料确认不再命中；提交越界路径确认被拒绝。检查 Desktop 入口和工具适配没有复制业务编排。
- **通过标准**：现有业务行为保留；消除 material 与 project 循环依赖；project 不直接依赖 Electron、pi SDK 或具体数据库实现。尚未替换的旧 Agent 仅作为过渡，不能成为新用例依赖。
- **依赖**：默认在 M0 后完成；不依赖 SDK 的整理可以提前开展。

#### M2：新项目格式与原生 Session 存储可用

状态：已提交 `30b8e48`；专项入口 `npm run test:m2`。

- **交付**：直接重构后的数据库与新项目格式、单份项目指令、安装默认系统指令及用户自定义覆盖选择、pi Session 创建/发现/重命名/恢复；删除旧会话/模型调用审计表、旧 Repository 和历史升级链路，同步数据库和存储文档。
- **检查**：创建新项目和 Session，发送消息、改标题，退出重开后恢复；移动项目后再打开。检查 `.cleo/sessions` 中的 JSONL 和 SQLite，确认消息未双写。用旧项目、损坏会话及另一个项目的 Session 验证拒绝行为。
- **通过标准**：标题、身份和历史复用 pi；没有独立 Conversation 身份；Session 归属可靠。所有遗留数据库数据不导入、不转换、不回填；新数据库直接创建目标结构，没有本次 migration 或历史升级链路。旧项目被拒绝且不自动删除；新项目中断和写入失败不破坏已有内容，恢复不重放写工具。
- **依赖**：M0、M1。此阶段可以用开发验证入口，无须等待聊天 UI 切换。

#### M3：项目工具与授权可用

状态：代码已完成；专项入口 `npm run test:m3`。

- **交付**：集中 agent-tools；文件读取/修改和 RAG 工具；原生工具接入清单；单次授权对象、消息模板、无参 getAuthKey() 和程序内批准缓存。
- **检查**：读取和 RAG 查询直接执行；修改文件时显示实际目标和动作。分别验证本次拒绝不改文件、本次允许只放行当前调用、总是允许后同范围跨 Session 不再询问。再验证换文件、工具、项目及程序重启后的行为。
- **通过标准**：请求消息由模板和实际参数产生；越界操作即使已批准也被拒绝；缓存只复用同项目、同工具、同授权键。取消审批后迟到的批准不能执行操作。
- **依赖**：M0～M2。先用测试交互桥接验证决定，正式 Desktop 三选一交互在 M5 验收。

#### M4：主笔对话完整运行在 pi 上

状态：已提交 `ac831fa`；专项入口 `npm run test:m4`，真实模型入口 `npm run validate:m4`。Desktop 已在 M5 接入，真实模型验收仍未执行。

- **交付**：agent 的 pi 适配、project 的 Session 用例、模型与凭据接入、主笔指令、原生压缩及完整历史投影。
- **检查**：使用配置中明确选择的真实模型，完成“读取资料 → RAG 查询 → 生成正文 → 授权写入”；多次压缩后继续对话，退出重开查看完整历史；再检查取消、模型不可用和凭据错误。
- **通过标准**：全程使用同一原生 sessionId；压缩不丢 UI 历史，不新建分段 Session；不静默换模型，不落盘明文密钥。自动化测试使用 fake，真实模型演示单独记录。
- **依赖**：M0～M2；完整工具闭环演示还依赖 M3。通过后，新的项目对话链路不再调用旧 Loop、Provider 或 SQL 消息存储。

#### M5：Desktop 完成核心闭环切换

状态：已实现、待用户检查。设计与检查入口见 [Desktop 与 pi 对话接入](./DESKTOP_PI_CHAT_DESIGN.md)。

- **交付**：现有桌面界面接入统一业务用例；Session 列表与历史、流式消息、三选一授权及项目生命周期接线。本次 UI 增加标题编辑、压缩、停止、后台状态和完整授权消息，保留现有布局。
- **检查**：从 Desktop 新建项目、导入资料、对话、检索、授权写文件，退出重开继续。生成和审批中分别取消、切换/关闭项目，确认旧事件与批准不影响当前项目；资料导入保持已有关闭护栏。
- **通过标准**：用户无需开发验证入口即可完成核心闭环；流式文本和最终结果一致，保存成功不能误报失败；桌面业务不再依赖旧 Agent 链路。
- **依赖**：M1～M4。这是第一份可完整人工试用的新架构 Desktop 成果。

#### M6：Web 搜索与访问可用

- **交付**：直接加载 pi-web-access@0.44.0，开放 web_search、fetch_content、get_search_content；采用无 Key 的 Exa 公共 MCP 与 HTTP，软件配置控制开关、超时和正文首段长度。边界见 [Web 工具接入](./PI_WEB_ACCESS_DESIGN.md)。
- **检查**：在 Desktop 请求搜索资料并打开结果，检查可追溯的来源；首次搜索、新站点、公开重定向均无需授权。断网、超时、超大响应时给出明确结果并能继续对话。
- **通过标准**：使用实际服务完成搜索与读取；不把账户操作或远端修改混作公开读取；结果不自动导入项目，也不隐式上传项目内容。
- **依赖**：工具基础依赖 M3，完整 Desktop 演示依赖 M5。当前搜索服务为 Exa 公共 MCP。

#### M7：清理旧实现并交付安装包

- **交付**：删除旧 Loop、Tool Runtime、压缩机制、Conversation/SQL 会话持久化、model-providers 和 CLI；同步依赖、构建入口及现状文档；提供 Windows 安装包。
- **检查**：安装构建产物，从新项目完成资料、对话、工具授权、Web、压缩和退出恢复闭环；核对依赖与源码中没有仍被生产入口使用的旧运行链路。
- **通过标准**：format、lint、typecheck、完整测试、Desktop 构建和打包通过；Windows 安装版人工验收通过；M0～M6 无未解决的验收阻塞项。
- **依赖**：全部前置里程碑。旧代码随新链路替换及时删除，本阶段收尾清理，不把清理全部拖到最后。

### 0.3 每次里程碑交付的记录

交付时在本节状态表更新为“已实现，待检查”或“已验收”，并提供：对应提交、启动/演示步骤、固定验收样例、预期结果、实际检查结果和剩余问题。自动检查通过与用户人工检查分别记录；尚无用户确认时，不代替用户标记人工验收通过。

M0～M4 可以检查测试输出、实际文件和模块结构；M5～M7 必须提供可操作的 Desktop 成果。每阶段运行 format、lint、typecheck 及相关测试；仅结构搬迁不新增镜像测试。未通过的验收项保持可见，影响后续阶段时先解决，不以继续开发掩盖缺口。

### 0.4 M0 交付记录

2026-10-20：M0 验证入口已提交 `3fbcc28`，用户已授权继续 M1。M0 提交中的生产 Desktop 仍使用旧 Agent，没有数据库重构或会话切换。

**固定制品**：npm `@earendil-works/pi-coding-agent@1.3.0`、`@earendil-works/pi-ai@1.3.0`、`typebox@1.3.27`，由根 package.json 和 lockfile 固定；不引用本地 pi checkout。Node 最低要求随 SDK 提高为 22.19，当前实际验证为 Windows x64、Node 26.2.0 和 Electron 43.1.0 内置 Node 24.18.0，未实测最低版本及其他操作系统。

检查入口：

```sh
npm run test:pi                 # 六项 SDK 集成验证
npm run validate:pi             # Node 验证，保留 JSONL、损坏样例和 report.json
npm run validate:pi:electron    # 编译后在无窗口的真实 Electron Main 进程运行同一套验证
```

后两个命令打印本次证据目录 `.npm-cache/pi-sdk-m0/node-*` 或 `electron-*`；目录被 Git 忽略，可直接检查其中的报告和项目文件。Electron 入口在 app ready 后加载 SDK；加载失败记录到本次目录的 electron-error.log，并以非零状态退出。

| 检查项     | 已验证结果                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 资源与配置 | 放置项目/agent 目录中的扩展、skills、提示词、AGENTS 与设置干扰样例，均未载入；模型及工具来自显式配置，凭据与模型目录存储使用内存实现。                    |
| 工具执行   | 内置 read、自有 ToolDefinition、多轮与嵌套调用、tool_call 阻止、非法类型拒绝和流式文本一致性通过。                                                        |
| 取消       | abort 后等待 prompt 和 SDK 空闲，同一 Session 可以再次发送。                                                                                              |
| 存储与压缩 | 首条消息前不创建 JSONL；标题和项目标记使用原生条目；实际调用 SDK 摘要压缩，原始历史条目保留，重开后 sessionId、标题、归属标记和压缩记录可恢复并继续对话。 |
| Electron   | 真实 Main 进程完成相同六项验证，未打开产品窗口或调用远程模型。                                                                                            |

本阶段确定三项接入限制，并以探测样例保留：

- **M3**：pi 的 cwd 不限制内置 read 访问外部路径；必须接入项目公共文件边界。探测仅读取隔离目录中的兄弟样例文件。
- **M3**：tool_call 修改参数后不自动重新校验；CleoDoc 必须在最终执行边界校验实际参数，并保证授权对象对应最终目标。
- **M2**：原生恢复静默跳过坏行，打开缺换行的半行文件还会追加换行。必须在调用原生 open 前验证 JSONL、保留损坏文件并报告错误，不能把 SDK 的容错当成完整恢复策略。

实现位置：[宿主装配](../packages/agent/src/pi-validation/host.ts)、[工具探测](../packages/agent/src/pi-validation/tool-checks.ts)、[资源与会话探测](../packages/agent/src/pi-validation/session-checks.ts)、[集成测试](../packages/agent/src/pi-validation/pi-sdk-validation.test.ts)、[Electron 入口](../scripts/pi-validation-electron-main.mjs)。这些是 M0 验证代码，未从 agent 公共入口导出，不构成未来宿主或授权实现。

本阶段未验证真实供应商兼容、生产 UI、安装包、磁盘满和断电恢复；分别按 M2、M4、M5、M7 的范围落实，不以 fake 模型结果代替。

自动检查：六项 SDK 集成验证和 Node/Electron 验证通过；现有完整测试 53 个文件、216 项通过，Desktop 构建通过。完整测试在 Windows 沙箱中受文件系统权限限制，改在正常权限下运行相同测试通过，未调整业务安全检查或既有测试超时。

### 0.5 M1 交付记录

M1 已提交 `c963398`，用户已授权进入 M2。本阶段暂留 Schema v12 版本号；资料表统一为 material 命名，旧资料数据库结构明确拒绝，不做转换。其余项目格式保持现状，不执行 M2 的数据库重构，也未改 UI 布局或替换生产 Agent。CLI 仅更新现有导入和装配，未新增功能。

| 成果           | 代码与边界                                                                                                                                                                                                                    |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 共享文件能力   | `packages/filesystem` 接管 safe-path、atomic-file；project 与 material 共同使用原有路径和原子写入规则。                                                                                                                       |
| 项目生命周期   | `ProjectService` 通过注入创建存储与业务服务，统一创建/打开/切换/关闭，open 返回 `ProjectRuntime`；project 生产源码不导入具体数据库、Electron、pi SDK 或 GGUF。`ProjectRuntime` 管理项目任务、取消、等待完成及资源关闭。       |
| 资料与检索用例 | 资料管理与查询统一归入 project 的 `MaterialService`；导入、事实保存、投影同步、资料重命名/删除及面向工具的检索集中维护。                                                                                                      |
| 专业能力注入   | material 提供资料规则、解码、索引与 `createMaterialCapabilities`；存储和索引由宿主装配注入。删除 material → project 的生产依赖，不再由资料服务打开项目或数据库。                                                              |
| Desktop 接线   | 资料导入、自动 Embedding、失败清理和历史由 MaterialService 管理，ProjectRuntime 跟踪任务与关闭资源；Main 注入技术适配器和激活前状态保存回调，绑定监听与投影，不再编排项目生命周期。旧 Agent 工具直接使用 project 的业务服务。 |
| 关闭边界       | 关闭先拒绝新任务与尚未开始的任务，再等待已接受工作，最后释放资源；监听只转发当前作用域事件。现有导入关闭护栏保留，导入历史仍为运行期内存。                                                                                    |

代码检查入口：[项目运行环境](../packages/project/src/project-runtime.ts)、[资料管理与查询](../packages/project/src/material-service.ts)、[专业能力适配](../packages/material/src/material-capabilities.ts)、[Desktop 装配](../apps/desktop/src/main/desktop-project-runtime.ts)。现状模块图已同步[技术架构](./TECHNICAL_ARCHITECTURE.md)。

```sh
npm test -- packages/project/src
```

沿用项目、文档、资料和检索的既有行为测试，资料测试随服务移到 project。[关闭回归测试](../packages/project/src/project-runtime.test.ts)验证关闭时排队写入不得落盘，且已开始的工作在资源关闭前结束；不为目录移动和调用链调整新增测试。

ProjectService 采用候选项目准备成功后再替换的切换顺序；独占写入、新格式和旧数据库代码删除在 M2，旧 Chat/Conversation 和 Tool Runtime 在后续阶段替换，不将这些标成 M1 已完成能力。

自动检查：format、lint、typecheck、完整测试（54 个文件、218 项）、TypeScript 构建与 Desktop 构建通过。未执行安装包或 GUI 人工验收。

### M2 实施记录（已提交 30b8e48）

- 数据库直接建立 v1，只有 database_meta 与资料索引；旧对话、压缩、模型审计、指令历史 Repository 和历史 migration 已删除。项目清单迁至 .cleo/project.json，format=cleodoc-project、schemaVersion=2。
- ProjectService 通过注入取得跨进程独占锁，关闭所有任务/宿主/数据库后最后释放；旧项目不改写，缺库先核验事实再建库，坏库只在显式恢复时保留原件后重建。
- 指令为安装 system.md、用户自选完整替代文件、单份项目 INSTRUCTIONS.md；不建历史与数据库副本。原生 SessionManager 负责持久化，校验、隔离、移动恢复与文件同步已接入；M4 调整为 PiSessions 直接使用，删除中间存储管理层。
- 为删除 SQL 依赖，旧 Loop/压缩/Tool Runtime 及对应旧语义测试在本阶段一并移除；M3 建设 pi 工具，M4 组装生产运行，M5 接回 Desktop。M2 时旧聊天入口返回 FEATURE_UNAVAILABLE；M5 已恢复 Desktop 原生聊天。CLI 聊天停用，不新增 CLI 能力；M5 已替换设置页的 model-providers 依赖，剩余旧 CLI 在 M7 清理。
- 验证：`npm run test:m2` 覆盖 20 个专项用例；全量 49 个文件、202 个测试通过。format:check、lint、typecheck、Core 构建、Desktop 构建与现有 Electron/pi 六项验证均通过。AGENTS.md 未改动。
- 检查入口与边界见数据库设计末节。专项测试使用真实 SDK 与 SQLite、fake 模型，不代替真实供应商、安装版或断电验收。

### M3 实施记录

- 新增 agent-tools，集中提供 list_documents、read、write、edit、list_materials、search_materials、read_material_context。文件工具复用 pi 的原生定义和 Operations；资料/RAG 复用 MaterialService，没有新的 Tool Runtime 或业务副本。
- 工具显式声明是否授权。高风险调用按次构造对象保存已核验参数，通过模板显示实际目标，以无参 getAuthKey() 定义批准范围；ApplicationApprovals 按项目、工具和键保存程序内“总是允许”。
- 实际 execute 入口重新校验 hook 后的参数，固定本次快照，绑定项目/原生取消；等待可取消，迟到批准不执行、不缓存。嵌套调用由 pi 原生分发并通过相同边界。
- 正文保存增加 expectedContentHash 前置条件、应用内写队列和提交前复检；Markdown 可写、TXT 只读。批准不能绕过目录、符号链接与并发版本检查，提交后取消按已保存结果返回。
- 验证：29 个 M3 专项用例通过；全量 52 个文件、231 个测试通过。format:check、lint、typecheck、Core 构建和 Desktop 构建通过；AGENTS.md 未改动。
- 工具接入清单、源码关系与验收入口见 [工具接入与授权](./TOOL_CALL_DESIGN.md)。专项验证采用真实 SDK/SQLite 与 fake 模型，不新增 Desktop 可见 UI，不提前接入真实模型或 Web。

### M4 实施记录（已提交 ac831fa）

- project 的 ChatService 集中 Session 业务；agent 的 PiSessions、createConfiguredAgentSession 和 pi-model 接入原生运行、明确模型与内存凭据。新的对话链路不调用旧 Provider 或 SQL 消息存储。
- PiSessions 直接使用原生 SessionManager，删除 SessionStore，文件校验独立为函数。一个 Map 缓存原生 manager/agent 和每条 Session 的运行状态；跨 Session 并行，同一 Session 操作互斥。环境更新使用原生接口，复用实例；项目关闭和闲置回收释放空闲对象，空白 Session 不落盘。
- 每轮读取当前指令并固定配置；工具列表在 createAgentSession 中显式注册和启用。同一 Session 仅一个生成/压缩操作，正文写入按文件排队并核对版本；取消和关闭等待原生空闲与保存检查。
- 手动、阈值和溢出压缩走 pi；先采用 pi 默认摘要实现，不增加压缩扩展或额外工具结果投影。完整当前分支历史从原生条目投影，不再保留旧 Conversation/分段 Session 契约。
- agent.compaction 改为原生 enabled/reserveTokens/keepRecentTokens；旧分段摘要参数删除。旧 context 预算字段暂供历史 UI/CLI，新的 pi 链路不读取，M7 清理。
- 真实模型入口只操作合成样例，先要求进程凭据和明确的样例写入批准。本次未提供开发验证凭据，尚未执行真实供应商/GGUF 验收，不代替用户勾选通过。
- 重写阶段验证：M4 专项覆盖 35 个用例，全量 55 个文件、262 个测试通过；format:check、lint、typecheck、Core 构建、Desktop 构建通过。真实模型入口在缺少凭据时按预期拒绝，未发起远程请求。AGENTS.md 未改动。
- 后续精简：流适配改为 sanitizePiStreamErrors，仅脱敏错误并保留部分输出；请求超时、输出限制和取消复用原生能力。25 个对话相关回归通过，涵盖首次/复用实例的请求超时、原生输出上限、错误正文保留、取消和压缩；格式、lint、类型检查及 Core/Desktop 构建通过。
- 代码位置、注册流程、故障语义和验收步骤见 [pi 主笔对话运行](./PI_CHAT_RUNTIME_DESIGN.md)。

### M5 实施记录（已提交）

- Desktop 生产入口装配 PiSessions 与项目 ChatService，随 ProjectService 生命周期打开/关闭；删除聊天和设置页对旧 ProviderService 的依赖，不新增平行业务服务。
- Typed IPC 与 Renderer 全面使用 Session，命令和事件按项目、Session、requestId 隔离，独立 approvalId 接回三种决定。取消、关闭和迟到事件不会批准其他请求。
- 每 Session 保存草稿和运行视图；允许 A/B 并行、分别停止；设置导航保留工作区。原生 firstMessage 用于未命名预览，完整历史包含工具证据和压缩条目，重开仍可查看。
- 现有布局增加改名、压缩、停止、进度与完整授权消息；文件工具结束后重新读取打开的正文。模型设置改为明确目录选择，安全凭据只供匹配 Provider。
- 修复审批取消时原生凭据准备的错误覆盖取消结果；同文件写队列按提交顺序登记目标，不降低版本与路径检查，不阻塞其他文件。
- 验证入口为 `npm run test:m5` 与 `npm run validate:m5:electron`。后者通过真实隐藏 Electron 窗口点击完整链路并输出截图/报告；自动推理均为 fake。真实供应商/GGUF 与安装版仍待人工验收，Web 工具留在 M6。
- 验证结果：全量 57 个文件、272 个测试通过；format:check、lint、typecheck、Core/Desktop 构建通过；真实隐藏 Electron 窗口的 10 项检查通过，报告和截图保存在 `.npm-cache/desktop-m5/`。
- 具体结构和边界见 [Desktop 与 pi 对话接入](./DESKTOP_PI_CHAT_DESIGN.md)。AGENTS.md 未改动。

### M6 实施记录（已提交）

- 固定上游插件版本；agent.openProjectAgent 统一加载插件和装配工具，Desktop 不直接调用 Web 初始化函数。原生 ExtensionFactory 显式注入各 AgentSession；继续关闭环境自动发现，仅注册三个低风险工具，不增加 Web Service 或另一个缓存/会话模型。
- 搜索与公开页面无需审批。工具参数收窄为当前能力；私网、跳转、URL 凭据、文件协议、跨 Session 结果 ID 及响应大小有验证。插件事件负责缓存持有/恢复，项目关闭及闲置回收先执行原生关闭事件。
- `npm run test:m6` 使用真实 SDK/插件/本地存储与 fake 推理和 HTTP。`npm run validate:m6` 检查真实 Exa 搜索、RFC 正文和缓存后续片段。`npm run validate:m6:electron` 检查真实桌面 UI、Preload、IPC、三工具展示、零审批及 JSONL 重开；推理和 HTTP 为固定样例。
- 本阶段不启用账户、认证浏览、图片/PDF/视频、浏览器自动化、远端写入、资料自动导入或供应商切换。真实模型自主选择 Web 工具与安装版继续由用户检查，M7 未完成。

### M7 实施记录（最终人工发布门待完成）

- 复查旧 CLI、model-providers 与自研执行/SQL 对话链路，源码、依赖和生产入口均已移除。没有为名称相近的原生消息检查或 SDK 验证代码新增替代层。
- Windows NSIS 安装包与实际运行包检查入口已具备；检查使用真实生产 Main/Preload/IPC、真实 GGUF/Worker/SQLite 与安全凭据存储，覆盖工具授权、Web、原生压缩与进程重启恢复。推理和公开 Web 传输为固定样例。
- 修复发行验证发现的 Web 插件失败信息泄露，新增功能回归测试；没有为装配、脚本拆分或类型改动增加单元测试。
- 操作、报告与未完成的人工发布门统一见 [pi 迁移发行与验收](./PI_RELEASE_VALIDATION.md)。不自动安装或覆盖用户现有应用，不宣称真实远程模型、人工安装和全部平台已验收。

### M5 后首次扫描（清理前记录）

- 已删除无生产调用的 ChatInputController、对应测试与导出；不移动到 Desktop 形成重复状态管理。
- 仓库扫描发现旧上下文预算、LLM 调试事件与日志、未使用的 CLI/测试辅助函数，以及单份项目指令方案遗留的版本类型。当时其余项仅报告，后续已按用户批准整体清理。
- CLI、旧 Provider 和关联配置随后已按用户批准提前清理；动态 Worker、pi 验证入口与 UI 基础组件保留，M7 继续负责安装包与最终验收。
- 删除后验证：56 个测试文件、271 个测试全部通过；format:check、lint、typecheck、Core/Desktop 构建通过。AGENTS.md 未改动。

### 审计清单清理（待检查）

- 按用户批准删除审计列出的无用途代码，连同旧 CLI、model-providers、发行脚本与工作流、根 bin/npm 命令一起清理。
- 删除 context 预算、streamIdleMs 和旧日志 debug.enabled 的默认值、Schema、覆盖入口和修复逻辑；配置测试保留当前有效行为。只保留新 Session 历史使用的 ModelUsage，归入 chat 契约；CLI 退出码映射随入口删除。
- 保留动态 Embedding Worker、pi 验证脚本与 UI 基础组件，不新增替代框架或兼容层。README、软件配置和架构已同步。安装包、真实模型/GGUF 和 Web 验收未因此标记完成。
- 清理后验证：全量 50 个文件、252 个测试通过；format:check、lint、typecheck、Core/Desktop 构建通过；M5 真实隐藏 Electron 窗口的 10 项检查通过（fake 推理）。AGENTS.md 未改动。

## 1. 版本策略

- **v0.1：CLI 核心 MVP，已完成。** 已通过 LLM 创作、资料管理、本地 RAG、持久化恢复和跨平台 CLI 发行闭环验收。
- **v0.2：Electron 桌面产品收尾，已完成。** 已以现有 Electron + React 界面完成稳定性、安全性与 Windows 安装包验证；不再用当前手写 UI 体系新增复杂页面或交互。
- **v0.3：桌面 UI 基础与能力迁移。** 接入 Tailwind CSS、shadcn/ui 和 Radix UI，迁移现有 v0.2 页面，并完成原 v0.2 尚未实现的长任务、上下文、Tool 状态、索引与检索界面。
- **v0.4：创作工作室。** 接入 TipTap 与 CDM 编辑适配，并引入 Git 版本控制、版本历史、恢复与语义 Diff。

v0.2 至 v0.4 都复用同一套 Core/Application Service。Renderer 不复制项目、数据库、RAG、Provider 或模型调用逻辑。

## 2. 已完成基线

| 能力                                         | 当前状态         | 后续安排                                                                                                   |
| -------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------- |
| CLI、项目与安全文件读写                      | 完成             | Desktop 与 CLI 继续复用同一 Application Service。                                                          |
| SQLite、资料解析、Chunk、FTS、Embedding、RAG | 完成             | v0.3 补索引状态、检索和恢复界面。                                                                          |
| OpenAI-compatible Provider 与安全密钥保存    | 完成             | v0.3 迁移设置界面；新 Provider 另行规划。                                                                  |
| Conversation、Session、Reasoning 与流式输出  | 基础桌面界面完成 | v0.3 补压缩、Session、重试与上下文状态界面。                                                               |
| Tool Runtime 与 `ask` 授权                   | 基础桌面交互完成 | v0.3 补 Tool 执行状态展示。                                                                                |
| Markdown/TXT 作品与资料阅读                  | 完成             | v0.4 与编辑器一起重新规划写入与编辑。                                                                      |
| 资料导入、重命名、删除与自动索引             | 完成             | v0.3 补索引重建、检索和失败恢复界面。                                                                      |
| 资料导入进度与导入历史                       | v0.3 完成        | 状态栏任务槽、资料区导入历史、阶段高光提示、失败清理与切换护栏已实现；文件夹批量导入与逐文件进度另行规划。 |
| 当前 Electron + React 桌面外壳               | v0.2 完成        | Windows 安装包已完成构建、安装和实际使用验证；v0.3 迁移至统一 UI 框架。                                    |

### 2.1 v0.1 CLI 核心 MVP 的历史范围与闭环

v0.1 已完成开发和发布闭环验收，是后续桌面产品复用的 Core 基线。

v0.1 按重要性排序只有三个核心目标：

1. 调用 LLM API，与模型沟通，并将生成结果安全保存为项目文档。
2. 资料管理：添加、删除、查看、编辑创作资料。
3. LLM 通过受控的本地 RAG Tool 检索导入资料，并通过文档 Tool 读取正文，再继续创作。

核心闭环必须能够通过 CLI 完整演示：

```text
创建项目 → 添加资料 → 建立索引 → 与 LLM 对话
→ LLM 调用 RAG Tool 检索资料 → 调用文档 Tool 读取正文
→ 保存生成文档
→ 重启 CLI → 基于已保存内容继续创作
```

v0.1 明确不做：Electron、React、TipTap、Git 版本界面、语义 Diff、关系图、自动事实抽取、完整阶段审批、多人协作、云同步、OCR、ANN 向量索引和自动长篇生成。接口可以为后续能力预留，但不得因此阻塞核心闭环。

以上为已完成历史范围，不恢复 CLI 维护要求；当前迁移优先级与 Desktop 范围以第 0 节为准。

## 3. v0.2：Electron 桌面产品收尾（已完成）

### 3.1 版本目标与边界

v0.2 已完成以下可稳定使用的 Windows 桌面闭环：

```text
创建或打开项目
→ 查看 Markdown/TXT 作品
→ 导入并查看 Markdown/TXT 资料
→ 配置 OpenAI-compatible Provider
→ 与主笔对话并使用现有 Tool 授权
→ 重启应用并恢复项目与 Conversation
```

v0.2 不再新增需要复杂交互或新视觉组件的界面，包括长任务详情、取消与重试界面、Session 与压缩界面、Tool 执行状态、索引状态、手动检索和检索结果浏览。这些内容统一迁移至 v0.3，在 UI 框架稳定后开发。

正文编辑、TipTap、CDM 正式迁移、Draft、文本统计、Git、版本历史和语义 Diff 不属于 v0.2。

### 3.2 Electron 兼容性、隔离与安装包

**状态：已完成。** 已完成 Electron + React 工程、开发版启动、桌面构建、Renderer/Preload/Main 分层、sandbox、context isolation、Typed IPC、单活动项目生命周期和项目级资源释放。

已完成的发行与验证：

- 已接入 `electron-builder`，并提供 `npm run package:desktop` 与 `npm run package:desktop:dir`。
- 已配置 Windows NSIS、macOS DMG 和 Linux AppImage 目标，以及 `release/desktop` 输出目录。
- 已将默认配置与两个 GGUF Embedding 模型作为 `extraResources` 放入安装版 `resources` 目录。
- 已将 `node-llama-cpp`、sqlite-vec 及其平台原生依赖纳入生产依赖和 ASAR unpack 规则。
- Windows x64 目录包已验证包含默认配置、模型和解包后的原生依赖，并成功完成一次隐藏窗口启动检查。
- Windows x64 NSIS 安装器已成功生成，启用确认安装与安装目录选择；当前安装器约 438 MB，未签名。
- 已新增跨平台桌面制品 CI 工作流，在 Windows、macOS 和 Linux 原生 Runner 上构建并归档各自的默认制品。
- 已由用户在 Windows 上完成安装包构建、安装和实际使用验证。

macOS DMG、Linux AppImage、应用签名、公证与自定义应用图标不属于本次 v0.2 完成依据；进入相应平台的正式发行时再单独验证。

### 3.3 现有界面稳定性与发布验证

**状态：已完成。** 已完成项目创建、打开、最近项目、独立项目首页、作品/资料阅读、资料管理、Provider 配置、Conversation、流式 Reasoning、Tool 授权和底部状态栏布局，并完成 Windows 安装版实际使用验证。

已验证的行为：

- 现有 v0.1 项目可原样打开，不静默迁移或改写作品与资料。
- `.md`、`.txt` 作品与资料正确显示中文、英文、Emoji 和原始换行，不执行 Markdown 中的危险内容。
- 资料导入、重命名、删除、自动切片和 Embedding 保持现有业务语义。
- Conversation、草稿、Reasoning 与 Tool 审批在重启、切换项目和失败时保持既有隔离与恢复规则。

### 3.4 v0.2 完成确认

已使用真实 Windows 桌面发行物完成：

1. 创建或打开现有项目，并查看 Markdown/TXT 作品。
2. 导入、查看、重命名和删除中英文 Markdown/TXT 资料。
3. 配置 OpenAI-compatible Provider，与真实模型对话并恢复 Conversation。
4. 让模型调用既有 RAG/文档 Tool，并完成一次需要授权的写入 Tool 决策。
5. Windows 安装包完成构建、安装和实际使用验证。

完成确认：没有跨项目泄漏；未经授权的操作不会写入；失败、取消和退出不会损坏事实源；Desktop 不复制 v0.1 Core 逻辑；CLI 行为不回退。

## 4. v0.3：UI 框架接入与能力迁移

### 4.1 UI 框架基线

**状态：阶段一至阶段四已完成。** Renderer 已接入 Tailwind CSS 构建插件、shadcn CLI 配置、主题 token、启动初始化、最小基础组件集和主题设置入口；除已获授权的设置页主题下拉菜单外，页面迁移尚未开始。

技术方案固定为 **Tailwind CSS + shadcn/ui + Radix UI**：

- Tailwind CSS 提供构建期样式生成、响应式布局与 token 消费。
- shadcn/ui 将实际组件源码纳入仓库，作为 CleoDoc 可维护的基础组件层；按需添加，不批量引入页面模板。
- Radix UI 提供菜单、弹窗、Popover、Tabs、ScrollArea、Select、Tooltip 等无障碍交互原语；不另行维护与 shadcn 重复的通用组件体系。
- 使用语义 CSS token 建立 Light、Dark 和 System 三种主题选择；所有页面使用语义 token，不直接绑定具体颜色。
- “毛玻璃感”使用不透明渐变 surface、边框和阴影实现；不以真实透明或 `backdrop-filter` 作为产品基础视觉，避免性能和跨平台渲染差异。

阶段一实现约束：

- Tailwind 的 Vite 插件只注册到 Electron Renderer；Main、Preload、CLI 和 `packages/*` 不引入 UI 运行时依赖。
- `components.json` 与 `apps/desktop/src/renderer/src/components/ui/` 作为 shadcn 源码的唯一配置和目录位置；基础组件只在得到明确 UI 授权后按需接入业务页面。
- Renderer 使用 `@` 指向 `apps/desktop/src/renderer/src` 的构建与 TypeScript 别名；`cn()` 位于 `lib/utils.ts`。
- Tailwind 样式继续由 `index.html` 外链加载，以保持严格 CSP；页面迁移完成后导入 Preflight，并以语义 token 统一原生控件的基础重置和边框颜色。

已完成的主题基础：

- `state.yaml` 保存 `light`、`dark` 或 `system` 的主题偏好，缺省为 `system`；它与当前项目、最近目录和最近项目保持同一应用状态事实源。
- Main 在创建窗口前解析主题并设置窗口背景；Preload 只暴露经过 Schema 校验的主题启动信息与系统主题变化事件。
- Renderer 在首次 React 渲染前设置 `data-theme`，避免未来消费 token 的页面出现错误主题首屏。
- Tailwind CSS 已定义 Light/Dark 语义颜色、字体、字号、行高、圆角、间距、阴影、层级与动效 token；视觉 token 不依赖透明背景或 `backdrop-filter`。
- 窗口菜单新增“外观 → 主题”，设置页新增“外观 → 主题”下拉菜单；两处都使用同一应用状态，保存后立即更新窗口与 Renderer，System 模式继续响应操作系统主题变化。

已完成的基础组件：

- 已按需生成 Button、Input、Textarea、Select、Tabs、Dialog、AlertDialog、DropdownMenu、Popover、Tooltip、ScrollArea、Progress、Badge 与 Toast（Sonner）源码，并集中放在 `components/ui/`。
- 已引入 Radix UI、`class-variance-authority`、`tailwind-merge`、`clsx`、Sonner 与 `tw-animate-css`；不导入组件库模板、页面或示例数据。
- Toast 监听 CleoDoc 已有的 `data-theme`，不使用 `next-themes` 或浏览器存储建立第二套主题状态。
- 除已获授权的设置页主题下拉菜单外，组件尚未导入现有业务页面；现有手写页面继续保持原状。

仍需实现：

- 为组件增加键盘导航、焦点管理、屏幕阅读器语义和高对比度验证。

当前手写页面将在 4.2 的页面迁移时开始消费 token；本阶段不为旧页面重复替换颜色或布局。

检查点：

- 主题偏好可持久化；窗口菜单与设置页可切换 System、Light、Dark，System 模式在启动和操作系统主题变化时解析为 Light 或 Dark。
- 组件仅从 Renderer 使用，不向 Main 或 Core 引入 DOM、Tailwind 或 UI 依赖。
- 弹窗、菜单、焦点陷阱和快捷键不破坏 Electron 窗口菜单与 TipTap 未来的编辑器焦点。
- 产物不包含未使用的整套视觉组件库或页面模板。

### 4.1.1 阶段五：验证、文档与迁移交接

**状态：已完成。** 已完成 UI 框架基线的静态检查、完整自动化测试与桌面构建，并同步本计划和桌面 UI 结构设计。

交接结论：

- Renderer 在严格 CSP 下继续以 HTML 外链方式加载既有 CSS 与 Tailwind CSS；自动化测试确认 Tailwind 样式未改为 Renderer 注入。
- Renderer 在首次 React 渲染前从 Main 读取已解析的主题并写入 `data-theme`；自动化测试确认主题启动顺序，避免首次渲染使用错误 token。
- 后续页面迁移只能从 `components/ui/` 按需引入基础组件，继续复用既有业务组件、Application Service 和 Typed IPC；不得为迁移复制项目、资料、聊天或主题状态。
- 目前唯一的业务页面接入是已获授权的设置页主题下拉菜单；其余页面仍保留手写 UI，按 4.2 的顺序和单页验收迁移。
- 每个页面迁移完成前至少执行 `npm run format:check`、`npm run lint`、`npm run typecheck`、相关功能测试、`npm test`、`npm run build` 与 `npm run desktop:build`。

### 4.2 现有 v0.2 页面迁移

**状态：已完成。** 阶段一至阶段七“收尾、清理与发布验证”的自动验证已完成；安装版的人工视觉与交互检查继续作为 v0.3 发布门执行。

已完成的窗口级迁移：

- `App` 继续作为唯一的 `DesktopShell`，以 Tailwind utilities 建立标题栏、应用主体和状态栏的三行布局；不创建平行外壳或全局状态。
- `WindowTitlebar`、全局导航、功能区容器和状态栏已改用语义 token 与 Tailwind utilities；标题栏原有独立 CSS 已删除。
- 保持既有标题栏菜单、作品/资料/设置切换、项目标题和“就绪”状态，不增加新的可见入口或业务行为。
- 未打开项目时的项目首页已迁移至 Tailwind、Button 和 Input；保留初始 DeepSeek API Key 配置、新建项目、打开项目及其失败反馈的既有业务链路。
- 创作工作区已迁移为 Tailwind 三栏 Grid；作品/资料左栏、中间文档区和右侧聊天区只替换各自容器，继续保留既有共享文档与聊天实例。文档区不再为已删除的 `reader-footer` 保留第三行高度。
- 作品目录、资料列表、资料导入/重命名/删除控件、共享标签栏和 Markdown/TXT 纯文本阅读区已迁移至语义 token 与 Tailwind；文件读取、目录监听、资料操作和标签页状态保持既有逻辑。阅读区继续由自身滚动容器承载长文档。
- Conversation 列表、当前对话消息流、Reasoning 折叠、聊天输入与发送、Tool 授权按钮及其选项菜单已迁移至语义 token、Textarea、Button 与 DropdownMenu；Conversation、流式消息与 Tool 审批业务链路保持既有逻辑。
- 设置导航、当前 DeepSeek API 配置表单和主题选择已迁移至语义 token、Button、Input 与 Select；API Key 掩码、保存状态、系统安全存储提示和主题持久化保持既有逻辑。
- 已删除被替代的页面级手写样式与旧资源引用；`styles.css` 仅保留 Tailwind 未启用 Preflight 时所需的根节点尺寸、字体继承和窄窗口导航宽度基线，避免重复主题与页面视觉体系。
- 已通过 `npm run format:check`、`npm run lint`、`npm run typecheck`、`npm test`（52 个测试文件、206 个测试）、`npm run build`、`npm run desktop:build` 和 `git diff --check` 自动验证。

迁移原则：

- 先迁移基础组件和主题，再迁移页面；不在同一页面长期混用旧手写通用控件与新组件体系。
- 保留既有 Application Service、Typed IPC、项目隔离和业务行为；迁移不引入平行状态模型。
- 不依据组件库的模板自动增加导航、按钮、空状态、数据卡或功能入口；新增可见元素仍需用户授权。
- 迁移完成后删除被替代的通用 CSS 与重复组件，避免双重主题和样式优先级冲突。

检查点：现有 v0.2 端到端闭环、项目切换、草稿保持、资料操作和 Tool 授权行为不回退；发布前还需在安装版中人工确认 Light、Dark、System 主题和各工作区的实际视觉与交互表现。

### 4.3 长任务、上下文与 Tool 状态界面

**状态：部分完成。** 资料导入的进度显示与导入历史已完成；聊天生成、上下文压缩、索引重建和 Tool 执行状态界面尚未开始。导入历史的交互规则以[桌面 UI 结构设计](./DESKTOP_UI_STRUCTURE_DESIGN.md) §4.5 和 §7.1.1 为唯一权威描述，本节只记录实施状态与验收顺序。

#### 已完成：资料导入进度与导入历史

| 层次           | 已实现内容                                                                                                                                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Core           | `MaterialService.addFile/addText` 接受可选阶段回调，依次上报`同步资料索引`、`提取内容`、`切片`；只报阶段不报数量，CLI 不传回调时行为不变。`embedIndex` 沿用现有进度回调入口，桌面侧只把它当作`生成索引`阶段的存活性信号。                                                      |
| 项目运行作用域 | M1 后导入历史由 `MaterialService/MaterialImportTracker` 持有，Main 转发当前作用域快照；保留最近 50 条记录，只存在于当前打开项目的内存，切换或关闭时清空，不写 SQLite、配置或新表。                                                                                             |
| Typed IPC      | 新增全量快照推送、快照查询和失败资料清理三个白名单通道，事件与入参均经 Schema 严格校验，额外字段被拒绝。                                                                                                                                                                       |
| Renderer       | 状态栏在有需要时渲染一个图标加阶段文本控件，点击在资料导航下切换导入历史展开与折叠并确认失败；资料区左栏拆为上下两部分，折叠后只保留底部一条标题行，进行中的行以自左向右高光扫过提示阶段，`prefers-reduced-motion` 下为静态文本。                                              |
| 失败与护栏     | 导入失败不再弹原生窗口，失败行是该失败唯一报告处并显示简短原因；导入过程中不提供取消；已写入项目的失败资料通过行尾清理按钮复用既有资料删除链路清除。打开项目、新建项目、打开最近项目、关闭项目和退出应用在切换前检查进行中的导入，并由一个原生询问框让用户选择保持现状或中止。 |

已验证行为：导入阶段事件序列为`同步资料索引`→`提取内容`→`切片`→`生成索引`，相同阶段不重复推送；重复内容短路时不上报`切片`；Embedding 失败行带可清理标识且不影响已落盘事实；清理后资料列表、全文检索和索引状态均为空，重复清理不报错；切换项目后导入历史为空。

本项的例外规则：导入任务不提供取消与重试，也不写入任何持久化历史；这是已确认的产品规则，不被下方发布门的“可取消、可重试”要求覆盖。

#### 剩余需要实现

| 任务                                                                                                     | 状态                                                                                               |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 为聊天生成、上下文压缩、Chunk/FTS 重建和 Embedding 建立统一的项目内任务状态、进度、取消与完成/失败事件。 | 未开始（资料导入任务表已给出项目内任务与快照推送的可参考形式，但不得为此提前建设通用任务中心）。   |
| 状态栏显示当前简短任务状态；详情、错误和重试使用统一的组件交互，不建设独立任务中心。                     | 部分完成（状态栏已具备导入一种任务槽与图标加阶段文本形态；其余任务、详情、错误与重试交互未开始）。 |
| 显示上下文预算、自动/手动压缩、压缩中状态、取消、失败重试和 Conversation 下的 Session。                  | 未开始（Core 已有`getContextStatus`、`compactConversation` 与 Session 仓储，属接线与界面工作）。   |
| 显示 Tool 的简洁执行中、成功、失败、取消和拒绝状态；不展示原始 Tool JSON。                               | 未开始。                                                                                           |

检查点：

- 项目切换或退出时，任务、审批和 Conversation Runtime 不跨项目遗留。（导入侧已覆盖：切换即清空任务表并有切换护栏；审批与 Conversation Runtime 侧待相应任务实现时验证。）
- 取消、压缩失败或 Tool 拒绝不删除已保存消息、旧 Session、资料或原文。（导入侧不适用取消；清理按钮只删除本次导入创建的资料，不触碰其他资料与原文。）
- Tool 授权仍仅限当前 Project、Conversation 和相同 Tool 版本；退出后持续允许失效。（未开始）

### 4.4 索引、Embedding 与检索界面

**状态：未开始。**

需要实现：

- 展示总体和单份资料的索引状态、Embedding 状态及必要错误信息。
- 触发现有 Chunk/FTS 重建和 Embedding 生成，显示进度、取消与重试。
- 提供当前项目范围内的普通、语义和混合检索界面，展示资料、命中范围、相关度和必要来源信息。
- 展示 Embedding 模型信息并提供现有测试能力。

检查点：

- 精确名称、资料原文和近义描述均可召回对应资料，且严格限定当前项目和 material 范围。
- 删除资料后 Chunk、FTS 和向量均不可再检索。
- 普通 UI 检索不持久化为模型证据审计；失败、取消和重建不修改原资料。

### 4.5 v0.3 发布门

1. Light、Dark 和 System 主题在安装版中正确恢复。
2. 所有既有 v0.2 页面已迁移至统一组件和 token 体系，业务行为不回退。
3. 可从 UI 观察、取消和重试聊天、压缩、索引与 Embedding 的相应任务。资料导入按 §4.3 的已确认规则不要求可取消与可重试，只要求阶段可见、失败可报告且失败资料可清理。
4. 可完成资料导入、索引、普通/语义/混合检索闭环；导入进度与导入历史已具备，仍缺索引重建与检索界面。
5. 可查看 Conversation 的 Session、上下文状态和简洁 Tool 执行状态。

## 5. v0.4：编辑器与 Git 版本控制

### 5.1 TipTap、CDM 与安全写入

**状态：未开始。**

需要重新评审并实现：正式 CDM v1、现有 Markdown 迁移策略、TipTap/ProseMirror 编辑器、CDM 双向适配、Draft、自动保存、文本统计、用户确认后的安全写入，以及作品创建和删除入口。

TipTap 是编辑器内核；shadcn/ui 和 Radix UI 只负责编辑器周边的工具栏、下拉菜单、浮层、标签页、确认框和状态反馈，不替代编辑器选区、命令或文档状态。

### 5.2 Git 版本、历史与语义 Diff

**状态：未开始。**

需要重新评审并实现：隐藏 Git 版本引擎、命名版本、安全恢复、版本历史、CDM 语义 Diff 计算和对比/恢复界面。

Git Application Service 可独立于 UI 开发；版本列表、恢复确认和 Diff 浏览必须复用 v0.3 的 Dialog、AlertDialog、Tabs、ScrollArea、Toast 和主题 token，不再建立新的组件体系。

### 5.3 v0.4 发布门

1. 作品可以在 TipTap 中编辑并安全写回事实源，失败不损坏原文。
2. CDM、编辑器与 Markdown 过渡策略可验证、可恢复且不静默丢失内容。
3. 用户可创建、查看、比较和安全恢复版本。
4. 语义 Diff 可解释地展示 CDM 级变化，不以文本 Diff 冒充语义结果。

## 6. 版本依赖与顺序

```mermaid
flowchart LR
    A["v0.2 稳定性与发行验证"] --> B["v0.3 UI 框架与主题"]
    B --> C["v0.3 现有页面迁移"]
    C --> D["v0.3 长任务、上下文、Tool 状态"]
    D --> E["v0.3 索引与检索界面"]
    E --> F["v0.4 TipTap 与 CDM"]
    F --> G["v0.4 Git 版本与语义 Diff"]
```

- v0.2 发布后不再扩展旧手写 UI，除缺陷修复和发布阻塞问题外不新增复杂界面。
- v0.3 基础组件和主题稳定前，不开始新的复杂页面；业务层和 Typed IPC 可先行，但不得以临时页面替代正式交互。
- v0.4 的 TipTap 和 Git 领域设计可在 v0.3 期间研究，但正式产品开发必须在 v0.3 UI 基线稳定后重新确认范围。

## 7. 后续版本候选范围

### 已确认后续需求：用户选择 Web 搜索提供商

状态：需求已确认，尚未排期；不纳入当前 M6 的实现范围。

- 用户可以自行选择 Web 搜索提供商，不再固定为 Exa。候选包括 Exa、Tavily、TinyFish 和无需 Key 的 DuckDuckGo，复用 pi-web-access 已有适配。
- 需要凭据的服务允许用户配置自己的 API Key，复用软件安全凭据存储；不将密钥写入项目或对话历史。
- 界面说明各服务是否需要 Key、免费额度及可用性限制；具体额度在实施时重新核实。
- 默认提供商、切换生效时机及是否提供备用服务路由，留待技术设计确认；不得静默切换用户选择的提供商。

当前三工具实现与边界见 [Web 工具接入](./PI_WEB_ACCESS_DESIGN.md)。

### 其他候选

以下能力不因本文件列出而自动获得版本范围，实施前必须重新规划：新 Provider 接入、跨厂商模型调用记录、统一问题诊断、知识图、事实抽取、阶段 Agent、文件夹批量导入、DOCX/PDF/EPUB、个人资料库、云同步、多人协作、OCR、插件和 ANN。

## 8. 变更交付检查

编码 Agent 在交付前必须确认：

1. 修改没有越过当前版本范围。
2. 原始文档或资料在失败路径下不会损坏。
3. 项目隔离和路径边界没有被绕过。
4. 新增索引和缓存可以从事实源重建。
5. RAG Tool 接入后，LLM 使用的检索证据可以还原；普通检索不持久化为审计日志。
6. 相关测试和静态检查已经运行，或明确列出未能运行的原因。
7. 产品行为、公共类型或架构发生变化时，相关文档已同步更新。
