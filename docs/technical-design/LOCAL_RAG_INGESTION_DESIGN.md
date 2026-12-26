# CleoDoc 本地 RAG 与索引设计

> 当前基线：Chunk、FTS、GGUF Embedding、sqlite-vec 精确向量、混合检索与 资料工具
>
> 数据表与字段以 [项目存储设计](./DATABASE_DESIGN.md) 和 `packages/database/src/current-schema.ts` 为准；当前数据库基线为 v1。

本文定义 CleoDoc 如何将导入的 TXT/Markdown 资料解析为临时 CDM、按模型 Tokenizer 切分为纯文本 Chunk，并建立本地全文、向量和混合检索与证据回溯。重点回答三个问题：

1. 原始资料如何解码、解析为临时 CDM 并切分为纯文本 Chunk。
2. SQLite、FTS5 和 Embedding 分别承担什么职责。
3. RAG Tool 向 LLM 暴露哪些 Chunk 信息，以及正式文档中的引用如何回溯到原始 TXT/Markdown。

统一内部文档协议见 [CDM 设计](./CDM_DOCUMENT_FORMAT_DESIGN.md)；数据库表字段见[数据库设计](./DATABASE_DESIGN.md)；LLM 如何选择和调用 Tool，见 [Tool Call 技术设计](./TOOL_CALL_DESIGN.md)；未完成事项只在[开发计划](../DEVELOPMENT_PLAN.md)维护。

## 1. 设计目标

### 模块边界与检索约束

- 采用自研薄 RAG 编排，不让 LangChain.js 或 LlamaIndex.TS 内部对象成为领域模型或存储格式。
- cdm 是不依赖 Project、Database、RAG、Agent、Electron、DOM 或 TipTap 的叶子协议包。
- Document Ingestion 依赖 CDM 和注入的 Tokenizer，输出纯文本 ChunkDraft，不访问 SQLite 或 node-llama-cpp。
- RAG Core 从纯文本 Chunk 开始，不解析或持久化 CDM。业务通过资料/检索用例使用 RAG，Agent 不直接获得 Repository；业务归属见 [技术架构](./ARCHITECTURE_OVERVIEW.md)。
- 资料导入、删除及检索用例位于 project；material 保留资料规则、Tokenizer、索引和存储适配能力，经 MaterialCapabilities 注入业务服务。Desktop 与 Agent 工具使用同一套 project 服务。
- 检索先按项目、资料类型和访问范围过滤，融合全文与向量结果后去重，并在证据预算内组装仅含最终采用证据的 RetrievalContext。
- 当前 `MaterialIndexer.searchHybrid` 顺序执行 Exact、FTS 和 Embedding/Vector 召回，再融合排序。是否并行只在实际性能需要时评估。
- 本地 GGUF 同时负责 Tokenize 和向量推理；归一化 Float32Array 以 Little-Endian BLOB 保存，sqlite-vec 通过可替换 VectorIndex 适配执行精确余弦检索。当前不创建 vec0、不实现 ANN、不引入独立向量数据库。
- 检索结果在内部可解释资料、原文范围、相关度和命中通道；测试覆盖精确名称、近义描述、正文召回、跨项目隔离和 RetrievalContext 组装。

### 正确性目标

CleoDoc 的 RAG 面向单机桌面应用以及未来可能的移动端、嵌入式设备，不依赖常驻服务器或独立向量数据库服务。设计必须满足：

- 原始资料永远可以独立读取，索引损坏不会损坏资料。
- Chunk、全文索引和向量都可以从原始资料重建。
- 当前 TXT/Markdown Chunk 能通过 Source 与字节范围定位回原件。
- Source Hash 变化时，旧位置和引用不会继续伪装成有效定位。
- FTS5 失败时可以重建，Embedding 失败时全文检索仍然可用。
- 项目检索严格隔离，不返回未显式链接的其他项目内容。
- 存储结构不绑定某个尚未稳定的向量扩展。
- 在普通个人设备上控制安装包体积、内存、磁盘、CPU 和电量消耗。

## 2. 核心结论

当前设计确认以下决策：

