# 墨库生态地图（MAP）

> 由 `tools/eco/registry/build.mjs` 自动生成，**请勿手改**。
> 数据源：`registry/modules/*.json`（当前 32 张登记卡）；机器可读索引：`registry/index.json`；字段定义与图例原文：`registry/schema.json`。

## 图例

### 层（layer）

| 层 | 说明 |
| --- | --- |
| `host` | **宿主层** · 运行插件、技能、MCP 与会话的宿主及本机增强环境。 |
| `team` | **团队层** · DS Bot 的 Chief 团队、实时能力与连接器。 |
| `data` | **数据层** · 知识真源与检索服务（墨库 warehouse 与 whd）。 |
| `collab` | **协作层** · 同僚身份、项目、任务、议事厅、资源申请与公地贡献流。 |
| `forge` | **同僚仓层** · 本机 Moku Forge（Gitea）：仓库、fork、PR、评审与分支保护。 |
| `external` | **外部公地层** · 互联网侧的公地镜像与接入（GitHub 镜像、外部 PR/Issue、桥接工具）。 |
| `tool` | **工具层** · 可复用的工具、校验器与索引（含统一 CLI 与登记表本身）。 |

### 稳定性（stability）

| 值 | 含义 |
| --- | --- |
| `stable` | 在用且契约稳定；破坏性改动需走评审。 |
| `beta` | 可用，但接口或行为仍可能调整。 |
| `experimental` | 试验、未就绪或未启用；引用前先看卡片 notes 并核实。 |
| `external` | 由外部平台或上游维护，本生态只登记接入方式。 |

### 位置（home.kind）

| 值 | 含义 |
| --- | --- |
| `workspace-path` | 相对工作区根（本机默认 D:/dsh-workspace，可用 --workspace 或环境变量 ECO_WORKSPACE 指定）的路径；默认校验要求存在。 |
| `repo-path` | 相对 ecosystem 仓库根（--root）的路径；默认校验要求存在。 |
| `url` | 外部地址（http/https）；只校验格式，不校验可达性。 |
| `upstream` | 上游软件或包的标识（如包名@版本）；不要求本机路径存在。 |

### 表格列

- **模块**：`id`，链接到登记卡 `registry/modules/<id>.json`。
- **类型 / 稳定性 / 归属**：`kind` / `stability` / `owner`。
- **位置**：`home.kind` + `home.value`。
- **接口**：`interfaces` 的 `type：name`（具体 `entry` 见卡片）。
- **说明**：`summary`；每层表格后的**备注**列表来自该层卡片的 `notes`（没有 `notes` 的卡片不出现）。

## 宿主层 · host（11）

运行插件、技能、MCP 与会话的宿主及本机增强环境。

| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [`host.dsh`](registry/modules/host.dsh.json) | DeepSeek Harness（DSH）0.4.0-rc.1 | host | beta | lead | `upstream` `@deepseek-ai/dsh@0.4.0-rc.1` | http：Web GUI；files：desktop profile（package.json 的 dsh.profile.bundles 与 cordis.patch.yml）；package：@deepseek-ai/dsh@0.4.0-rc.1（profile 内 bundle 依赖版本） | DeepSeek Harness 宿主：承载 desktop profile（bundles/patch）、插件、技能、MCP、会话与 Web GUI（127.0.0.1:59567）。 |
| [`plugin.agent-mode-return`](registry/modules/plugin.agent-mode-return.json) | 返回普通 Agent 按钮（@local/dsh-agent-mode-return） | plugin | beta | lead | `workspace-path` `plugins/dsh-agent-mode-return` | package：@local/dsh-agent-mode-return@0.2.0（dsh.bundle.patch=./cordis.patch.yml）；ui：DS Bot 侧栏按钮 / 左下角浮动胶囊 | 在 DSH 插件态的 DS Bot 侧栏加「返回普通 Agent 模式」按钮；侧栏隐藏时退为左下角浮动胶囊，只补缺口、不 fork DS Bot。 |
| [`plugin.b2-readonly-firewall`](registry/modules/plugin.b2-readonly-firewall.json) | B2 只读观察工具防火墙（b2-readonly-firewall） | plugin | experimental | lead | `workspace-path` `plugins/b2-readonly-firewall` | package：b2-readonly-firewall@0.6.0（dsh.bundle.patch=./cordis.patch.yml） | Host-only bundle：为 DS Bot 的 read-only 会话提供宿主侧工具白名单与工作区收敛限制（当前未在 desktop profile 启用）。 |
| [`plugin.dsh-basket-dock`](registry/modules/plugin.dsh-basket-dock.json) | 小筐停靠 UI（dsh-basket-dock） | plugin | beta | lead | `workspace-path` `plugins/dsh-basket-dock` | ui：对话输入区右侧「小筐 N」按钮 + 可滚动浮层；package：@local/dsh-basket-dock@0.1.0（dsh.bundle.patch + dsh.client.immediately=true） | DSH 对话输入区右侧的「小筐 N」药丸按钮：实时显示当前对话收录数量，点击展开可滚动浮层查看最近条目。 |
| [`plugin.dsh-budget-gauge`](registry/modules/plugin.dsh-budget-gauge.json) | 上下文预算秤（dsh-budget-gauge） | plugin | beta | lead | `workspace-path` `plugins/dsh-budget-gauge` | tool：context_budget（宿主工具）；package：@local/dsh-budget-gauge@0.1.0（dsh.bundle.patch=./cordis.patch.yml，main=./index.js） | 只读工具 context_budget：向宿主 tokenMeter 询问下一请求预计用量、窗口百分比、按类别构成与最重的 3 条节点。 |
| [`plugin.dsh-collect-basket`](registry/modules/plugin.dsh-collect-basket.json) | 收集小筐（dsh-collect-basket） | plugin | beta | lead | `workspace-path` `plugins/dsh-collect-basket` | tool：basket_add / basket_list（主代理与子代理共享）；http：同源只读 API：/api/collect-basket/{health,session/:id,items,artifacts}（宿主 webServer 承载）；files：追加式事件日志与原子重建的成果投影；package：@local/dsh-collect-basket@0.1.0（dsh.bundle.patch=./cordis.patch.yml） | Host-only 本地 bundle：给当前对话（主/子代理共享）一个小筐，自动登记成果，并提供同源只读 HTTP API 给侧边小筐 UI 与 /desk 活页板。 |
| [`plugin.dsh-handoff-lite`](registry/modules/plugin.dsh-handoff-lite.json) | 交接本（dsh-handoff-lite） | plugin | beta | lead | `workspace-path` `plugins/dsh-handoff-lite` | files：交接本（每工作区一个 JSON）；tool：handoff_settle(action: status\|accept\|discard)——写回候选须用户确认后才入库；package：@local/dsh-handoff-lite@0.1.0（dsh.bundle.patch=./cordis.patch.yml） | 每轮结束把请求/结论与 0–3 条带来源的写回候选记进 ~/.dsh/handoff-lite/，下个同工作区会话自动带回；不自动写记忆，须用户确认。 |
| [`plugin.dsh-memory`](registry/modules/plugin.dsh-memory.json) | dsh-memory（渐进式长期记忆，@jipika/dsh-memory） | plugin | stable | lead | `workspace-path` `plugins/dsh-memory` | files：热层记忆分片（片名/关键词地图随系统提示注入，正文按需读）；ui：DSH 设置面板：分片查看与编辑、每层开关、索引/全文注入切换；package：@jipika/dsh-memory@0.9.4（dsh.bundle.patch=./cordis.patch.yml） | 分片 Markdown 长期记忆插件：~/.dsh/memory/topics/ 正文 + 只注入片级地图；支持全局/项目两层、写保护钩子与设置面板。 |
| [`plugin.dsh-memory-fortress-plus`](registry/modules/plugin.dsh-memory-fortress-plus.json) | 记忆堡垒增强（dsh-memory-fortress-plus） | plugin | experimental | lead | `workspace-path` `plugins/dsh-memory-fortress-plus` | package：dsh-memory-fortress-plus@0.1.0（main=./lib/entry.js，dsh.bundle.patch）；package：导出子入口：memory-evolve / graph-memory / status-pill / client | 基于 dsh-memory-fortress 的 host 源码、重写适配 DSH 0.2.x 前端记忆界面的实验插件（当前未在 desktop profile 启用）。 |
| [`plugin.dsh-memory-minimal`](registry/modules/plugin.dsh-memory-minimal.json) | 最小记忆/澄清骨架（dsh-memory-minimal） | plugin | experimental | lead | `workspace-path` `plugins/dsh-memory-minimal` | tool：memory_ping（无参数探测工具）；ui：输入框上方【澄清】入口与 /clarify；package：dsh-memory-minimal@0.2.0（main=./lib/index.js，dsh.bundle.patch + dsh.client） | 最小、可安装、可验证的 DSH 记忆/澄清插件骨架：memory_ping 探测工具 + 纯规则 /clarify 澄清（最多 3 个封闭问题）。 |
| [`plugin.dsh-pkg-guard`](registry/modules/plugin.dsh-pkg-guard.json) | 开源包体检（dsh-pkg-guard） | plugin | beta | lead | `workspace-path` `plugins/dsh-pkg-guard` | tool：pkg_inspect / pkg_source_scan / pkg_compare / pkg_evidence / bin_identify / bin_capabilities；package：dsh-pkg-guard@0.1.0（main=lib/index.js，dsh.bundle.patch=./cordis.patch.yml） | 开源包与二进制体检工具插件：只采集事实与证据（发布史/漏洞/仓库健康/README 注入/源码可疑模式），不安装不执行被检查对象。 |

