# CleoDoc 开发计划

> 本文件是实施状态、任务顺序和发布门的唯一来源。
>
> 产品范围见 [PRD](./PRD.md)，系统边界见 [技术架构](./TECHNICAL_ARCHITECTURE.md)，桌面结构和组件技术方案见 [桌面 UI 结构设计](./DESKTOP_UI_STRUCTURE_DESIGN.md)。

## 0. 当前优先事项：pi Agent 迁移

**状态：原后续开发计划暂停。** 自 2026-10-20 起，暂不继续下文 v0.3 剩余任务、v0.4 和后续候选能力，优先讨论以 pi Agent 框架替代自研 Agent Loop、工具执行和上下文压缩等通用机制，让 CleoDoc 集中维护文档处理、UI 与本地 RAG。

当前已完成[技术架构基线](./TECHNICAL_ARCHITECTURE.md)梳理，目标架构与工具授权流程已通过用户审核。统一按[pi Agent 迁移设计](./PI_AGENT_MIGRATION_DESIGN.md)推进 SDK 验证、业务分层、存储、工具与 Desktop 切换；代码尚未迁移。

当前已确认使用 pi-coding-agent SDK 承接 Session、JSONL、上下文压缩与模型接入，复用其底层 Agent Loop 和工具执行；不兼容旧项目，不建设旧数据转换、双写或旧项目升级路径。新格式计划使用 Schema v13，具体结构在 M2 落实；当前实现仍是自研 Agent 与 Schema v12，不能提前按新格式改写现有项目。

**后续废弃 CLI。** 本次迁移和后续新功能仅面向 Desktop，不要求 CLI/TUI 接入、新功能双端一致、终端审批或 CLI 发行验收。现有 CLI 状态保留为历史基线；代码删除与打包入口清理在实施阶段安排，本次只更新设计文档。

下文保留已完成状态和原版本范围，供后续重新排期使用；其中“需要实现”和依赖顺序不再表示当前继续执行的授权。迁移按以下阶段推进；正式发布版本号与原计划恢复时机另行排期。

### 0.1 当前迁移执行清单