1. **导入资料的原始文件是最高权威来源。** 临时 CDM 可以在 Chunk 入库后删除，RAG 和引用回溯不能依赖临时 CDM 或其 Node ID。
2. **Chunk 是纯文本数据库投影。** `material_chunks.content` 不保存 CDM、Markdown、标题路径或格式信息。
3. **Chunk 直接回溯原件。** `source_id` 关联 Source，`start_offset` 与 `end_offset` 定位当前 TXT/Markdown 的连续原文字节范围。
4. **不为每个 Chunk 创建文件。** 正式 Chunk 正文和定位字段直接保存在 SQLite；当前 `.cleo/derived/chunks/<source-id>.chunks.json` 只是按 Source 汇总的临时检查产物，不是 RAG 存储层。
5. **FTS5 与 Chunk 使用 External Content 模式。** FTS 索引通过整数 `rowid` 引用 `material_chunks`，不另存一份业务正文。
6. **Embedding 与 Chunk 分表。** 一个 Chunk 可以针对不同模型生成不同向量；但切片长度由当前模型的 Tokenizer 决定，模型、Tokenizer 或输入上限变化时可能需要重新切片。
7. **当前使用 sqlite-vec 的稳定基础函数。** 向量以 Float32 Little-Endian BLOB 保存在普通 SQLite 表中，经元数据过滤后由 `vec_distance_cosine()` 执行精确余弦检索。
8. **当前不创建 `vec0`，也不实现 ANN。** `sqlite-vec` 只能位于 `VectorIndex` SQLite Adapter 后面，不能渗透到领域类型和事实文件；SQLite vec1 继续保持观察。
9. **Embedding 使用 `node-llama-cpp` 加载 GGUF。** 同一个 GGUF 提供 Tokenizer 和向量推理，切片不再使用字符数作为硬上限。
10. **Source 的语言是列表。** 当前根据主要语言选择中文或英文 Embedding 模型，多语言资料分别生成多套 Embedding 的逻辑暂缓实现。

## 3. 总体数据流

```mermaid
flowchart TD
    SOURCE["原始 TXT / Markdown"] --> PARSER["解析与临时 CDM"]
    PARSER --> LANGUAGE["正文块语言检测"]
    LANGUAGE --> MODEL["选择 Embedding 模型与 Tokenizer"]
    MODEL --> CHUNKER["Token 上限下的结构切片"]
    CHUNKER --> CHUNKS["SQLite material_chunks"]
    CHUNKS --> FTS["SQLite FTS5"]
    CHUNKS --> EMBEDDER["本地 Embedding Worker"]
    EMBEDDER --> VECTORS["SQLite chunk_embeddings"]
    FTS --> FUSION["混合召回与 RRF"]
    VECTORS --> FUSION
    FUSION --> EVIDENCE["证据包与 RetrievalContext"]
```

数据职责如下：

| 数据 | 推荐位置 | 性质 | 是否可重建 |
|---|---|---|---|
| CleoDoc 原生 CDM 文档 | 项目文档目录（具体扩展名待定） | 可移植事实源 | 否 |
| 导入或现存 Markdown/TXT | `materials/` 等项目目录 | 原始事实源 | 否 |
| 导入资料的临时 CDM XML | `.cleo/derived/documents/<source-id>.cdm.xml`（开发期暂定） | 可选解析 Debug 产物 | 是 |
| 导入资料的临时切片预览 | `.cleo/derived/chunks/<source-id>.chunks.json`（开发期暂定） | 按 Source 汇总的可选 Debug 产物 | 是 |
| Chunk 正文和定位信息 | SQLite `material_chunks` | 检索投影 | 是 |
| FTS5 倒排索引 | SQLite `material_chunk_fts*` | 查询索引 | 是 |
| Embedding | SQLite `chunk_embeddings` | 模型派生物 | 是 |
| 向量虚拟表或 ANN 索引 | SQLite 扩展表 | 可选加速索引 | 是 |

`.cleo/derived` 的具体目录名可以在实现时调整，但其语义必须保持为“可删除、可重建的派生物”，不能成为原始资料的唯一副本。

## 4. 解析、切片与 Chunk 输入边界

### 4.1 资料导入、编码与命名规则

当前支持导入 UTF-8、GB2312、GBK 或 GB18030 编码的 TXT 与 Markdown（PDF、DOCX、网页、图片、OCR 与音视频暂不纳入当前实现）。导入边界按“BOM → 严格 UTF-8 → GB18030”顺序解码，统一以 UTF-8（不含 BOM）保存为项目内副本 `materials/<original-file-name>`（粘贴资料保存为 `materials/<source-id>.txt|md`），并保持原始格式不互转：

- **文件与 Title 冲突**：默认 `title` 为去除首尾空白和扩展名后的原始文件名（1–200 字符），项目内必须唯一。单文件导入同时校验 `title` 与目标文件名，任一冲突均拒绝导入且不覆盖既有文件；后续支持文件夹导入时采用逐个文件部分成功，不回滚已成功项。
- **重命名语义**：修改 `title` 只更新 Source 元数据与 SQLite 投影，不移动或重命名 `materials/` 原件，也不触发重新解析、切片或 Embedding。
- **Tool 边界**：`MaterialSource.id` 与 `material_sources.id` 仅用于内部关联；三个资料工具以唯一 `title` 选择资料并在内部解析，LLM 可见 JSON 不暴露 Source UUID。