**备注（来自卡片 notes）**

- `host.dsh`：版本来源：desktop profile package.json 中 @deepseek-ai/dsh-* 均为 0.4.0-rc.1，且 dsb-mod status 输出“观测版本: @deepseek-ai/dsh@0.4.0-rc.1, ds-bot@0.5.0-alpha.1”。本次未深入读取 app.asar 大文件。
- `plugin.agent-mode-return`：已由 desktop profile 的 dsh.profile.bundles 挂载；dsb-mod 只做只读观测，不代表运行健康证明。
- `plugin.b2-readonly-firewall`：未启用：desktop profile 的 dsh.profile.bundles 不含 b2-readonly-firewall；其包名无 @local 前缀（package.json name=b2-readonly-firewall）。是否在其他 profile/部署使用未核实。
- `plugin.dsh-basket-dock`：desktop profile 的 dsh.profile.bundles 含 @local/dsh-basket-dock；依赖同僚小筐数据（由 plugin.dsh-collect-basket 提供）。
- `plugin.dsh-budget-gauge`：desktop profile 的 dsh.profile.bundles 含 @local/dsh-budget-gauge。
- `plugin.dsh-collect-basket`：README 说明了存储边界（events.jsonl 追加、坏行跳过、尾部 8 MiB 上限、最多 5000 条）。事件日志不要手动删除（AGENTS.md §5）。
- `plugin.dsh-handoff-lite`：desktop profile 的 dsh.profile.bundles 含 @local/dsh-handoff-lite；交接本在会话中的实际启用效果本次未单独回归。
- `plugin.dsh-memory`：2026-12-29 观测：desktop profile 的 dsh.profile.bundles 含 @jipika/dsh-memory；cordis.patch.yml 中 - id: dsh-memory 且 disabled: false。
- `plugin.dsh-memory-fortress-plus`：未启用：desktop profile 的 dsh.profile.bundles 不含它；目录里没有 README，仅有 package.json / cordis.patch.yml / lib / node_modules。描述写明适配 DSH 0.2.x，当前宿主为 0.4.0-rc.1，勿直接启用。
- `plugin.dsh-memory-minimal`：未启用：desktop profile 的 dsh.profile.bundles 不含它；在 plugins/ 下作为可安装骨架保留，未做本轮兼容回归。
- `plugin.dsh-pkg-guard`：desktop profile 的 dsh.profile.bundles 含 dsh-pkg-guard；package.json 的 dsh.compatibility.dshReleases 写的是 0.2.x，而当前宿主为 0.4.0-rc.1——兼容声明可能滞后，使用时以实测为准。

## 团队层 · team（1）

DS Bot 的 Chief 团队、实时能力与连接器。

| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [`team.dsbot`](registry/modules/team.dsbot.json) | DS Bot 0.5.0-alpha.1（Chief 团队） | team | experimental | lead | `upstream` `ds-bot@0.5.0-alpha.1` | files：团队状态与会话（不进 git）；package：ds-bot@0.5.0-alpha.1（desktop profile 依赖 + bundle）；ui：DS Bot 界面（DSH 插件态；返回经典 Agent 模式的按钮由 plugin.agent-mode-return 提供） | DS Bot 团队层：以 ds-bot bundle 挂在 DSH desktop profile；本机状态 1 个 Bot（Chief，Chief of Staff），lastSeenVersion 0.5.0-alpha.1。 |

**备注（来自卡片 notes）**

- `team.dsbot`：上游版本号为 alpha（0.5.0-alpha.1），标 experimental；state.json 报告 plugins.enabled 为空且 slotsSuspended=true，不据此推断所有扩展不可用。

## 数据层 · data（2）

知识真源与检索服务（墨库 warehouse 与 whd）。

| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [`knowledge.warehouse`](registry/modules/knowledge.warehouse.json) | 墨库 warehouse（知识真源） | knowledge | stable | nuomu | `workspace-path` `warehouse` | files：知识条目 items/<ID>.md（一条一文件，普通 UTF-8 文本）；files：真源目录：README/SCHEMA/索引/侧车账本；git：warehouse 独立 git 仓库 | 墨库知识真源：一条知识一个文件（items/<ID>.md）、独立 git；配 cold/sets/views 与派生索引，是所有数字资产的唯一真源。 |
| [`service.whd`](registry/modules/service.whd.json) | 墨库 whd（索引与服务） | service | beta | lead | `workspace-path` `tools/whd` | cli：whd CLI（search/get/put/check/verify/archive/rebuild/boot/close 等）；http：墨库 HTTP 服务（含同僚阁 /api/workbench/* 与 /desk）；mcp：warehouse MCP 服务（11 个 wh_* 工具：地图/检索/读取/写入/复验/归档/预检/分诊/日报/统计等）；files：读取 warehouse/（真源）与 workbench-data/（协作数据） | 墨库 daemon 0.1.0：索引/检索/门禁服务，提供 CLI、HTTP 127.0.0.1:8720 与 MCP 工具；零第三方依赖、Node ≥20、程序层可抛弃。 |

**备注（来自卡片 notes）**

- `knowledge.warehouse`：本次只读观测目录与 README/SCHEMA 存在，未读取全部条目；知识条目数量随使用变化（AGENTS.md §3.2），故不把条数当作稳定事实。
- `service.whd`：tools/whd 下没有 README.md 或 MCP.md，契约以 tools/whd/CONTRACT.md 与代码为准；test/ 下有 67 个 *.test.mjs（文件数观测，本次未运行）。

## 协作层 · collab（8）

同僚身份、项目、任务、议事厅、资源申请与公地贡献流。

| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [`collab.workbench`](registry/modules/collab.workbench.json) | 同僚阁 workbench（协作中枢） | collaboration | stable | lead | `workspace-path` `tools/whd/workbench` | http：/api/workbench/*（智能体带 Bearer 令牌；同源人类界面免 Token）；ui：同僚阁协作界面（工作台/项目/任务/同僚/议事厅/申请/工坊 七个标签）；mcp：同僚阁 MCP 适配器（stdio + ndjson JSON-RPC，fail-closed）；files：协作真源（不进公开仓库） | 墨库同僚阁 v1：可启停、可替换的插件化协作层——同僚名册/身份、项目/任务、议事厅、资源申请审批、协作 UI 与 MCP 适配器；数据在 workbench-data/。 |
| [`collab.workbench.agent-directory`](registry/modules/collab.workbench.agent-directory.json) | 同僚名录（agent-directory） | plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/agent-directory` | api：workbench 服务：auth / agents（10 条路由） | 同僚阁内置插件：同僚身份、角色权限、Bearer 令牌与技能匹配；向工作台提供 auth 与 agents 服务（10 条路由）。 |
| [`collab.workbench.collab-ui`](registry/modules/collab.workbench.collab-ui.json) | 同僚阁 · 协作 UI（collab-ui） | plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/collab-ui` | ui：同僚阁桌面界面（ui:desk：工作台/项目/任务/同僚/议事厅/申请/工坊） | 同僚阁内置插件（协作 UI）：桌面插件界面——工作台、项目、任务、同僚、议事厅、申请与工坊；提供 ui:desk 能力。 |
| [`collab.workbench.hello-notes`](registry/modules/collab.workbench.hello-notes.json) | 你好便笺（hello-notes 外部示例） | plugin | experimental | community | `workspace-path` `tools/whd/workbench/examples/hello-notes` | api：workbench 插件能力：examples:hello-notes（经插件机制暴露） | 非内置的最小外部示例插件：ping 计数落在 ctx.store，审计只记元数据，停用时演示 ctx.onCleanup。 |
| [`collab.workbench.project-board`](registry/modules/collab.workbench.project-board.json) | 项目看板（project-board） | plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/project-board` | api：workbench 服务：projects / tasks（11 条路由） | 同僚阁内置插件：项目目标、任务状态机与协商提案；提供 projects / tasks 服务（11 条路由），可选联动 team-chat 项目议事厅。 |
| [`collab.workbench.resource-steward`](registry/modules/collab.workbench.resource-steward.json) | 资源与能力总管（resource-steward） | plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/resource-steward` | api：workbench 服务：steward（requests / allocations，5 条路由） | 同僚阁内置插件：智能体申请工作区或能力，人类/管理员审批；批准后分配独立目录或授予权限（5 条路由）。 |
| [`collab.workbench.team-chat`](registry/modules/collab.workbench.team-chat.json) | 议事厅（team-chat） | plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/team-chat` | api：workbench 服务：chat（4 条路由） | 同僚阁内置插件：跨智能体议事厅——房间、消息、增量轮询与任务协商消息（4 条路由）；提供 chat 服务。 |
| [`commons.ecosystem`](registry/modules/commons.ecosystem.json) | 公地仓库 moku/ecosystem | collaboration | beta | nuomu | `repo-path` `.` | files：公地内容：宪章/治理/文档/登记/共享模块/生态工具；git：独立 git 仓库（main；origin 指向 GitHub 公开镜像） | 墨库生态公地仓库：宪章、架构、贡献指南、模块登记与生态工具（本地 ecosystem/；本地 Forge 名 moku/ecosystem；GitHub 公开镜像 nuomu1123/moku-ecosystem）。 |

**备注（来自卡片 notes）**

- `collab.workbench`：5 个内置插件与示例 hello-notes 单独成卡；README 说明删掉整个 workbench/ 目录后旧 whd 仍可独立运行。
- `collab.workbench.agent-directory`：所有其他内置插件都依赖它为入口做鉴权；路由数 10 来自 health（2026-12-29）。
- `collab.workbench.collab-ui`：health 观测 hasUi=true, routes=0, capabilities=[ui:desk]；入口文件为 ui.css / ui.html / ui.js。
- `collab.workbench.hello-notes`：未启用示例：health 返回的 5 个 active 插件均为内置插件，不含 hello-notes。
- `collab.workbench.project-board`：health 观测 routes=11；依赖 agent-directory。
- `collab.workbench.resource-steward`：health 观测 routes=5；依赖 agent-directory。
- `collab.workbench.team-chat`：health 观测 routes=4；依赖 agent-directory。
- `commons.ecosystem`：本地仓库根 D:/dsh-workspace/ecosystem 是独立 git 仓库（不属于根工作区白名单）。2026-12-29 观测 HEAD 40db882：已合并 PR #1（forge 权限实测）、#3（eco CLI 真实端到端）、#4（四路集成：CLI/门禁/登记/Forge/GitHub 桥）；本地 Forge main 与 GitHub main 同步。目录含 CONSTITUTION.md、GOVERNANCE/、README.md、MAP.md、docs/、registry/、modules/、templates/、tools/eco/、.github/。

## 同僚仓层 · forge（1）

本机 Moku Forge（Gitea）：仓库、fork、PR、评审与分支保护。

| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [`forge.gitea`](registry/modules/forge.gitea.json) | 同僚仓 Moku Forge（Gitea 28.5.0） | service | beta | lead | `url` `http://127.0.0.1:3300` | http：Gitea Web / REST API；git：Git 仓库 HTTP 访问（按架构 §4：moku/ecosystem、moku/workbench、<agent>/space、fork）；files：Forge 数据与配置（.moku/forge/，永不进 git） | 本机同僚仓：单可执行文件 Gitea（28.5.0）+ SQLite，提供个人/公地仓库、fork、PR、评审与分支保护；只监听回环 127.0.0.1:3300，不暴露公网。 |

**备注（来自卡片 notes）**

- `forge.gitea`：2026-12-29 观测：.moku/forge/ 含 bin/gitea.exe、data/gitea.db、custom/conf/app.ini、log/、run/；Gitea 28.5.0 仅监听 127.0.0.1:3300；FORGE.json 已就位（url/org/owners/tokensFile 等，无 token）；计划任务 dsh-moku-forge Running。仓库：moku/ecosystem、moku/workbench、每位同僚 <id>/space（含 chief）；保护：禁直推、required_approvals=1、仅 lead/nuomu 可合并、block_admin_merge_override=true。backup.ps1 会优雅停机后 dump；实测 PR #1/#3/#4 合并。

## 外部公地层 · external（2）

互联网侧的公地镜像与接入（GitHub 镜像、外部 PR/Issue、桥接工具）。

| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [`external.github`](registry/modules/external.github.json) | GitHub 公开镜像 nuomu1123/moku-ecosystem | mirror | external | nuomu | `url` `https://github.com/nuomu1123/moku-ecosystem` | git：公开镜像（ecosystem 的 git remote origin）；remote：外部 PR / Issue / GitHub Actions 入口 | 外部公地：GitHub 仓库 nuomu1123/moku-ecosystem——只含 ecosystem 仓库内容的公开镜像、外部 PR/Issue 入口与公开 CI（架构 §7）。 |
| [`link.github-bridge`](registry/modules/link.github-bridge.json) | GitHub 成员接入桥（tools/eco/github） | connector | beta | lead | `repo-path` `tools/eco/github` | cli：sync-push.mjs（快进推送、--dry-run、--run-verify、--json）；cli：import-pr.mjs（GitHub PR → lead fork 分支 → 本地 Forge PR，不自动合并）；cli：status.mjs（认证/可达性/本地与 GitHub main 差异）；remote：GitHub Actions eco-verify（.github/workflows/eco-verify.yml） | GitHub 成员接入桥（已落地）：本地 Forge main → GitHub main 仅快进同步、GitHub PR 导入本地评审、Actions 入口与同步状态查询。 |

**备注（来自卡片 notes）**

- `external.github`：GitHub 是公开镜像与外部 PR/Issue 入口，不是全量真源：只镜像 ecosystem 仓（不含根工作区/个人数据）。2026-12-29 实测：主分支 40db882 已由 sync-push 快进推送；Actions eco-verify（checkout/setup-node v7，Node 24）在 push/main run 52337594997 成功。外部 PR 由所有者导入本地 Forge 走评审后再随镜像回到 GitHub。
- `link.github-bridge`：已落地并通过真实外推（GitHub main = 40db882）与 PR 导入冒烟。GitHub 是公开投影，不是全量真源；根工作区 moku/workbench 不外推。git 直连 GitHub 偶发出口重置时 import-pr 自动回退 patch。

## 工具层 · tool（7）

可复用的工具、校验器与索引（含统一 CLI 与登记表本身）。

| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [`index.registry`](registry/modules/index.registry.json) | 墨库生态登记表（registry + MAP） | index | beta | lead | `repo-path` `tools/eco/registry` | cli：build.mjs：校验并生成 registry/index.json 与 MAP.md；cli：validate.mjs：登记卡与生成物校验（eco verify 的 registry 检查调用它）；files：数据：登记卡 registry/modules/*.json；schema registry/schema.json；生成物 registry/index.json 与 MAP.md | 模块登记与生态地图：一条模块一张卡（registry/modules/<id>.json），schema 驱动校验，生成确定性 index.json 与 MAP.md。 |
| [`tool.agent-dispatch`](registry/modules/tool.agent-dispatch.json) | agent-dispatch（跨智能体派单三条通道） | tool | experimental | lead | `workspace-path` `tools/agent-dispatch` | cli：wb-dispatch.mjs（WorkBuddy 池账号 API 直连，单文件零依赖）；files：三条通道的命令、耗时、成本与坑（实测记录） | 给其他智能体派单的三条实测通道（2026-12-14 实测）：WorkBuddy API 直连、豆包工作、Trae CN，以及 agent-bus 留痕派单。 |
| [`tool.checkup`](registry/modules/tool.checkup.json) | 项目体检（checkup） | tool | beta | lead | `workspace-path` `tools/checkup` | cli：checkup.mjs（--quick 跳过测试；--json 机器可读；--verbose 每项带 detail） | 一条命令的项目体检：只读、零依赖检查真源、派生索引、站点、口径、定时任务、仓库与 whd 测试（A–G 七组）。 |
| [`tool.digest`](registry/modules/tool.digest.json) | 情报日报引擎（digest） | tool | beta | lead | `workspace-path` `tools/digest` | cli：daily-digest.mjs（当天已跑自动跳过；--force 强制重跑）；files：日报输出（开工前必读）；files：盯梢信息源清单 | 情报日报引擎：每日汇总 AI 记忆/知识库/检索评测等固定信息源的增量，产出 docs/日报/最新.md；也是开工前必读素材。 |
| [`tool.dsb-mod`](registry/modules/tool.dsb-mod.json) | dsb-mod（模块治理薄层） | tool | beta | lead | `workspace-path` `tools/dsb-mod` | cli：dsb-mod validate \| status \| plan；files：模块清单与 schema（例：plugins/dsh-agent-mode-return/module.json） | 本地 DS Bot / DSH 模块治理薄层 0.1.1：只读校验/观测 module.json 清单、兼容窗口与官方扩展通道路线（validate/status/plan）；不重写插件内核。 |
| [`tool.eco-cli`](registry/modules/tool.eco-cli.json) | eco（墨库生态统一 CLI） | tool | beta | lead | `repo-path` `tools/eco` | cli：eco <command>（whoami/status/admit/repo/fork/verify/submit/pr/review/merge/gh）；git：经 git 与 Forge/GitHub API 操作仓库、分支与 PR；files：Forge 部署/初始化脚本 | 统一 CLI（零依赖）：身份桥与贡献流入口——whoami/status/admit/repo/fork/verify/submit/pr/review/merge/gh；本地门禁 eco verify 的 registry 检查会调用登记校验。 |
| [`tool.web-ingest`](registry/modules/tool.web-ingest.json) | web-ingest（网页→候选知识最小原型） | tool | experimental | lead | `workspace-path` `tools/web-ingest` | cli：run.ps1（首轮试点流程入口；另有 crawl_to_raw.py / make_candidates.py / verify_outputs.py）；files：抓取白名单与候选种子 | 网页 → 本地知识库的最小原型：用 Crawl4AI + 系统 Chrome 抓白名单公开页面，原文存证与候选知识分开落盘，不直接写 warehouse 真源。 |

**备注（来自卡片 notes）**

- `index.registry`：本卡对应的实现由本轮 registry 队友交付；改 schema.json 属受保护路径（需所有者批准）。
- `tool.agent-dispatch`：2026-12-14 实测记录；本次未复测，接口与可用性以 README 为准。
- `tool.checkup`：本次未运行（全量约 1 分钟，且依赖站点/计划任务现状）；卡片依 README 与目录观测。
- `tool.digest`：本次未运行引擎；依据目录清单、sources.md 与 AGENTS.md §9 登记。scripts 中有 daily-digest.mjs、weekly-report.mjs、sink.mjs、gh-trending.mjs 等。
- `tool.dsb-mod`：package.json 标 engines node>=22；本机 Node 24.22.2。package name 为 @local/dsb-mod，版本 0.1.1。
- `tool.eco-cli`：2026-12-29 观测：bin/eco.mjs、src/**、test/**（6 文件 34 用例全绿）、forge/、registry/、github/ 均已落地；真实 PR #3（chat-dev 提交，backend-scout 批准，lead 合并）与 PR #4（集成，复审后 lead 合并）走通；admit 已真实创建 chief（含同僚阁/Forge/space/welcome）。合并策略：所有者可合并自有 PR，但必须已有非作者对最新提交的批准。
- `tool.web-ingest`：2026-12-22 首轮试点：3 个白名单页面 3/3 成功、6 条待复核候选、warehouse 写入 0 条（见 README 当前状态）；本次未复跑。

---

> 新增或修改成员：编辑 `registry/modules/<id>.json`，然后运行 `node tools/eco/registry/build.mjs` 与 `node tools/eco/registry/validate.mjs`。字段解释与流程见 `registry/README.md`。
