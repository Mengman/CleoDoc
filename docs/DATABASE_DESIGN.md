# CleoDoc 数据库与项目存储设计

> **状态：M2 已提交 `30b8e48`。** 新项目格式 v2、数据库基线 v1；旧 SQL 对话存储已移除。Desktop 聊天暂时停用，M4 pi 运行服务层已实现、真实模型待验收；界面接入在 M5。
>
> 范围与阶段见[开发计划](./DEVELOPMENT_PLAN.md#02-里程碑交付与检查方式)，SDK、Session 和授权边界见[pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)。本次不兼容旧项目，不迁移、转换、回填或自动删除遗留数据。

## 1. 数据归属

SQLite 只保存资料检索投影和数据库归属信息。会话、指令、作品和资料各自只有一份事实源。

| 数据                                     | 事实源                                               | SQLite 中的内容                         |
| ---------------------------------------- | ---------------------------------------------------- | --------------------------------------- |
| 项目身份、名称、语言                     | `.cleo/project.json`                                 | 仅保存数据库所属项目 ID，用于打开时核验 |
| 正文                                     | `manuscript/` 中的 Markdown/TXT                      | 无正文副本                              |
| 资料正文与元数据                         | `materials/`、`sources/metadata/`                    | 元数据投影、Chunk、FTS、Embedding       |
| Session 身份、标题、消息、工具结果、压缩 | `.cleo/sessions/*.jsonl`，由 pi 管理                 | 无 Session 表、消息表或可写镜像         |
| 项目指令                                 | 当前项目的 `.cleo/INSTRUCTIONS.md`，只保留当前纯文本 | 无指令表                                |
| 默认系统指令                             | 安装自带的公共资源 `system.md`，默认不向用户展示     | 不复制到项目或数据库                    |
| 用户自定义系统指令                       | 用户单独设置的纯文本文件；软件配置只保存选用路径     | 选用后替代默认系统指令，不修改安装文件  |
| 任务、流式进度、资料导入历史、授权缓存   | 当前程序内存                                         | 不持久化                                |
| 模型设置、主题、凭据                     | 软件配置和系统凭据存储                               | 不写入项目数据库或 Session 自定义元数据 |

`project.sqlite` 整体可从项目清单、资料及元数据重建。模型身份和用量按 pi 原生记录读取，不另建模型调用审计表、日志文件或采集链路。普通检索不保存 Query、候选排序或排除项；实际发给模型的证据由 pi Tool Result 保留。

## 2. 项目格式与版本

### 2.1 目录结构

```text
<project>/
  manuscript/                         作品文件
  materials/                          资料 UTF-8 副本
  sources/metadata/<sourceId>.json     可移植资料元数据
  .cleo/
    project.json                      新项目清单
    project.sqlite                    可重建的资料投影
    write-lock.sqlite                 项目写入锁，不保存业务数据
    sessions/*.jsonl                   pi 原生 Session
    INSTRUCTIONS.md                   当前项目指令，UTF-8 纯文本
    derived/                          可重建的解析产物
    backups/                          显式备份或故障恢复副本
```

保留现有作品、资料和元数据目录的用途，不在数据库改造中引入正文新格式。根目录旧 `cleo.project.json` 不作为新项目入口；不会自动搬运旧项目的文件。

### 2.2 三种版本分别管理

| 对象       | 已确认值                                              | 含义                                                            |
| ---------- | ----------------------------------------------------- | --------------------------------------------------------------- |
| 项目清单   | `format = "cleodoc-project"`，`schemaVersion = 2`     | 与旧根目录清单区分，声明整套项目存储格式                        |
| 业务数据库 | `format = "cleodoc-project-db"`，`schema_version = 1` | 新数据库基线，记录在 `database_meta`；与旧 v12 不属于同一升级链 |
| pi JSONL   | pi 1.3.0 原生 Session 格式 `version = 3`              | 由 SDK 定义，CleoDoc 不自行升级或重写                           |

项目清单包含 `format`、`schemaVersion`、`id`、`name`、`language`、`createdAt`、`updatedAt`；ID 为 UUID，时间使用 UTC ISO 8601，语言沿用 `zh-CN`。不保存绝对根路径、Session 列表、标题副本或模型配置。

数据库版本从新格式的 1 开始，不命名为 v13，不保留旧 `schema_migrations` 和 v8→v12 升级代码。新基线正式发布后的 Schema 变化仍须提供前向 migration；本次旧数据清理不是以后取消 migration 的规则。

### 2.3 打开与创建

ProjectService 统一执行以下流程，Desktop 只提供技术依赖和窗口状态回调：

1. 以只读方式检查项目清单、文件边界、数据库格式和项目归属。缺少新清单、旧版本、结构不完整或归属不符时明确拒绝；不调用旧建库/升级逻辑。
2. 取得项目写入锁，在锁内复核清单和数据库，再打开业务连接。检查通过后才设置 WAL、初始化运行资源或更新索引。
3. 创建 MaterialService 和 Session/指令存储能力，再返回 ProjectRuntime。候选初始化失败时释放已取得资源，原活动项目继续可用。
4. 切换时，候选只进行验证和资源准备，不接受业务写入；旧 Runtime 停止任务并关闭后，新 Runtime 才能执行用户操作。同一应用仍只暴露一个活动 Runtime。
5. 关闭时先停止接收任务，结束审批等待并等待已接受工作，再关闭 SDK、资料能力和业务数据库，最后释放项目锁。

创建新项目只接受空目录。在锁保护下初始化数据库和初始指令文本，最后原子提交项目清单，清单成功提交表示项目创建完成。中途失败不伪装成有效项目，也不自动删除不属于本次创建的文件。

对于格式已验证的新项目，数据库缺失时可以在取得项目锁后重新建库，从校验通过的资料和元数据重建索引。数据库存在但版本不支持或归属不符时仍须拒绝，不能通过重建绕过格式检查。旧格式预检必须在任何 `mkdir`、建表、WAL 设置或会话打开之前结束，拒绝不改写旧项目。

## 3. SQLite 表结构

业务数据库包含 **5 张普通表和 1 张 FTS 虚拟表**。FTS 的内部影子表不计为业务表。

| 表                   | 职责                             | 可否重建             |
| -------------------- | -------------------------------- | -------------------- |
| `database_meta`      | 数据库格式、版本与项目归属       | 从新项目清单创建     |
| `material_sources`   | 资料身份、元数据和索引状态的投影 | 可从资料及元数据重建 |
| `material_chunks`    | 资料纯文本切片                   | 可重新解析和切片     |
| `material_chunk_fts` | Chunk 全文索引                   | 可从 Chunk 重建      |
| `embedding_models`   | 本地 Embedding 模型身份          | 可重新登记           |
| `chunk_embeddings`   | Chunk 的模型向量                 | 可重新生成           |

```mermaid
erDiagram
    material_sources ||--o{ material_chunks : contains
    material_chunks ||--o{ chunk_embeddings : has
    embedding_models ||--o{ chunk_embeddings : generates
```

`database_meta` 是单行元信息，其余表只服务于资料索引。数据库不关联 Session，也不记录模型调用状态。

### 3.1 database_meta

| 字段             | 类型与约束                               | 含义                |
| ---------------- | ---------------------------------------- | ------------------- |
| `singleton`      | INTEGER PRIMARY KEY，固定为 1            | 保证只有一行        |
| `format`         | TEXT NOT NULL，固定 `cleodoc-project-db` | 数据库格式身份      |
| `schema_version` | INTEGER NOT NULL，初始为 1               | 当前结构版本        |
| `project_id`     | TEXT NOT NULL，UUID                      | 必须等于项目清单 ID |
| `created_at`     | TEXT NOT NULL                            | 数据库创建时间      |

格式和版本只在此记录，不再用 `schema_migrations`、`PRAGMA user_version` 或另一份 JSON 重复保存数据库版本。打开现有数据库时只验证，不通过 `CREATE TABLE IF NOT EXISTS` 补齐未知结构。

### 3.2 material_sources

原 `sources` 改为 `material_sources`，明确只表达资料。

| 字段                   | 类型与约束                         | 含义                                                     |
| ---------------------- | ---------------------------------- | -------------------------------------------------------- |
| `id`                   | TEXT PRIMARY KEY，UUID             | 资料身份，与元数据文件一致                               |
| `origin`               | TEXT NOT NULL，`file` / `paste`    | 来源方式                                                 |
| `format`               | TEXT NOT NULL，`text` / `markdown` | 资料格式                                                 |
| `title`                | TEXT NOT NULL，非空、UNIQUE        | 项目内唯一资料名                                         |
| `original_file_name`   | TEXT，可空                         | 用户选择的原文件名，不含外部路径                         |
| `languages_json`       | TEXT NOT NULL，合法 JSON           | 不重复的 `zh` / `en` 有序数组，第一项为主语言            |
| `relative_path`        | TEXT NOT NULL，UNIQUE              | `materials/` 内的项目相对路径                            |
| `content_hash`         | TEXT NOT NULL，UNIQUE              | 项目内 UTF-8 资料副本的 SHA-256                          |
| `size`                 | INTEGER NOT NULL，非负             | 副本字节数                                               |
| `parser_version`       | TEXT，可空                         | 当前投影使用的解析器版本                                 |
| `chunker_version`      | TEXT，可空                         | 当前切片器版本                                           |
| `chunking_config_json` | TEXT，可空；非空时为合法 JSON 对象 | 影响切片的配置快照，包括 Tokenizer/模型版本              |
| `index_status`         | TEXT NOT NULL                      | `pending` / `ready` / `stale` / `failed`，默认 `pending` |
| `index_error_code`     | TEXT，可空                         | 稳定业务错误码，不保存底层错误全文                       |
| `indexed_at`           | TEXT，可空                         | 当前有效切片索引的完成时间                               |
| `created_at`           | TEXT NOT NULL                      | 资料创建时间                                             |
| `updated_at`           | TEXT NOT NULL                      | 资料元数据更新时间                                       |

一项目一数据库，归属由 `database_meta.project_id` 核验；不在每条资料行重复保存 `project_id`，也不保留值恒为 `material` 的 `source_type`。可移植资料元数据仍保留 `projectId`，同步前必须与当前项目一致。ProjectService 把项目 ID 传给数据库工厂，ProjectDatabase 固定持有核验后的 ID；Repository 从该连接取得项目身份，不依赖 ProjectRuntime 类，也不接受调用者随意切换归属。

标题先 trim，再按现有大小写敏感语义判重，不引入新的大小写折叠或自动改名。同名资料仍报冲突；未发生名称/目标路径冲突时，同内容导入返回已有资料，不复制正文。重命名不改变资料 ID、正文路径或原文件名。

`index_status` 继续表示解析与 Chunk 索引是否有效，不用它假装表示全部向量已生成。Embedding 覆盖率按模型和当前 Chunk Hash 查询计算。

### 3.3 material_chunks

| 字段              | 类型与约束                 | 含义                                            |
| ----------------- | -------------------------- | ----------------------------------------------- |
| `chunk_rowid`     | INTEGER PRIMARY KEY        | SQLite 内部关联键                               |
| `chunk_id`        | TEXT NOT NULL，UNIQUE      | 对外公开的 Chunk 引用                           |
| `source_id`       | TEXT NOT NULL，外键        | 引用 `material_sources.id`，删除资料时级联删除  |
| `ordinal`         | INTEGER NOT NULL，非负     | 资料内切片顺序；与 source_id 联合唯一           |
| `content`         | TEXT NOT NULL，非空字符串  | 规范化纯文本，不存 CDM、Markdown 标记或标题路径 |
| `content_hash`    | TEXT NOT NULL              | 当前纯文本 SHA-256                              |
| `start_offset`    | INTEGER NOT NULL，非负     | UTF-8 资料副本中的起始字节偏移                  |
| `end_offset`      | INTEGER NOT NULL，大于起点 | 半开区间的结束字节偏移                          |
| `chunker_version` | TEXT NOT NULL              | 切片算法版本                                    |
| `created_at`      | TEXT NOT NULL              | 切片生成时间                                    |

事务内核验资料 Hash、字节范围和 ordinal，再整体替换受影响资料的切片集合。内部 rowid 不进入工具结果。旧 chunkId 不得指向另一段内容；本轮不新增引用继承算法，已失效引用明确报找不到，不自动近似匹配。

### 3.4 material_chunk_fts

沿用 FTS5 trigram 和 External Content：`content = material_chunks`，`content_rowid = chunk_rowid`，只索引 `content`。

Insert、Delete 和 Content Update Trigger 与 Chunk 在同一事务中维护 FTS。删除资料级联删除 Chunk，触发 FTS 删除；可单独重建 FTS。`*_data`、`*_idx`、`*_docsize`、`*_config` 由 SQLite 管理，不手工维护。

### 3.5 embedding_models

| 字段                    | 类型与约束          | 含义                          |
| ----------------------- | ------------------- | ----------------------------- |
| `embedding_model_rowid` | INTEGER PRIMARY KEY | 内部模型关联键                |
| `model_name`            | TEXT NOT NULL       | 模型名称                      |
| `revision`              | TEXT NOT NULL       | 模型 Revision；与名称联合唯一 |
| `created_at`            | TEXT NOT NULL       | 首次登记时间                  |

沿用现有模型身份，不把 GPU、线程数或推理后端当作模型版本。不在本次数据库改造中扩展混合语言、多模型融合或 ANN。

### 3.6 chunk_embeddings

| 字段                    | 类型与约束                           | 含义                              |
| ----------------------- | ------------------------------------ | --------------------------------- |
| `embedding_model_rowid` | INTEGER NOT NULL，外键、联合主键     | 引用 embedding_models，级联删除   |
| `chunk_rowid`           | INTEGER NOT NULL，外键、联合主键     | 引用 material_chunks，级联删除    |
| `content_hash`          | TEXT NOT NULL                        | 生成向量时的 Chunk Hash           |
| `embedding`             | BLOB NOT NULL，非空，长度为 4 的倍数 | 归一化 Float32 Little-Endian 向量 |
| `created_at`            | TEXT NOT NULL                        | 生成时间                          |

维度由 BLOB 长度与当前模型定义校验，不另存一个可不一致的维度字段。向量只在模型身份、资料版本、切片配置和 Chunk Hash 仍匹配时写回；已删除或过期的目标丢弃结果，不重建资料。

### 3.7 索引和通用校验

| 索引或约束                                                    | 用途                     |
| ------------------------------------------------------------- | ------------------------ |
| material_sources：title、relative_path、content_hash 各自唯一 | 资料名称、路径与内容去重 |
| material_sources：`updated_at DESC`                           | 资料列表                 |
| material_chunks：`UNIQUE(source_id, ordinal)`                 | 资料内切片顺序           |
| material_chunks：`source_id, chunk_rowid`                     | 资料范围读取与级联清理   |
| embedding_models：`UNIQUE(model_name, revision)`              | 模型身份                 |
| chunk_embeddings：联合主键和单独 chunk_rowid 索引             | 模型覆盖与切片清理       |

UUID、UTC 时间、SHA-256、相对路径和 languages 数组由公共 Schema 校验；SQLite 同时约束 NOT NULL、UNIQUE、枚举、数值范围、JSON 合法性和外键。不新增没有查询用途的索引，不把性能假设写成多套查询缓存。

## 4. 原生 Session 文件

### 4.1 身份与归属

直接使用 pi 的 SessionHeader.id；标题使用 session_info/setSessionName，消息、工具结果、模型切换和 compaction 保持原生条目。文件名由 SessionManager 生成，不推导另一份身份。

创建时在原生 custom 条目中写入 `customType = "cleodoc-project"`，data 为 `{ schemaVersion: 1, projectId }`。此条目只表达归属，不参与模型上下文，不复制标题、消息或设置。项目归属在一个 Session 内不可改变；缺失、冲突或属于其他项目时拒绝恢复。

恢复同时核验文件确实位于当前 `.cleo/sessions/`、没有越界或符号链接、Session ID 唯一、projectId 与清单一致。调用者只传 sessionId，不能提供任意磁盘路径。重复 ID 不任选一个文件。

pi 1.3.0 的 `SessionManager.list(cwd, sessionDir)` 会按 cwd 过滤。项目移动后使用公开的 `SessionManager.listAll(当前项目 sessions 目录)` 取得原生列表，再按已核验的归属筛选；不调用扫描全局会话目录的无参 listAll。恢复用公开 open 的 cwdOverride 传当前根目录，保留历史 header，不为迁移路径重写 JSONL。

空白聊天允许只在内存。SDK 首条用户/助手消息前可能不创建文件；标题和项目 custom 条目随首次真实消息落盘。不伪造消息，也不建设空会话 SQL 表或旁路清单。

### 4.2 校验、持久化与恢复

在调用可能写入文件的原生 open/list 之前，先只读逐行校验 JSONL：严格 UTF-8、完整 JSON 对象、一个首行 Session Header、受支持版本、条目必需字段、唯一条目 ID 和树引用完整性。保留 pi 的分支结构，不把其他分支拼入当前消息历史。

SDK 的加载器会跳过部分坏行，并可能给没有末尾换行的文件补写换行；CleoDoc 不将这种宽松加载当作完整性校验。半行、坏行、未知结构或缺少末尾换行的文件不直接交给可写 SDK，保留原件并明确报告损坏；其他健康 Session 仍可使用。无换行但 JSON 完整的文件也先保持原样，修复需要显式操作，不在普通打开中自动补写。

对需要向用户确认已保存的首条消息、改名和操作结束等边界，在 SDK 完成写入后同步会话文件，再报告保存成功；不另写 JSONL 序列化器或修改 SDK 私有字段。同步失败时报告保存状态无法确认，不能断言内容一定未落盘。写入失败后停止该 Session 的后续调用，等待空闲并释放 SDK 实例；重新校验磁盘文件后才能恢复，避免继续使用领先于磁盘的内存状态。

恢复只加载历史，不自动续发 prompt、恢复 pending 工具执行或重放写工具。会话保存失败不回滚已经成功提交的作品、资料或指令；实际副作用可能已完成时，需要核对事实源。

## 5. 项目指令与系统指令

指令分为以下三份文件，均使用 UTF-8 纯文本，可用 Markdown 排版：

| 指令               | 文件与归属                         | 使用规则                                                                                 |
| ------------------ | ---------------------------------- | ---------------------------------------------------------------------------------------- |
| 默认系统指令       | 安装自带的公共资源 `system.md`     | CleoDoc 的默认主笔角色与通用要求，默认不向用户展示，不作为用户编辑目标                   |
| 用户自定义系统指令 | 用户单独设置的指令文件             | 软件级设置，对所有项目生效；选用后完整替代默认系统指令，不追加或改写安装自带的 system.md |
| 项目指令           | 当前项目的 `.cleo/INSTRUCTIONS.md` | 专门针对当前作品编写，在选定的系统指令基础上加入项目要求                                 |

默认文件开发时位于 `resources/system.md`，安装后位于公共资源目录 `process.resourcesPath/system.md`。用户自定义文件独立存在，软件用户配置只保存可选的文件路径；不把用户内容写回默认文件，也不把系统指令复制到每个项目。路径字段与解析规则见[软件配置设计](./SOFTWARE_CONFIGURATION_DESIGN.md#11-系统指令选择)。文件创建、配置和打包调整均在后续实现阶段完成。

系统指令的选择只有两种情况：未设置用户文件时读取默认 system.md；已设置时只读取用户指定文件。自定义文件缺失或不可读时明确报错，不静默退回默认内容。清除自定义设置表示重新使用安装自带的默认文件；不是删除或覆盖默认文件。

每次开始生成时，读取本次选定的系统指令与当前项目 INSTRUCTIONS.md，通过 pi 的系统上下文能力组合：

```text
有效系统指令 = 用户已选用自定义文件 ? 自定义文件内容 : 安装自带的 system.md 内容
本次系统上下文 = 有效系统指令 + 当前项目的 INSTRUCTIONS.md 内容
```

默认系统指令正文不通过普通设置、聊天消息或指令编辑接口展示给用户；Session 内部的系统消息也不作为普通聊天消息展示。

项目指令不替代系统指令。同一次生成固定使用本次读取的文本，后续文件或选择设置的修改从下一次生成生效；不改变已经保存的历史消息。所需默认/自定义系统文件或已有项目指令缺失时明确报错，不使用 pi 的编程助手默认提示代替。

新项目创建空的 INSTRUCTIONS.md。项目指令只保留当前文件，不保存历史备份、Revision、版本清单或 current.json 指针，不提供指令历史浏览与恢复。更新通过 filesystem 原子替换，失败时保留原内容；并发检查使用读取时计算的内容 Hash，核对 expectedContentHash，不把元数据包装进指令正文。项目指令允许为空。

关闭 pi 默认的上下文文件和系统提示文件自动发现，不额外读取项目或祖先目录的 AGENTS.md、CLAUDE.md、SYSTEM.md、APPEND_SYSTEM.md 等文件。宿主显式选择上述系统指令来源并注入项目要求；不得修改本仓库的 AGENTS.md。

文件保存当前指令配置。Session JSONL 中的原生系统消息、分节变化和压缩边界快照属于会话运行记录，不作为可编辑的指令历史或恢复机制；不另存指令副本。

## 6. 项目独占写入

项目锁必须覆盖资料、正文、指令和 JSONL，不能只锁业务数据库。ProjectService 取得锁后才创建可写 Runtime，并把释放责任交给 Runtime；候选在发布前不接受用户任务。

使用独立的 `.cleo/write-lock.sqlite` 连接，以 rollback journal 模式持有 `BEGIN EXCLUSIVE`，直到 Runtime 关闭。该文件不建业务表、不使用 WAL、不执行资料事务；业务数据库仍用独立连接和短事务。这样复用 SQLite 的跨进程文件锁，不新增心跳、PID 租约、过期抢占或锁状态表。第二个宿主遇到占用时明确失败，不自动排队启动任务。

锁文件长期保留，不通过删除、替换或重建锁文件解锁；解锁只关闭持锁连接，进程异常退出后由系统释放文件锁。相同项目根目录先 realpath，所有写入口必须经过当前 Runtime。该协议协调 CleoDoc 宿主，不阻止外部程序手动修改文件。

本阶段只支持本地文件系统中的单机项目；项目应在关闭后移动。网络盘、云同步同时编辑和分布式写入不在范围。跨平台进程互斥、进程终止释放与重新打开必须在 M2 验收，不能仅凭 SQLite 业务事务或同进程 Promise 队列宣布单写成立。

## 7. 连接、提交和重建

业务连接沿用 node:sqlite，启用 foreign_keys、WAL、synchronous=FULL 和配置的 busy_timeout，同项目业务写入经过单队列。模型请求、解析、Tokenizer 和 Embedding 不占用业务写事务。sqlite-vec 只在首次加载扩展时临时开启扩展加载权限，随后关闭。

| 操作                           | 提交与失败规则                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| 新建数据库                     | 在单事务中创建全部表、索引、FTS、Trigger 和 database_meta；失败回滚，不记录半个有效基线                            |
| 导入资料                       | 先生成和校验资料内容，安全保存正文，再提交元数据作为资料事实成立的边界；随后以短事务更新索引                       |
| 事实保存成功、索引或向量失败   | 保留正文与元数据，报告资料已保存但索引未完成；不要因数据库失败删除已提交资料                                       |
| 只写正文、尚未提交元数据时中断 | 保留现场；不把孤立文件自动导入或自动删除，明确报告资料不完整                                                       |
| 资料内容与元数据 Hash 不符     | 拒绝把它作为有效检索来源；不静默修改事实元数据来掩盖外部变化                                                       |
| 重建 Chunk/FTS/向量            | 更新或重新生成派生表，保持数据库与当前项目绑定；重建失败不损坏事实源                                               |
| 删除资料                       | 通过 MaterialService 更新事实文件和投影；数据库内级联清理 Chunk、FTS、向量；中断后不允许检索已失去有效事实源的内容 |
| 数据库整体缺失或损坏           | 缺失时按新项目清单重新建库；损坏时保留原文件及 WAL 现场，经显式恢复重建；两者都只从校验通过的资料事实源生成投影    |
| 备份运行中的数据库             | 使用 SQLite 一致性备份能力，或在排他关闭后复制完整数据库；不直接复制可能仍有 WAL 写入的主文件冒充完整备份          |

不同事实文件、JSONL 和 SQLite 没有统一事务，也不引入分布式事务或持久任务中心。每个用例明确自己的提交边界；后续索引或 UI 通知失败不能反报已提交内容“没有保存”。

## 8. 与现有代码的对应

| 当前实现                                                                                                                                                                         | M2 后职责                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [current-schema.ts](../packages/database/src/current-schema.ts)                                                                                                                  | 替换为本方案的新基线；旧表不是迁移输入                                          |
| [project-database.ts](../packages/database/src/project-database.ts)                                                                                                              | 新格式只读预检、归属验证、业务连接与短事务；删除旧升级分支                      |
| `schema-migrations.ts`                                                                                                                                                           | 删除；未来正式发布基线的迁移另按新版本管理                                      |
| [material-repository.ts](../packages/database/src/material-repository.ts)                                                                                                        | 使用 material_sources，数据库归属由已核验连接提供                               |
| [material-chunk-repository.ts](../packages/database/src/material-chunk-repository.ts)、[material-context-repository.ts](../packages/database/src/material-context-repository.ts) | 保留资料切片、索引状态和上下文读取能力，调整新表名与项目绑定                    |
| [chunk-embedding-repository.ts](../packages/database/src/chunk-embedding-repository.ts)、[sqlite-vector-index.ts](../packages/database/src/sqlite-vector-index.ts)               | 保留模型/Hash/配置校验及精确向量检索                                            |
| `model-call-repository.ts`                                                                                                                                                       | 删除；不保留独立模型调用审计或替代采集链路                                      |
| `conversation-repository.ts`、`session-repository.ts`                                                                                                                            | 删除；消息、标题、压缩和 Session 关系由 pi JSONL 接管                           |
| [project-instruction-repository.ts](../packages/database/src/project-instruction-repository.ts)                                                                                  | 删除 SQL 实现；project 提供当前纯文本项目指令的读写用例，经 filesystem 安全提交 |
| [ProjectService](../packages/project/src/project-service.ts)、[ProjectRuntime](../packages/project/src/project-runtime.ts)                                                       | 组织新格式、项目锁、指令与 Session 能力的打开/关闭；不依赖 SDK 私有路径         |
| [MaterialService](../packages/project/src/material-service.ts)                                                                                                                   | 保留统一资料业务，调整事实提交和投影失败的处理边界                              |

删除 conversations、conversation_sessions、messages、model_calls、compaction_jobs、compaction_job_model_call_mapping、project_instruction_revisions，以及会话全文 View、FTS 和 Trigger。不建设替代 SQL Session 表、ID 映射表、消息镜像或永久缓存。

M2 删除旧表和 Repository 后，不允许旧 Agent 通过保留“兼容数据库”继续工作。M2 用开发验证入口演示新格式和原生 Session，生产 Desktop 聊天接线在 M4/M5；中间阶段应明确旧入口不可用，不能以双写或保留死 Repository 维持表面兼容。CLI 不作为新格式验收入口。

## 9. 审核与验收

本次审核确认的主要选择是：5 张普通表、新项目清单 v2 与数据库新基线 v1、资料行移除重复项目字段，以及用原生 JSONL/纯文本指令文件替代旧表。项目锁采用独立 SQLite 排他连接，不将长锁放在业务数据库上。

M2 实现需要验证以下可观察行为；本节是验收要求，不表示已经完成：

| 检查             | 通过条件                                                                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 创建与重开       | 新目录一次建出完整基线，关闭重开后项目、资料和指令一致                                                                                   |
| 旧格式与错误归属 | 旧清单/旧数据库、版本不支持、数据库 projectId 不匹配均拒绝，原文件字节不变                                                               |
| 资料与 RAG       | 固定资料导入、查询、重命名、删除不回退；删除后 Chunk/FTS/向量均不再命中                                                                  |
| 派生重建         | 重建索引不改正文、元数据、Session 和指令；新数据库没有模型调用审计表                                                                     |
| Session          | fake 模型多轮、改名、取消、压缩和重开保持同一 sessionId，SQLite 没有消息副本                                                             |
| 项目移动与隔离   | 关闭后移动仍能发现并恢复原 Session；其他项目文件、重复 Session ID 被拒绝                                                                 |
| JSONL 故障       | 半行、坏行、缺换行、磁盘写入失败均保留现场，不静默跳行、换会话或重放写工具                                                               |
| 指令故障         | 原子替换失败时旧项目指令继续生效，内容 Hash 过期的更新被拒绝；已选用的用户系统指令缺失不回退默认文件，清除自定义设置后恢复使用安装默认值 |
| 项目锁           | 两个独立进程不能同时写同一项目；正常关闭和进程终止后可再次取得锁；锁失败不创建可写 Runtime                                               |
| 生命周期失败     | 候选准备失败不替换原项目；关闭时排队写入不得落盘，资源释放顺序正确                                                                       |

M2 不增加指令历史备份/恢复、新文档格式、知识图、跨 Session 全文搜索、持久任务系统、网络盘协作、收费统计或新增 UI。后续实现细化不得把这些能力暗中带入数据库范围。

## 10. 设计依据

当前 Schema 和业务规则以上述仓库源码为基线。SDK 行为核对已锁定的 `@earendil-works/pi-coding-agent@1.3.0` 和 `@earendil-works/pi-ai@1.3.0` 的公开声明与安装制品：

- SessionHeader、custom、session_info、listAll、open 的 cwdOverride：[session-manager.d.ts](../node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts)。
- 首次真实消息落盘、列表 cwd 过滤、宽松加载及尾部补换行：[session-manager.js](../node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.js)。
- Usage、AssistantMessage、stopReason：[pi-ai types.d.ts](../node_modules/@earendil-works/pi-ai/dist/types.d.ts)。
- 现有可重复 SDK 验证：[M0 Session 检查](../packages/agent/src/pi-validation/session-checks.ts)。

这些源码用于解释边界，不授权生产代码导入 SDK 私有文件。跨平台锁、断电/磁盘满和新数据库恢复行为仍须在实现阶段验证。

## M2 检查入口

运行 `npm run test:m2`。专项测试使用真实 node:sqlite 和 pi 1.3.0 SDK，远程请求全部由 fake Provider 代替。

- `packages/database/src/project-storage.test.ts`：新表集合、项目归属、拒绝旧库/异构库且原目录零写入、一致性备份、跨进程占用与进程死亡释放。
- `packages/project/src/project-storage.test.ts`：新项目生命周期、单份项目指令及过期覆盖拒绝、索引失败保留事实、显式恢复保留坏库、无效事实阻止建库。
- `packages/agent/src/session-files.test.ts`：原生多轮/改名/取消/压缩/重开/移动、分支历史与模型上下文、损坏/异项目/重复 ID 拒绝、保存失败停止实例、指令快照。
- `packages/config/src/system-instructions.test.ts`：安装默认、用户文件完整覆盖、软件目录相对路径、显式恢复默认与配置错误。

实现入口为 `PiSessions`、`session-files.ts`、`createSessionResourceLoader`、`ProjectInstructions` 和 `ProjectService.recoverDatabase`。PiSessions 直接使用原生 SessionManager，随 ProjectRuntime 关闭；Desktop 的正式对话接入在 M5，没有新的 Conversation 服务或可写会话目录清单。空 Session 的标题可以先留在原生内存条目中，首条真实消息后才形成文件。

数据库预检不直接用普通 SQLite 只读连接打开原文件：SQLite 也可能在只读打开时创建 WAL/SHM。无 WAL 时使用 immutable 只读 URI；有 WAL 时复制主文件与 WAL 到临时检查目录，校验后清理检查副本。显式恢复将原数据库及 WAL/SHM 移入唯一备份目录，再从校验后的资料事实重建。

健康目录直接使用 `SessionManager.listAll(当前项目目录)`；有坏文件时只对通过严格校验的原生条目生成临时 `SessionInfo` 展示信息，不把坏文件交给宽松加载器，也不持久化第二份目录。

生产对话的每轮指令刷新、模型选择及首条消息保存确认由 M4 接入这些能力；M2 的 fake 宿主已验证资源禁用、快照刷新和实际文件同步，尚不代表安装版、真实供应商、断电或磁盘满验收。