### 4.2 临时 CDM 解析与样式处理

`packages/document-ingestion` 负责从项目内 UTF-8 TXT/Markdown 生成临时 CDM、解析警告、Node 原文字节范围（内存 Sidecar `nodeRanges`）和纯文本 `ChunkDraft`。解析器不访问项目目录或 SQLite，输出通过 `draft-1` CDM Schema 校验的临时文档（开发期暂存于 `.cleo/derived/documents/<source-id>.cdm.xml`，可随时删除重建）：

- **样式展平**：导入资料固定丢弃加粗、斜体、高亮、颜色等纯展示样式，只保留内部可见文字，同时保留标题、段落、有序/无序列表、引用块、链接、行内代码/代码块与表格等结构语义（该限制不影响原生创作 CDM 使用样式 Mark）。
- **TXT 解析**：按 `CRLF` / `LF` / `CR` 切分段落，移除每行首尾 Unicode 空白，空行作为间隔而不生成空 `<p>`；不猜测标题，字节范围只覆盖清理后的保留文字。
- **Markdown 解析**：基于 CommonMark + GFM 表格映射为 `<h1>`–`<h6>`、`<ul>`/`<ol>`/`<li>`、`<blockquote>`、`<code>`/`<pre><code>`、`<a>`、`<table>`/`<tr>`/`<th>`/`<td>`；内嵌 HTML 不予执行或解释，而是转义为普通文字并返回 `RAW_HTML_PRESERVED_AS_TEXT` 警告；图片仅保留替代文字并返回警告。

### 4.3 结构切片与 Chunk 纯文本

切片采用“基于块级段落结构的确定性切片”作为 Baseline（`structural-baseline-v1`）：**先拆分超长块，再在同一章节/标题区域内按原文顺序贪心向前合并小块**。

- **长度与配置**：任何最终 Chunk 必须满足 `countDocumentTokens(chunk.content) <= tokenizer.maxInputTokens`（由当前主语言 GGUF 模型的 Tokenizer 决定，合并后须重新 Tokenize）。软件配置 `rag.chunking.splitSearchWindowRatio`（默认 `0.75`）指定在硬上限前寻找自然边界的窗口；不设最短长度，不跨章节合并，不做尾块重平衡、重叠窗口或语义切片。
- **块级单元与边界**：`<p>`、标题、`<blockquote>`、`<pre>`、`<table>` 与整个 `<ol>`/`<ul>` 均优先作为整体单元。Markdown 识别的 `<h1>`–`<h6>` 建立新合并区域（标题不向前合并到上一节）。超长 `<p>` 按“强句末（`。！？!?` 含闭合引号/书名号/括号）→ 完整省略号 → 次级标点 → 空白 → Unicode 安全字符边界”切分；超长列表/引用/代码/表格优先按其内部 `<li>`/子块/代码行/表格行降级切分，不在持久化 `content` 中重复复制表头。
- **纯文本与原文定位**：最终写入 `material_chunks` 的 `MaterialChunk`（`chunkId`、`sourceId`、`ordinal`、`content`、`contentHash`、`startOffset`、`endOffset`、`chunkerVersion`）只保存规范化纯文本与项目内 UTF-8 副本的连续字节范围 `[start_offset, end_offset)`（`start_offset >= 0`、`end_offset > start_offset`），不含 CDM/XML 标签、Node ID、Markdown 标记或标题路径。`start_offset`/`end_offset` 仅在磁盘文件 SHA-256 与 `material_sources.content_hash` 一致时有效；临时预览文件 `.cleo/derived/chunks/<source-id>.chunks.json` 仅供开发期检查，不属于 RAG 存储层。

### 4.4 资料语言

`MaterialSource` 使用语言列表而不是单值：

```ts
languages: Array<"zh" | "en">;
```

数组第一项是主要语言。资料元数据保存 `languages`，SQLite `sources.languages_json` 保存同一数组的 JSON 投影。`sources` 不保存 Embedding 模型外键；实际生成向量的模型由 `chunk_embeddings.embedding_model_rowid` 关联到 `embedding_models`，业务身份由模型名称与 Revision 确定。

语言检测只读取可能包含连续正文的 CDM `<p>` 和 `<blockquote>` 节点。标题、`<li>`、`<code>`、`<pre>` 和其他结构或样式节点不参与检测；当 `<blockquote>` 包含 `<p>` 时只检测内部段落，避免重复统计。

每个候选节点使用以下单位：

```text
检测单位数 = 汉字字符数 + 英文单词数
```

只有检测单位数大于软件配置 `rag.languageDetection.minBlockUnits` 的节点才参与判断，默认下限为 `50`。汉字字符数较多的节点记为中文，英文单词数较多的节点记为英文，相等时忽略。最终按有效内容量从高到低排列语言；没有节点满足条件时默认为 `["zh"]`。

