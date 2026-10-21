# CleoDoc

CleoDoc 是 AGPLv3、免费、本地优先的中文小说 AI 主笔。作品与本地知识资产是主体；聊天用于委托、解释、决策和评审。

当前产品入口是 Electron + React Desktop。Agent Loop、模型接入、Session 和压缩复用 pi-coding-agent；项目业务、文档、资料处理、UI 与本地 RAG 由 CleoDoc 提供。旧 CLI 和自研 model-providers 已移除。

## 开发环境

- Node.js `>=22.19 <27`，推荐 Node.js 24。
- 使用 Git LFS 获取 `resources/models` 中的实际 GGUF 模型；指针文件不能用于本地索引或打包。

```powershell
npm ci
npm run desktop:dev
```

构建与预览：

```powershell
npm run desktop:build
npm run desktop:preview
```

## 使用与存储

在桌面首页创建或打开项目，在设置页配置 OpenAI-compatible 接口和 API Key，并从软件声明的模型目录选择模型。API Key 由 Electron Main 的系统安全存储保护；不写入项目、YAML 或对话历史。

作品位于 `manuscript/`，资料原件位于 `materials/`，资料元数据位于 `sources/metadata/`。`.cleo/project.json` 记录项目身份；`.cleo/project.sqlite` 保存可重建的资料索引。

一个 Session 对应 `.cleo/sessions/` 内的一份 pi JSONL。桌面支持完整历史、标题修改、原生压缩、停止和多个 Session 并行运行。低风险读取/查询直接执行，修改工具显示实际目标并提供“本次允许 / 本次拒绝 / 总是允许”。文件修改仍执行路径和版本校验。

Web 能力直接集成 pi-web-access，提供 `web_search`、`fetch_content`、`get_search_content`。默认使用无需 Key 的 Exa 搜索与公开网页读取，低风险调用无需审批；不自动将结果导入资料。配置与边界见 [Web 工具接入](./docs/PI_WEB_ACCESS_DESIGN.md)。

系统指令默认读取安装资源 `system.md`；可在软件配置中选择用户自己的替代文本文件。项目指令只保存当前一份 `.cleo/INSTRUCTIONS.md`。

软件默认配置为 `resources/config/software-default.yaml`。用户设置和最近项目状态分别保存为操作系统 CleoDoc 配置目录中的 `config.yaml` 与 `state.yaml`；开发/测试可用 `CLEODOC_HOME` 指定独立目录。配置规则见[软件配置设计](./docs/SOFTWARE_CONFIGURATION_DESIGN.md)。

## 验证

```powershell
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm run desktop:build
```

专项测试直接筛选目录或文件，例如 `npm test -- packages/agent-tools/src`。

| 命令                                   | 验证范围                                                    | 外部依赖与结果目录                                                   |
| -------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------- |
| `npm run validate:agent:real-model`    | 真实模型、GGUF、资料查询、授权写入、压缩及重开              | 使用当前模型配置和进程密钥；`.npm-cache/agent-real-model/`           |
| `npm run validate:web:live`            | 真实 Exa 搜索、公开 RFC 读取与分页                          | 访问公网，模型为 fake；`.npm-cache/web-live/`                        |
| `npm run validate:desktop:interaction` | 真实桌面 UI、审批、正文刷新、改名、并行/停止和三个 Web 工具 | 推理、索引与 Web 传输使用固定样例；`.npm-cache/desktop-interaction/` |
| `npm run validate:desktop:packaged`    | Windows 运行包、真实 GGUF/RAG、审批、Web、压缩及重启恢复    | 先打包，推理和 Web 传输使用固定样例；`.npm-cache/desktop-packaged/`  |

真实模型验证前先检查 `scripts/validate-agent-real-model.ts`，为当前进程设置 `CLEODOC_API_KEY` 与 `CLEODOC_REAL_MODEL_ALLOW_WRITE=1`，仅授权独立合成样例内的写入。自动测试不使用真实远程模型。

## Desktop 打包

```powershell
npm run package:desktop:dir
npm run package:desktop
```

Windows 打包后运行 `npm run validate:desktop:packaged`，可在独立配置下检查真实运行包、GGUF、工具、压缩和重启恢复；推理与 Web 使用固定样例。报告与人工发布门见 [发行验收](./docs/PI_RELEASE_VALIDATION.md)。

产物位于 `release/desktop/`。原生依赖应在目标操作系统上构建，GitHub Actions 的 Package Desktop 工作流提供平台制品。安装版与真实模型验收状态以开发计划为准，不由自动化构建代替。

## 项目文档

- [文档索引](./docs/README.md)
- [开发原则](./AGENTS.md)
- [当前技术架构](./docs/TECHNICAL_ARCHITECTURE.md)
- [开发计划与验收状态](./docs/DEVELOPMENT_PLAN.md)
- [pi 主笔对话运行](./docs/PI_CHAT_RUNTIME_DESIGN.md)
- [Desktop 与 pi 对话接入](./docs/DESKTOP_PI_CHAT_DESIGN.md)
- [数据库与项目存储](./docs/DATABASE_DESIGN.md)
- [本地 RAG 与索引](./docs/LOCAL_RAG_INGESTION_DESIGN.md)
