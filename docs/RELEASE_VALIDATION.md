# Desktop 发行与验收

Electron 与原生依赖在目标操作系统上打包。发行包必须包含默认配置、`system.md`、两个 GGUF 模型及解包后的原生依赖。CI 构建各平台制品，Windows 运行包另执行功能验证；构建成功不代表安装版和真实远程模型已人工验收。

## 1. 可重复执行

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

## 2. 运行包检查边界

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

## 3. 待完成人工发布门

以下步骤尚不能标记为通过：

1. 用户运行生成的 NSIS 安装包，确认安装位置、启动、退出及卸载行为。
2. 在安装版选择真实模型接口并配置自己的 Key，完成资料检索、审批写入、Web 搜索/读取、手动压缩和重开继续对话。
3. 确认真实模型自主选择工具、真实网络失败时的提示，以及用户可接受的操作和输出。

安装包位于 `release/desktop/CleoDoc Setup 0.1.0.exe`，沿用当前版本号，不代表已正式发布。Windows 本机自动验证不等于干净机器、macOS 或 Linux 安装验收；其他平台由 CI 构建与后续人工检查覆盖。