当前只使用 `languages[0]` 选择模型：

```text
zh → BAAI/bge-small-zh-v1.5
en → BAAI/bge-small-en-v1.5
```

数据结构允许未来保存 `["zh", "en"]`，但同一 Source 分别使用多个模型切片、生成向量和融合检索不在本次实现范围。

### 4.5 Tokenizer 与 Token 切片

Embedding 模型使用 GGUF 格式并由 `node-llama-cpp` 加载。同一个 GGUF 同时提供 Tokenizer 和 Embedding 推理：切片时按需使用 `vocabOnly: true` 分词器；查询向量（`embedQuery`）与批量向量化（`runBatch`）统一由常驻且闲置自动卸载的 `EmbeddingWorkerHost` 在 Worker Thread 中执行，保持当前模型在连续检索与导入期间处于预热状态，闲置超时（默认 5 分钟）或关闭项目时自动释放。不得为每个 Chunk 重复加载模型，也不在主线程执行向量推理。

运行时优先使用发行的预编译绑定。顶层软件配置 `gpuAcceleration` 是 CleoDoc 所有 GPU 能力共用的全局开关：关闭时，Windows、Linux 和 Intel macOS 选择 CPU 绑定；Apple Silicon 因发行包只提供 ARM64 Metal 绑定而选择 `metal`，但模型加载仍设置 `gpuLayers: 0`，不启用 GPU 模型层推理。开启时，完整 Embedding Runtime 与 `vocabOnly` Tokenizer 都向 `node-llama-cpp` 传入 `gpu: "auto"` 和 `gpuLayers: "auto"`，由运行库根据当前平台、可用预编译绑定和硬件自动选择。

切片器只依赖以下能力，不直接导入 `node-llama-cpp`：

```ts
interface EmbeddingTokenizer {
  readonly modelId: string;
  readonly modelRevision: string;
  readonly maxInputTokens: number;

  countDocumentTokens(content: string): number;
  countQueryTokens(query: string): number;
}
```

`countDocumentTokens()` 和 `countQueryTokens()` 负责模型实际输入格式及特殊 Token，切片器不写死 `[CLS]`、`[SEP]` 数量。原有 `maxChunkChars` 配置删除，任何最终 Chunk 必须满足：

```text
countDocumentTokens(chunk.content) <= tokenizer.maxInputTokens
```

原有 Baseline 结构规则保持不变：同一章节内的小块贪心向上合并；超长块先确定不超过 Token 上限的最远位置，再在其前方由 `splitSearchWindowRatio` 指定的区域内向前寻找句子、次级标点或空白边界。合并后的完整文本必须重新 Tokenize，不能把两个片段的 Token 数直接相加。

当前切片器身份为 `structural-baseline-v1`。字符数只保留在开发期切片预览中供人工检查；通用 `token_count` 不写入 `material_chunks`，因为它依赖具体模型。有效 `chunking_config_json` 必须包含 Tokenizer/模型 Revision、最大输入 Token 和切片参数，任一项变化都使当前 Chunk 索引过期。

## 5. Chunk 身份与引用边界

当前把 `chunk_id` 视为公开、稳定、不透明的标识：

- 应用重启、FTS 重建和 Embedding 重建不改变 `chunk_id`。
- 临时 CDM 删除不改变已经入库的 Chunk。
- 已使用的 `chunk_id` 不得静默复用到另一段内容。
- 资料更新和重新切片时如何继承 Chunk ID 暂缓设计。

需要严格区分：

- **索引重建**：从已有 Chunk 重建 FTS 或 Embedding，不影响身份。
- **Chunk 重建**：重新解析原始资料并切片，可能影响身份，当前不实现自动迁移。

数据库内部通过 `material_sources.id + chunk_id` 找到 Chunk 记录，再以该记录的 `start_offset`、`end_offset` 和 Source 的 `content_hash` 回到原始 TXT/Markdown。`material_sources.id` 是内部关联身份，不进入 LLM Tool Result；长期引用不能指向临时 CDM Node、FTS Row ID、Embedding 行或绝对文件路径。

## 6. SQLite 与 FTS5

### 6.1 Chunk 内容表

Source 和 Chunk 的完整字段以 [数据库设计](./DATABASE_DESIGN.md) 为准。`material_chunks.source_id` 引用 `material_sources.id`；每个 Chunk 保存内容 Hash、顺序和原文字节范围。Repository 写入前校验资料版本、字节长度及范围，在短事务中替换同一资料的 Chunk 集合。

### 6.2 External Content FTS