阶段技术内容与验收门以[迁移阶段与验收](./PI_AGENT_MIGRATION_DESIGN.md#8-实施阶段与验收)为准，此处只维护执行状态。

| 阶段 | 交付内容 | 当前状态 |
| --- | --- | --- |
| 架构审核 | 六边形、project 业务切片、集中 agent-tools、事件状态归属 | 已通过。 |
| 技术细化 | 模块依赖、端口、数据归属、改造顺序、验收门 | 文档已编写；代码未实施。 |
| M0 | 锁定 pi 制品，SDK/JSONL/权限与 Electron 最小验证 | 待开始；旧调研结果不替代锁定版本复验。 |
| M1 | filesystem 抽取、依赖整理、project 用例与 scope | 待开始。 |
| M2 | 新格式、Schema v13、原生 pi Session 与元数据、指令存储、项目独占写入；删除独立 Conversation 层 | 待开始。 |
| M3 | 集中工具、单次授权对象保存 args、无参 getAuthKey()、消息模板、公共目录检查与三种决定 | 待开始；[授权流程](./PI_AGENT_MIGRATION_DESIGN.md#63-已确认的授权流程)已确认，代码未实施。 |
| M4 | pi Session、模型配置、主笔上下文、同 Session 压缩与完整历史投影，删除旧 Session 分段语义 | 待开始。 |
| M5 | Desktop 接线、事件投影、操作类型/对象/范围及三选一审批、完整项目生命周期 | 待开始；可见 UI 范围在实施前明确。 |
| M6 | Web 获取/搜索、服务选择；验证普通搜索/公开浏览零审批及真实升级动作的边界 | 待开始；服务尚未选择。 |
| M7 | 删除旧机制、model-providers 与 CLI，安装包验收 | 待开始。 |

下一步从 M0 开始；M1 可先开展不依赖 SDK 的边界整理。M5 依赖 M2～M4，M7 的最终完成依赖全部阶段验收。Web 未落实时如需缩减交付范围，应明确调整计划，不能直接勾选完成。

## 1. 版本策略

- **v0.1：CLI 核心 MVP，已完成。** 已通过 LLM 创作、资料管理、本地 RAG、持久化恢复和跨平台 CLI 发行闭环验收。
- **v0.2：Electron 桌面产品收尾，已完成。** 已以现有 Electron + React 界面完成稳定性、安全性与 Windows 安装包验证；不再用当前手写 UI 体系新增复杂页面或交互。
- **v0.3：桌面 UI 基础与能力迁移。** 接入 Tailwind CSS、shadcn/ui 和 Radix UI，迁移现有 v0.2 页面，并完成原 v0.2 尚未实现的长任务、上下文、Tool 状态、索引与检索界面。
- **v0.4：创作工作室。** 接入 TipTap 与 CDM 编辑适配，并引入 Git 版本控制、版本历史、恢复与语义 Diff。

v0.2 至 v0.4 都复用同一套 Core/Application Service。Renderer 不复制项目、数据库、RAG、Provider 或模型调用逻辑。

## 2. 已完成基线

| 能力 | 当前状态 | 后续安排 |
| --- | --- | --- |
| CLI、项目与安全文件读写 | 完成 | Desktop 与 CLI 继续复用同一 Application Service。 |
| SQLite、资料解析、Chunk、FTS、Embedding、RAG | 完成 | v0.3 补索引状态、检索和恢复界面。 |
| OpenAI-compatible Provider 与安全密钥保存 | 完成 | v0.3 迁移设置界面；新 Provider 另行规划。 |
| Conversation、Session、Reasoning 与流式输出 | 基础桌面界面完成 | v0.3 补压缩、Session、重试与上下文状态界面。 |
| Tool Runtime 与 `ask` 授权 | 基础桌面交互完成 | v0.3 补 Tool 执行状态展示。 |
| Markdown/TXT 作品与资料阅读 | 完成 | v0.4 与编辑器一起重新规划写入与编辑。 |
| 资料导入、重命名、删除与自动索引 | 完成 | v0.3 补索引重建、检索和失败恢复界面。 |
| 资料导入进度与导入历史 | v0.3 完成 | 状态栏任务槽、资料区导入历史、阶段高光提示、失败清理与切换护栏已实现；文件夹批量导入与逐文件进度另行规划。 |
| 当前 Electron + React 桌面外壳 | v0.2 完成 | Windows 安装包已完成构建、安装和实际使用验证；v0.3 迁移至统一 UI 框架。 |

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

| 层次 | 已实现内容 |
| --- | --- |
| Core | `MaterialService.addFile/addText` 接受可选阶段回调，依次上报`同步资料索引`、`提取内容`、`切片`；只报阶段不报数量，CLI 不传回调时行为不变。`embedIndex` 沿用现有进度回调入口，桌面侧只把它当作`生成索引`阶段的存活性信号。 |
| 主进程 | `DesktopProjectRuntime` 内的导入任务表是导入状态唯一事实源，保留最近 50 条记录（原始文件名、阶段、结果、可清理标识、安全错误），只存在于当前项目会话内存，切换或关闭项目时清空，不写 SQLite、不写配置文件、不新增表。 |
| Typed IPC | 新增全量快照推送、快照查询和失败资料清理三个白名单通道，事件与入参均经 Schema 严格校验，额外字段被拒绝。 |
| Renderer | 状态栏在有需要时渲染一个图标加阶段文本控件，点击在资料导航下切换导入历史展开与折叠并确认失败；资料区左栏拆为上下两部分，折叠后只保留底部一条标题行，进行中的行以自左向右高光扫过提示阶段，`prefers-reduced-motion` 下为静态文本。 |
| 失败与护栏 | 导入失败不再弹原生窗口，失败行是该失败唯一报告处并显示简短原因；导入过程中不提供取消；已写入项目的失败资料通过行尾清理按钮复用既有资料删除链路清除。打开项目、新建项目、打开最近项目、关闭项目和退出应用在切换前检查进行中的导入，并由一个原生询问框让用户选择保持现状或中止。 |

已验证行为：导入阶段事件序列为`同步资料索引`→`提取内容`→`切片`→`生成索引`，相同阶段不重复推送；重复内容短路时不上报`切片`；Embedding 失败行带可清理标识且不影响已落盘事实；清理后资料列表、全文检索和索引状态均为空，重复清理不报错；切换项目后导入历史为空。

本项的例外规则：导入任务不提供取消与重试，也不写入任何持久化历史；这是已确认的产品规则，不被下方发布门的“可取消、可重试”要求覆盖。

#### 剩余需要实现

| 任务 | 状态 |
| --- | --- |
| 为聊天生成、上下文压缩、Chunk/FTS 重建和 Embedding 建立统一的项目内任务状态、进度、取消与完成/失败事件。 | 未开始（资料导入任务表已给出项目内任务与快照推送的可参考形式，但不得为此提前建设通用任务中心）。 |
| 状态栏显示当前简短任务状态；详情、错误和重试使用统一的组件交互，不建设独立任务中心。 | 部分完成（状态栏已具备导入一种任务槽与图标加阶段文本形态；其余任务、详情、错误与重试交互未开始）。 |
| 显示上下文预算、自动/手动压缩、压缩中状态、取消、失败重试和 Conversation 下的 Session。 | 未开始（Core 已有`getContextStatus`、`compactConversation` 与 Session 仓储，属接线与界面工作）。 |
| 显示 Tool 的简洁执行中、成功、失败、取消和拒绝状态；不展示原始 Tool JSON。 | 未开始。 |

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

需要重新评审并实现：隐藏 Git 版本引擎、命名版本、安全恢复、版本历史、项目指令与 Revision 历史界面、CDM 语义 Diff 计算和对比/恢复界面。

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
