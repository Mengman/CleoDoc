# pi 迁移发行与验收（M7）

M7 负责迁移收尾、Windows 安装包与运行包验证。M0～M6 的真实模型验收和安装版人工验收仍是最终发布门，不能由固定模型响应替代。

## 1. 交付与范围

- 旧 CLI、model-providers、自研 Agent Loop/Tool Runtime/压缩、Conversation/SQL 会话实现已在前置阶段删除。本次复查生产源码、包依赖和发行入口，没有恢复旧执行链。原生 Session 的消息检查继续保留；旧 SDK 阶段探测由生产链路测试替代。
- `electron-builder.yml` 复用 `npm ci` 已安装的 Electron 运行时；CI 在各目标系统原生打包，避免重复下载相同 Electron。发行资源包含默认系统指令、软件默认配置、两个 GGUF 与原生运行依赖。
- 增加 `validate:desktop:packaged`，启动真正的 Windows 可执行文件和 ASAR 入口，不使用测试版 Main 或测试业务服务。
- 运行包验证发现上游 Web 插件失败提示包含软件目录及未开放的服务配置建议。现在转换为 CleoDoc 错误，保留超时和超大响应分类，不把原始错误文本或 details 交给模型和 UI。
- CI 补充 Desktop 构建；Windows 打包任务执行运行包检查并保存报告、截图与诊断日志，分发制品只包含安装包、更新元数据及 blockmap。

## 2. 可重复执行

```powershell
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
npm run package:desktop
npm run validate:desktop:packaged
```

默认验证 `release/desktop/win-unpacked/CleoDoc.exe`。也可在用户完成安装后指定已安装的可执行文件：

```powershell
node scripts/validate-desktop-packaged.mjs "<安装目录>/CleoDoc.exe"
```

验证结果保存在 `.npm-cache/desktop-packaged/packaged-*/`，其中 `report.json` 记录运行文件 SHA-256、验证项及哪些外部能力使用固定样例；`imports.json` 记录真实导入状态，截图保留审批和桌面状态，失败另有 `error.log`。验证数据保留供检查，不写入真实作品目录。

## 3. 运行包检查边界

| 能力 | 验证方法 |
| --- | --- |
| 生产启动与界面 | 直接运行打包后的 Electron，确认 `app.isPackaged`、ASAR、实际 Renderer、Preload 与 IPC |
| 项目与资料 | 在独立目录创建项目和 SQLite，导入合成 Markdown 资料 |
| GGUF 与本地 RAG | 使用发行包中的真实模型、原生 node-llama-cpp、Worker 与 sqlite-vec，在 CPU 上建立索引并查询 |
| 文件授权 | 从真实输入框发起任务，在真实审批组件点击本次允许，核对原子保存的正文 |
| 三个 Web 工具 | 加载发行包内的原生插件及依赖；HTTP 使用固定公开地址样例，检查分页及错误信息安全 |
| 压缩与恢复 | 原生压缩后关闭项目、退出进程，再启动同一可执行文件，核对同一 JSONL 的完整历史和凭据恢复 |
| 模型协议 | 真实 OpenAI-compatible HTTP/SSE 适配，响应来自本地固定服务；不使用真实远程 LLM |
| 安装程序 | 生成 NSIS 安装包；自动检查运行包，不自动改写本机现有安装、卸载记录或快捷方式 |

检查器通过仅监听回环地址的临时调试连接操作隔离进程，隐藏窗口并替代文件选择与公开网络传输。测试启动器的调试暂停参数不会传给真实 Worker；Worker 入口、GGUF、计算与持久化均不替换。产品代码没有新增测试模式或后门。固定样例 Key 通过实际系统安全存储保存，验证不读取用户现有密钥或项目。

## 4. 本次本机记录（2026-10-21）

- Windows x64 NSIS 安装包构建通过，大小 463575793 字节；未配置发行签名，签名状态为 `NotSigned`，不是正式签名发布版。
- 51 个文件、266 项测试，以及 format、lint、typecheck、Core/Desktop 构建通过。
- 最终运行包的 12 项检查通过，包括真实 GGUF/Worker、RAG、审批写入、三工具、错误信息安全、原生压缩、带已打开项目退出、自动恢复同一项目及历史/凭据。推理和 Web 传输使用固定样例。
- 重命名前的运行报告位于 `.npm-cache/desktop-m7/packaged-1tEvv3/report.json`，同目录保留真实导入记录和截图。
- ASAR 审计确认 Main 与本次构建一致，没有旧 CleoDoc CLI/model-providers 条目，也没有发行验证脚本；两处旧 dist 生成物已清理。审计记录为 `.npm-cache/desktop-m7/artifact-audit.json`。
- 安装包 SHA-256：`60cbff382b8ae02d78e170bc093dc0a44924380eb472102730c80e56afad0fce`。

## 5. 人工发布门

以下步骤尚不能标记为通过：

1. 用户运行生成的 NSIS 安装包，确认安装位置、启动、退出及卸载行为。
2. 在安装版选择真实模型接口并配置自己的 Key，完成资料检索、审批写入、Web 搜索/读取、手动压缩和重开继续对话。
3. 确认真实模型自主选择工具、真实网络失败时的提示，以及用户可接受的操作和输出。

安装包位于 `release/desktop/CleoDoc Setup 0.1.0.exe`，沿用当前版本号，不代表已正式发布。Windows 本机自动验证不等于干净机器、macOS 或 Linux 安装验收；其他平台由 CI 构建与后续人工检查覆盖。