```sql
CREATE VIRTUAL TABLE material_chunk_fts USING fts5(
  content,
  content = 'material_chunks',
  content_rowid = 'chunk_rowid',
  tokenize = 'trigram'
);
```

这里的 External Content 指 FTS5 从同一个 SQLite 数据库中的 `material_chunks` 读取正文，不是引用文件系统里的 Chunk 文件。FTS5 的 `*_data`、`*_idx`、`*_docsize` 和 `*_config` 仍会存在，它们是倒排索引的内部影子表，不是重复的业务表。

写入、更新和删除必须通过同一个 Repository 事务同时维护内容表与 FTS。FTS 校验失败时可以执行 `rebuild`，不能反向用 FTS 内容恢复事实源。

### 6.3 中文检索

- 普通中文片段优先使用 FTS5 trigram。
- 两字人名、短别名、编号和精确专名不能只依赖 trigram，应使用标题、人名、别名等精确字段索引补充。
- 查询必须先限制当前项目和允许的资料范围，再召回正文。
- 资料工具 返回项目内唯一的资料 `title`、稳定 `chunkId` 和纯文本 `content`，不返回内部 `material_sources.id`、临时 CDM、标题路径、字节范围、SQLite Row ID、内部 FTS Rank 或实现表名。

## 7. Embedding 与向量存储

### 7.1 数据模型

Embedding 与 Chunk 分离：`embedding_models` 保存模型自然身份，`chunk_embeddings` 关联模型、Chunk、内容 Hash 和向量。具体约束由 [数据库设计](./DATABASE_DESIGN.md) 与当前 Schema 源码维护，不在这里复制建表语句。

`(model_name, revision)` 是模型的自然唯一身份；同名模型升级后登记新的 Revision，不覆盖旧向量。`embedding_model_rowid` 只是 SQLite 内部整数关联键，不进入配置、日志或 RAG 公共接口。运行时 `modelId` 可继续用于诊断和 Worker 命名，但不写入模型表。模型表不保存 `model_hash`、维度、距离算法或推理运行参数。向量维度由 `length(embedding) / 4` 或 `vec_length(embedding)` 得到，同一模型行号下的维度一致性由 Repository 校验。

向量由 `node-llama-cpp` 在 Worker 中运行本地 GGUF 模型生成，以无头部的 IEEE 754 Float32 Little-Endian 连续 BLOB 保存，不使用 JSON 数组。当前中文模型为 `BAAI/bge-small-zh-v1.5`，英文模型为 `BAAI/bge-small-en-v1.5`；具体 Revision 由 `embedding_models` 登记。`material_chunks.content_hash` 记录当前 Chunk 纯文本 Hash，`chunk_embeddings.content_hash` 记录生成该向量时的 Hash；两者不一致时向量过期。原始空间约为 `Chunk 数量 × 维度 × 4 字节`，尚未包含 SQLite 页、索引和元数据开销。

写入时，Little-Endian 平台将 `Float32Array` 的有效内存范围映射为 `Uint8Array`，绑定到 `vec_f32(?)` 进行格式校验后保存。实现必须在边界确认本机字节序，非 Little-Endian 平台显式转换。Query Embedding 使用同一协议作为查询参数，不写入数据库。

### 7.2 当前查询方式

当前采用可解释、容易验证的精确搜索：

1. SQLite 按当前项目、资料类型、访问范围和 Source 状态过滤候选。
2. 通过当前模型的 `model_name + revision` 解析内部 `embedding_model_rowid`，只选择该模型且 `chunk_embeddings.content_hash = material_chunks.content_hash` 的向量。
3. SQLite 使用 `vec_distance_cosine(embedding, vec_f32(?))` 计算精确余弦距离并返回 Top-K，距离越小越相似。
4. 与 FTS 结果融合后再读取需要展示和发送给模型的正文。

该方案没有 ANN 训练和索引参数；`sqlite-vec` 负责原生距离计算，但 `chunk_embeddings` 仍是普通业务表，不创建固定维度 `vec0`。它适合先验证一部作品约数万 Chunk 的真实延迟和召回。超过当前架构定义的项目级软上限时记录指标，而不是预先引入复杂索引。

### 7.3 可替换接口

```ts
interface VectorIndex {
  upsert(records: VectorRecord[]): Promise<void>;
  remove(chunkIds: string[]): Promise<void>;
  search(
    query: Float32Array,
    filter: VectorFilter,
    limit: number,
  ): Promise<VectorHit[]>;
  rebuild(model: EmbeddingModelInfo): Promise<void>;
}
```

`VectorIndex` 的公共类型只表达向量、过滤、距离和结果，不出现 `vec0`、`vec1`、`nprobe`、`nbucket`、`codesize` 等扩展专属参数。

## 8. sqlite-vec 与 SQLite vec1 的选择

