# CleoDoc 文档导航

## 产品与开发

| 入口 | 内容 |
| --- | --- |
| [开发原则](../AGENTS.md) | 产品定位、设计原则与编码测试要求；未经用户批准不得修改 |
| [产品需求](./PRD.md) | 用户价值、当前产品边界和后续创作需求 |
| [开发路线图与待办](./DEVELOPMENT_PLAN.md) | CDM/TipTap、体验优化、创作扩展、多格式资料、图片与导出的建议顺序和验收 |

## 技术设计

[技术设计总览与索引](./technical-design/ARCHITECTURE_OVERVIEW.md) 是技术阅读入口，包含整体架构、project 业务切片、资料处理与事件流程、源码映射，以及各领域专题索引。当前代码的架构瓶颈诊断、目标架构改造方案及问题解决对照见 [架构问题诊断与演进设计](./technical-design/ARCHITECTURE_EVOLUTION_DESIGN.md)。

所有技术设计集中于 `technical-design/`，包括 Session、工具授权、Desktop 接入、数据存储、本地 RAG、配置、UI、后续文档协议与架构演进设计。

## 验证与测量

| 文档 | 内容 |
| --- | --- |
| [发行与验收](./RELEASE_VALIDATION.md) | 自动验证方法、样例边界和待完成人工发布门 |
| [Embedding 测量记录](./EMBEDDING_BENCHMARK_BASELINE.md) | 标明时间与适用范围的历史 CPU/GPU 数据 |

## 维护规则

当前行为和源码映射写入技术专题；技术入口集中维护架构概览与索引。产品需求、未完成计划、验收方法各自维护，不重复保存阶段日志。后续设计必须明确实现边界，文档整理不代表验收完成或恢复开发。
