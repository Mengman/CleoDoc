# CleoDoc Electron IPC 模块化调研

> 调研日期：2026-10-16。状态：研究结论与候选重构方案，尚未修改桌面实现或公开 API。
>
> 对照项目源码固定到 VS Code `a18e6fdd116a0d1e0001daeccd449ef8510c43a0`、Signal Desktop `f3040f3e13b6dca5021c3db149320e0f7a771f0a`、GitHub Desktop `bebc062caafcf818993b9f53397b976d33484231`。它们是成熟项目的架构样本，不代表经过同条件测试的性能排名。

## 1. 是否必须把 UI 与功能调用写在一个文件里

不需要。Electron 规定进程之间通过 IPC 等机制通信，并没有规定所有 IPC handler 必须放在一个文件。官方示例将代码写在 main.js，是为了展示通信模式，不是大型应用的模块划分规范。[Electron IPC 文档](https://www.electronjs.org/docs/latest/tutorial/ipc)

成熟项目常保留一个统一装配入口，但通信契约、服务实现、通信适配、客户端和订阅生命周期可以分散在各自模块中。集中装配方便审计，集中实现所有功能则容易使修改相互影响。

对 CleoDoc，建议保留集中注册入口，按领域拆分 IPC 模块，并把原生对话框、菜单动作与应用服务调用分开。继续使用现有白名单 API 和 Zod 校验，不需要因此引入完整的 RPC 框架。

## 2. CleoDoc 当前实际结构

本次按当前源码统计：

| 文件                              | 行数 | 当前职责                                                                     |
| --------------------------------- | ---- | ---------------------------------------------------------------------------- |
| `main/desktop-ipc.ts`             | 679  | 25 个 invoke handler、调用方校验、原生文件选择、项目操作提示、菜单、事件转发 |
| `preload/index.ts`                | 206  | Renderer API 白名单、调用与事件包装、Schema 校验                             |
| `shared/desktop-api.ts`           | 498  | Channel 名称、Schema、DTO 和整个 API 类型                                    |
| `main/desktop-project-runtime.ts` | 506  | 单活动项目、服务生命周期、任务与领域调用入口                                 |
| `main/desktop-chat-service.ts`    | 200  | 聊天服务调用、流事件投影与审批等待                                           |

因此，“所有功能都写在 desktop-ipc.ts”并不准确。Project、Document、Knowledge、RAG、Agent 已经在 Core 中分离。真正聚集的是 Electron 接线与交互编排：资料导入、聊天审批、主题、项目切换和窗口菜单共享一个注册函数，Schema 导入和错误转换也大量重复。

以导入资料为例，目前的调用路径已经是：

```text
React
  → window.cleodoc 对应方法
  → Preload 白名单
  → desktop-ipc.ts：校验调用方、打开文件选择器
  → DesktopProjectRuntime
  → MaterialService / 索引流程
```

这个方向可以保留。重构的重点是让资料领域的桌面接入代码在同一模块中维护，不是把资料业务挪回 Renderer。

源码入口：[IPC](../apps/desktop/src/main/desktop-ipc.ts)、[Preload](../apps/desktop/src/preload/index.ts)、[契约](../apps/desktop/src/shared/desktop-api.ts)、[项目 Runtime](../apps/desktop/src/main/desktop-project-runtime.ts)。

## 3. VS Code：领域服务与 Channel 适配

### 3.1 通信层与服务层分开

VS Code 的 IPC 抽象包含 `IChannel.call()` 和 `listen()`，对应请求与事件。Main 在应用装配阶段注册 channel；功能代码可以使用显式 Channel/Client，也可以通过 ProxyChannel 将服务接口映射到通信层。

例如存储模块分为：

```text
存储客户端
  → IChannel.call / listen
  → StorageDatabaseChannel
  → IStorageMainService
```

`StorageDatabaseChannel` 负责分派命令和转发事件，实际存储能力由 StorageMainService 提供。这个 channel 不是全应用 IPC 大文件，而是存储领域的通信适配。[存储服务端 Channel](https://github.com/microsoft/vscode/blob/a18e6fdd116a0d1e0001daeccd449ef8510c43a0/src/vs/platform/storage/electron-main/storageIpc.ts)、[存储客户端](https://github.com/microsoft/vscode/blob/a18e6fdd116a0d1e0001daeccd449ef8510c43a0/src/vs/platform/storage/common/storageIpc.ts)

通用 remote service 注册还支持懒实例化和服务代理，使上层业务主要依赖服务接口。注册与服务实现可以位于不同目录，不要求 UI 到处手写 Electron channel。[服务代理注册](https://github.com/microsoft/vscode/blob/a18e6fdd116a0d1e0001daeccd449ef8510c43a0/src/vs/platform/ipc/electron-browser/services.ts)

### 3.2 仍然有集中装配

VS Code 的 electron-main/app.ts 仍集中注册许多服务，并使用 `ProxyChannel.fromService()` 或专用 Channel。它没有消灭中心入口，而是把入口的主要工作限制为服务组合与注册。[Main 装配入口](https://github.com/microsoft/vscode/blob/a18e6fdd116a0d1e0001daeccd449ef8510c43a0/src/vs/code/electron-main/app.ts)

对 CleoDoc 值得借鉴的是“服务接口、领域通信适配和集中装配分离”。VS Code 的依赖注入容器、通用代理与多进程基础设施规模较大，不宜整体搬入当前项目。

## 4. Signal Desktop：领域 Channel 与重工作线程分开

Signal 的 SQL 通信有专门模块：`app/sql_channel.main.ts` 注册 SQL 读、写等 channel，接收 MainSQL 服务；`ts/sql/channels.preload.ts` 封装请求、超时、活动任务计数和关闭等待；`ts/sql/Client.preload.ts` 提供领域数据调用。

```text
SQL Client
  → SQL Channel Client
  → SQL Channel Handler
  → MainSQL
  → SQL Worker
```

SQL handler 不直接实现全部数据库逻辑，而是转交已注入的服务。设置相关通信又有独立 SettingsChannel 模块。[SQL 服务端](https://github.com/signalapp/Signal-Desktop/blob/f3040f3e13b6dca5021c3db149320e0f7a771f0a/app/sql_channel.main.ts)、[设置 Channel](https://github.com/signalapp/Signal-Desktop/blob/f3040f3e13b6dca5021c3db149320e0f7a771f0a/ts/main/settingsChannel.main.ts)

性能相关的另一个边界是 MainSQL 使用 worker_threads 组织数据库工作，而不只是将代码分成更多文件。通信客户端还管理关闭期间未完成的请求。[MainSQL 与 Worker](https://github.com/signalapp/Signal-Desktop/blob/f3040f3e13b6dca5021c3db149320e0f7a771f0a/ts/sql/main.main.ts)、[SQL 通信客户端](https://github.com/signalapp/Signal-Desktop/blob/f3040f3e13b6dca5021c3db149320e0f7a771f0a/ts/sql/channels.preload.ts)

对 CleoDoc，可以借鉴领域模块与任务生命周期管理。Signal 的 SQL RPC 权限和进程信任模型不能直接照搬；CleoDoc 仍应向 Renderer 暴露小说应用操作，不暴露任意数据库方法或 SQL。

## 5. GitHub Desktop：类型化契约与安全包装

GitHub Desktop 使用 `ipc-shared.ts` 描述请求及响应 channel 的类型，Main 的 ipc-main 包装器把 channel 名、参数和返回值关联起来，并统一检查 IPC sender；客户端包装器提供同样的类型约束。

```text
共享 Channel 签名
  ├─ Main 类型化 handle/on + sender 检查
  └─ 客户端类型化 invoke/send
```

这是一种比完整服务代理轻的方案，适合减少 channel 字符串和调用类型不一致。[共享契约](https://github.com/desktop/desktop/blob/bebc062caafcf818993b9f53397b976d33484231/app/src/lib/ipc-shared.ts)、[Main 包装器](https://github.com/desktop/desktop/blob/bebc062caafcf818993b9f53397b976d33484231/app/src/main-process/ipc-main.ts)、[客户端包装器](https://github.com/desktop/desktop/blob/bebc062caafcf818993b9f53397b976d33484231/app/src/lib/ipc-renderer.ts)

但它的 main.ts 仍有大量集中 IPC 注册。因此不能得出“成熟应用从不写大入口”的结论。值得借鉴的是共享契约和统一安全边界；不能因为用了 TypeScript，就省略 CleoDoc 已有的运行时 Zod 校验，也不照搬其中的同步 IPC 用法。[Main 入口](https://github.com/desktop/desktop/blob/bebc062caafcf818993b9f53397b976d33484231/app/src/main-process/main.ts)

## 6. 对照后得到的共同原则

| 原则                 | 对 CleoDoc 的含义                                      |
| -------------------- | ------------------------------------------------------ |
| 统一入口可以保留     | registerDesktopIpc 负责组合，不承载各领域交互流程      |
| 通信不是业务实现     | handler 做身份检查、校验、DTO 转换和服务调用           |
| 契约独立             | 按领域保存 Schema、请求响应类型与事件类型              |
| 客户端隐藏通信细节   | React 调用领域 API，不操作原始 ipcRenderer             |
| 基础安全统一         | 所有模块复用调用方检查和安全错误转换                   |
| 订阅有明确生命周期   | handler、服务订阅和 Renderer listener 能按所属范围释放 |
| 性能按工作和消息管理 | CPU 工作位置、消息频率、数据量和渲染更新比文件数重要   |

## 7. CleoDoc 建议采用的模块结构

采用“领域 IPC 模块 + 小型公共注册器 + 显式契约”，先保留现有公开方法名和 channel 名称：

```text
apps/desktop/src/
├─ main/
│  ├─ ipc/
│  │  ├─ index.ts                 # 组合所有模块，返回统一 dispose
│  │  ├─ register-handler.ts      # 调用方、输入输出校验、安全错误边界
│  │  ├─ project-ipc.ts
│  │  ├─ manuscript-ipc.ts
│  │  ├─ materials-ipc.ts
│  │  ├─ conversation-ipc.ts
│  │  ├─ settings-ipc.ts
│  │  └─ window-ipc.ts
│  ├─ project-dialogs.ts          # 项目选择与现有中断确认
│  ├─ material-dialogs.ts         # 资料文件选择
│  └─ 现有 Runtime / Services
├─ preload/
│  ├─ index.ts                    # 组合白名单后 exposeInMainWorld
│  ├─ project-api.ts
│  ├─ materials-api.ts
│  ├─ manuscript-api.ts
│  ├─ conversation-api.ts
│  └─ settings-api.ts
└─ shared/
   ├─ desktop-api.ts             # 兼容导出与最终 API 类型
   └─ contracts/
      ├─ project.ts
      ├─ manuscript.ts
      ├─ materials.ts
      ├─ conversation.ts
      ├─ settings.ts
      └─ common.ts
```

这不是要求每个文件达到某个行数，而是让修改一项资料功能时，主要查看 materials 的契约、客户端、handler 和服务。必要的层次是真实的跨进程边界，不再为简单操作增加 Controller、Manager、Facade 等同义转发层。

统一入口可以保持这样的形式，具体依赖按模块最小化注入：

```ts
export function registerDesktopIpc(deps: DesktopIpcDependencies): () => void {
  // Compose feature IPC modules and release them in reverse order.
  const dispose = [
    registerProjectIpc(deps.project),
    registerManuscriptIpc(deps.manuscript),
    registerMaterialsIpc(deps.materials),
    registerConversationIpc(deps.conversation),
    registerSettingsIpc(deps.settings),
    registerWindowIpc(deps.window),
  ];
  return () => [...dispose].reverse().forEach((release) => release());
}
```

这是候选结构示意，尚未实现。公共注册器只处理重复的通信边界，不根据 Renderer 传入的 serviceName/methodName 反射调用任意服务，也不把整个 Runtime 暴露给 Renderer。

### 7.1 安全检查不能在拆分时丢失

保留当前 `requireMainWindow` 的主窗口与主 frame 检查，所有模块通过统一注册器进入；输入和输出继续校验，错误继续转换为公开 DTO。Preload 仍只暴露固定函数，回调不能收到原始 Electron event。[Electron 安全建议](https://www.electronjs.org/docs/latest/tutorial/security)

Main handler 建议在应用启动时注册一次，执行时解析当前活动项目，不在注册时捕获之后可能已关闭的 ProjectService。Renderer reload 只重建客户端订阅，不重新注册同名 Main handler。

释放时使用所拥有 channel 的 removeHandler 和具体 listener 的解除订阅，不使用 removeAllListeners 清理其他模块。当前注册函数返回 void；增加 disposer 是让所有权明确，并不等于已经发现当前单次启动场景存在泄漏。

### 7.2 与 pi Agent 迁移保持独立

conversation-ipc 仍调用 DesktopChatService。后续 Core 内部换成 pi AgentSession，只需要替换服务适配，不需要改 Renderer 或其他领域 IPC。

pi 插件提供的工具不自动成为 IPC endpoint。工具权限、Renderer 调用方校验和项目作用域是三个不同边界，不能合并为一个万能调用入口。

## 8. 模块化与性能分别处理

### 8.1 拆文件不会直接加速 IPC

25 个 handler 放在一个文件，或分散到六个模块，通常不会改变 Electron 的消息运输成本。async handler 也不意味着 CPU 工作自动进入后台线程。

实际应测量的是 Main 事件循环阻塞、序列化和数据量、事件发送频率、React 提交次数、长任务取消延迟。Electron 官方性能建议强调避免阻塞 Main、避免同步 IPC，并先定位瓶颈。[性能指南](https://www.electronjs.org/docs/latest/tutorial/performance)

### 8.2 当前值得测量的位置

- 模型 delta：当前 DesktopChatEventStream 对收到的 delta 发事件。若消息过密，评估短时间合并和 Renderer 批量更新；审批、错误、完成、取消等控制消息立即发送，结束时 flush，保证内容顺序不变。
- 导入进度：当前事件携带历史任务快照，应测量快照增长后的大小与频率，再决定增量事件、分页或节流，不直接认定它已经是瓶颈。
- 长文档与历史：根据实际体积考虑范围读取和分页，不为每次小查询新增另一套传输协议。
- CPU 密集任务：CleoDoc 的 Embedding 已在 Worker 中运行。解析、同步数据库查询或未来插件代码是否阻塞 Main，应先 profile；如果迁到 Worker/utility process，应把相关服务与连接放在相应工作边界，不跨线程共享 SQLite 连接。

### 8.3 何时考虑 MessagePort

若测量证明高频或大体积数据通道是瓶颈，可以为特定数据路径评估 MessagePort，或让工作进程与 Renderer 建立专用通信。它不替代权限、Schema、请求关联和取消，也不能保证任意数据都零拷贝。当前项目管理和设置操作继续使用 invoke/handle 足够。[MessagePort 文档](https://www.electronjs.org/docs/latest/tutorial/message-ports)

## 9. 建议的重构顺序

1. 先拆 shared 契约和 Main 领域模块，使用 barrel 保留公开导出；channel、DTO 和 UI 行为不变。
2. 将原生文件选择、项目确认和菜单动作移出注册文件，继续复用现有服务与 guard。
3. 提取最小的安全注册器，统一调用方、校验与错误边界；各模块返回 disposer。
4. 按相同领域拆 Preload，入口只组合固定白名单；React API 第一阶段保持兼容。
5. 运行既有 IPC 契约、项目生命周期、聊天和审批测试。只对实际安全规则、释放行为或缺陷增加必要回归测试，不为文件拆分本身新增单元测试。
6. 单独 profile 消息量和 Main 工作，再决定事件合并或工作进程改造。不要把“模块拆分”“Agent 更换”“性能优化”捆成一个无法判断收益的改动。

这次调研没有修改桌面实现。建议先采用类似 GitHub Desktop 的轻量类型化安全边界，再借鉴 VS Code 的领域 Channel 分工；性能则参考 Signal 的工作隔离和任务生命周期，按测量结果演进。

## 10. 本次验证范围

已核对当前本地实现和上述固定提交的源码，没有进行三个应用的性能对比或 CleoDoc profiling。仓库 format:check、lint、typecheck、本文显式 Markdown 格式和相对链接检查通过。

运行了桌面契约、项目 Runtime 和聊天服务共 32 项既有测试。两次运行均为 31 项通过、1 项在创建临时项目目录时遇到 EPERM，且失败用例不同；降低 worker 数后问题仍出现。此次不能报告测试全绿，也没有据此修改产品代码或测试断言。正式重构时仍需在正常文件系统环境下完成这些回归检查。