两者都是 SQLite 扩展，不是独立向量数据库服务。以下比较只记录当时选型依据，不代表未来版本状态判断；升级前必须重新评测当时版本。

| 维度 | sqlite-vec | SQLite vec1 |
|---|---|---|
| 维护方 | Alex Garcia 社区项目 | SQLite 官方项目 |
| 当前定位 | pre-v1；提供 `vec0`、距离函数和多种语言绑定 | 0.7；提供精确 NN 与基于 IVFADC/OPQ 的 ANN |
| Node.js 集成 | 有 NPM 绑定和 Node.js 文档 | 官方文档以编译 C 扩展为主，需要自行完成 Node/Electron 集成与分发 |
| 平台目标 | 桌面、移动端、WASM 和嵌入式平台已有明确支持路径 | C 实现可移植，x86/ARM 有 SIMD；官方仍说明测试不足，WASM SIMD 等能力尚在路线图中 |
| 向量类型 | Float32、Int8、Bit | 当前以 Float32 为主 |
| ANN | 当前 `vec0` 是穷举式精确 KNN，不提供可作为基线的 ANN | IVFADC/OPQ，需要训练、参数选择和通常必需的重排 |
| CleoDoc 当前结论 | 当前使用基础向量校验和距离函数，不使用 `vec0` 或实验性 ANN | 保持观察，成熟后通过相同接口评测 |

最终选型：

- **现在：SQLite 普通表 + Float32 Little-Endian BLOB + sqlite-vec 精确余弦。** 这是当前查询方式。
- **sqlite-vec 的当前边界。** 只使用 `vec_f32()`、`vec_length()` 和 `vec_distance_cosine()`；不创建 `vec0`，不让固定维度虚拟表成为领域存储。必须锁定确切版本，因为官方仍标记为 pre-v1。
- **后续候选：SQLite vec1。** 官方维护是长期优势，但当前测试、打包和 ANN 训练复杂度不适合作为 CleoDoc 首版基础设施。
- 引入 `vec0`、vec1 或 ANN 前，必须用相同数据集比较 Top-K 召回、P50/P95 延迟、索引时间、内存、磁盘和各目标平台安装包增量。
- Desktop 运行时必须使用支持 `node:sqlite.loadExtension()` 的 Node.js 版本；Windows、macOS 和 Linux 发布前分别验证扩展加载与签名。扩展加载失败不得损坏 Chunk、FTS 或原始资料，并应返回明确的向量检索不可用错误。

官方参考：

- [SQLite FTS5](https://www.sqlite.org/fts5.html)
- [sqlite-vec](https://alexgarcia.xyz/sqlite-vec/)
- [sqlite-vec API Reference](https://alexgarcia.xyz/sqlite-vec/api-reference.html)
- [SQLite vec1 概览](https://sqlite.org/vec1/doc/trunk/doc/vec1.md)
- [SQLite vec1 User Manual](https://sqlite.org/vec1/doc/trunk/doc/vec1intro.md)

## 9. 混合检索

```mermaid
flowchart LR
    QUERY["用户或 Agent 查询"] --> FILTER["项目与权限过滤"]
    FILTER --> EXACT["精确名称与别名"]
    FILTER --> FTS["FTS5 召回"]
    FILTER --> VECTOR["向量召回"]
    EXACT --> RRF["去重与 RRF 融合"]
    FTS --> RRF
    VECTOR --> RRF
    RRF --> RERANK["任务相关重排"]
    RERANK --> BUDGET["上下文预算装箱"]
    BUDGET --> CONTEXT["RetrievalContext"]
```

- 精确名称、FTS 和向量召回是并列能力，不用向量检索替代全文检索。
- 融合默认使用 RRF，避免直接比较 BM25 分数和余弦距离。
- 去重只合并重复展示，不删除不同来源的证据关系。
- 只有最终进入上下文候选区的 Chunk 才进入内存 `RetrievalContext.items`。
- 检索失败不得阻止用户查看原始资料；只有显式选中的证据可以发送给远程模型。

当前实现采用 `research` Profile：在同一项目与 `material` 范围内并列执行完整字符串 Exact、基于 trigram 的 FTS 和当前查询语言的 Vector 召回。默认每路最多召回 20 条，使用 `Σ 1 / (60 + rank)` 进行 RRF；融合结果按公开 `chunk_id` 合并通道，排除同一 Source 中范围重合度不低于 80% 的低排名 Chunk，再执行单一来源占比、12,000 字符上下文预算和调用方结果数量限制。以上参数均来自软件 YAML 的 `rag.retrieval`。向量路径不可用时返回错误码并继续 Exact + FTS，不静默伪造向量结果。

普通检索不持久化 Query、候选排名、排除项或结果快照。`HybridRetrievalResult` 只包含运行诊断和一个内存 `RetrievalContext`；后者只包含最终采用的 `RetrievalCandidate[]` 与正文字符总数，调用方统一读取 `retrievalContext.items`。未采用候选只对 RAG Debug 有价值，不进入公共结果。当前预算单位明确为 Unicode 字符，不冒充 LLM Token；何时由 Provider Tokenizer 提供精确证据 Token 预算仍待模型适配层设计。

### 9.1 RAG Tool Result

资料工具 向 LLM 返回纯文本证据和允许公开的资料选择信息：

```json
{
  "title": "Triton 编程指南",
  "chunkId": "chk_8r2v5x9m",
  "content": "Triton 是一个用于编写高性能 GPU 内核的语言和编译器。"
}
```

`title` 在一个项目内唯一，用户可以在导入后修改；CleoDoc 在 Tool 执行边界把 title 解析为内部 `material_sources.id`。默认不向 LLM 返回 Source UUID、Source Hash、原文字节范围、SQLite Row ID、FTS Rank、绝对路径、临时 CDM 或 Node ID。LLM 只需要复制 Tool 明确返回的 `title` 与 `chunkId`，但模型仍可能填写不存在或不匹配的值，因此后续写入正式文档时必须重新验证。

### 9.2 Reference 与原文回溯

正式 CDM 支持三种引用：

- LLM Chunk 引用：同时存在 `source` 和 `chunk_id`。
- LLM 文献引用：只有 `source`。
- 用户文献引用：只有 `source`，用户不接触 Chunk 信息。

CDM `<reference>` 的 `source` 属性尚未与 RAG Tool 的 title 契约绑定。Tool Result 到正式 CDM 引用的转换、资料改名后文献显示名称如何刷新，留到 Draft 自动写入和引用校验实现时确定；不得因此把内部 Source UUID 暴露给模型。

Chunk 引用的回溯链路为：

```text
<reference source + chunk_id>
→ material_chunks
→ sources
→ 校验当前原始文件 SHA-256
→ [start_offset, end_offset)
→ 原始 TXT / Markdown
```

CleoDoc 自动检查 Source、Chunk、归属关系、项目范围和原始文件 Hash。不存在、归属错误或来源已经变化的引用保留为无效或过期状态，不能静默删除或改指其他 Chunk。

数据库关系正确不代表 Chunk 在语义上支持 LLM 写出的陈述。语义检查由用户主动发起；未来 GUI 的“引用修复”会让 LLM根据当前文字重新检索并提出修改建议，用户也可以直接修改文献、删除 `chunk_id` 将其降级为文献引用，或删除整个引用。完整标签语义见 [CDM 设计](./CDM_DOCUMENT_FORMAT_DESIGN.md)。

## 10. 生命周期与故障恢复

### 10.1 新增或修改资料

1. 安全保存或读取项目内原始资料。
2. 计算原始文件 SHA-256，并与 Source 当前 `content_hash` 比较。
3. 在数据库事务外解析临时 CDM，并检测符合条件的正文块语言。
4. 根据主要语言选择 GGUF 模型，加载其 Tokenizer，并按 Token 上限生成纯文本 Chunk。
5. 校验每个 Chunk 的 Token 上限和连续字节范围。
6. 以短事务切换 Source Hash、语言、Chunk 集合和 FTS。
7. 在 Worker 中使用同一模型生成缺失或过期的 Embedding。
8. 每批结果写回前重新校验 Source 与 Chunk 状态；只写入仍匹配的向量，过期结果丢弃，未完成部分由下次任务补齐。

检测到原始 Hash 变化后，新 Chunk 全部成功前不能覆盖 Source 的旧 `content_hash`。资料更新后的 Chunk ID 继承和已有引用迁移暂不实现。

### 10.2 删除资料

删除资料时，同一个受控流程必须删除当前来源的 Chunk、FTS 项、Embedding 和其他派生缓存，并列出依赖该来源的设定、章节或任务。不得只删除原始文件而留下仍可检索的孤立内容。

### 10.3 中断和损坏

- 解析、切片或 Embedding 在数据库写事务外运行。
- 应用退出或任务取消后，已完成向量保持单条原子有效，未完成 Chunk 仍表现为缺失或失效；下次任务只补齐这些 Chunk，不创建无法识别的半条向量。
- Tokenizer 或 Embedding 模型加载失败时保留原始资料，不静默退回旧字符切片。
- FTS 或向量表损坏时从已有纯文本 Chunk 重建。
- Chunk 表损坏时从原始资料重新解析和切片；开发期临时 CDM不是重建前提。
- 导入资料的临时 CDM 损坏或删除不影响现有检索和引用回溯。
- 原始资料损坏或缺失时停止重建并向用户报告，不用派生 Chunk 冒充原件。

## 11. 版本范围

### 当前范围

- 将 TXT、Markdown 解析为可删除的临时 CDM，固定丢弃纯展示样式。
- 检测符合长度下限的 `<p>` 与 `<blockquote>` 正文块语言，并以 `languages` 列表保存；当前按主要语言选择中文或英文 GGUF 模型。
- 使用 Embedding 模型自身的 Tokenizer 实现确定性 Baseline Chunk：超长块在 Token 上限前向前寻找自然边界，同一标题区域内的小块按 Token 上限贪心向前合并，并保留连续原文字节范围。
- 使用 `node-llama-cpp` 加载 GGUF，并以同一模型完成 Tokenize 与 Embedding。
- 实现 `material_chunks.content_hash`、`embedding_models`、`chunk_embeddings`、Float32 Little-Endian BLOB，以及基于 sqlite-vec 的精确余弦检索。
- 使用 FTS 与向量的混合召回、内存 `RetrievalContext`，并通过三个 RAG Tool 提供资料列表、混合检索和相邻 Chunk 精读。项目业务与资料工具 使用项目内唯一 title 选择资料并在内部解析为 `material_sources.id`；LLM 可见 JSON 不包含 Source UUID。
- 数据库内部通过 `material_sources.id + chunk_id` 校验归属并回溯 TXT/Markdown 原文；内部 Source UUID 不对 LLM 公开。
- 使用 sqlite-vec 的稳定基础函数，不创建 `vec0`，不引入 vec1，不实现 ANN。

### 后续版本

- 实现 CleoDoc 自有 DOCX、带文本层 PDF 和网页快照适配器。
- 评估表格、脚注、图片说明和复杂阅读顺序。
- 在固定基准证明必要后试验 sqlite-vec 的 `vec0` 或届时稳定的 ANN 能力。
- vec1 达到可接受的稳定性和跨平台分发条件后再参与同一基准。
- 扫描 PDF OCR、模型驱动语义切块和复杂版面恢复继续保持在首版范围之外。

## 12. 验证标准

### 解析

- 固定 TXT/Markdown 样本的标题、段落、列表、引用、代码和表格边界输出可重复。
- 纯展示样式不会进入临时 CDM 或 Chunk 文本。
- 每个可检索文本都能通过 Source Hash 与字节范围定位回原始文件。
- 不支持或无法可靠解析的结构产生 warning 或 partial，不静默丢失。
- 同一原件和相同解析器版本生成相同的规范化 CDM。

### Chunk

- 不跨章节错误拼接，不在普通情况下截断句子或连续对话。
- 同一输入和同一配置生成相同 Chunk。
- 每个最终 Chunk 经当前 Embedding 模型的完整输入 Token 统计后都不超过模型上限。
- `content` 只包含纯文本，不保存 CDM、Markdown、Node ID 或标题路径。
- 每个 Chunk 对应项目内规范化 UTF-8 资料副本中的一个连续字节范围。
- Chunk 可以从原始资料重新解析和切片，不需要 Chunk 文件或持久化 CDM。

### 检索

- 精确名称、两字人物名、近义描述和正文片段都能命中相应证据。
- 当前固定正确性语料同时报告 Vector 与 Hybrid Top-1/Top-5；中文均为 100%，英文 Hybrid Top-1 为 75%、Top-5 为 100%。该数据只作为程序回归基线，正式质量基准延后建设。
- 10–15 万字正文加常规资料库保持交互级响应。
- 项目检索不返回未显式链接的其他项目资料。
- Embedding 不可用时 FTS5 仍可工作。
- 删除资料后无法再从 FTS 或向量结果中检索到该资料。
- RAG Tool 只向 LLM 返回项目内唯一 title、公开 Chunk ID 和纯文本证据。
- Chunk 引用能够回到原件；Source Hash 变化时引用被标记为过期。

### 语言与模型

- 标题、列表、代码和不足长度下限的短块不会干扰资料语言判断。
- 中文、英文和中英分段资料分别得到稳定、顺序确定的 `languages`。
- 当前只按主要语言选择模型；多语言多模型索引没有被当前实现静默模拟。
- Tokenizer 或 GGUF 加载失败不会损坏原始资料，也不会生成旧字符规则的替代 Chunk。

### 向量后端评测

- 使用同一 Chunk、模型、查询和金标准比较所有后端。
- 当前正确性基准记录 Top-1/Top-5 Recall 与 P50/P95 延迟；正式质量基准再增加 MRR、索引时间、峰值内存、磁盘空间和安装包增量。
- 桌面和未来移动端分别测量，不能用服务器成绩替代终端设备成绩。
- 新后端必须能够全量重建并随时回退到基础精确实现。
