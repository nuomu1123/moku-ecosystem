# registry-01 交付报告：模块登记表 + 自动生成的生态地图

- **交付日期**：2026-12-29
- **交付者**：registry（协作树 `tree-34353f0d3efa7476`「墨库生态打通工程」；收到的 assignment 未附独立 task ID）
- **状态**：完成 —— **32 张登记卡**；`build` / `validate` / 测试 / `eco verify` 的 registry 检查均通过

## 1. 交付物

| 路径（相对 ecosystem 仓库根） | 说明 |
| --- | --- |
| [`registry/schema.json`](../../registry/schema.json) | 登记卡 JSON Schema（draft 2020-12）+ `x-layerOrder` / `x-layers` / `x-stability` / `x-location` 图例单一来源；受保护路径（修改需所有者批准） |
| [`registry/modules/`](../../registry/modules/) | 32 张登记卡，一条模块一个 `<id>.json` |
| [`registry/index.json`](../../registry/index.json) | 生成物：机器可读索引（无时间戳，同输入同字节） |
| [`registry/README.md`](../../registry/README.md) | 字段解释、新增/修改流程、校验规则、命令、CI 语义与限制 |
| [`MAP.md`](../../MAP.md) | 生成物：按层分组的生态地图（图例 + 每层一句说明 + 表格 + 备注） |
| [`tools/eco/registry/build.mjs`](../../tools/eco/registry/build.mjs) | 校验通过后生成 `index.json` 与 `MAP.md` |
| [`tools/eco/registry/validate.mjs`](../../tools/eco/registry/validate.mjs) | 登记卡/生成物校验；支持 `--root <path> [--json] [--workspace <dir>] [--allow-missing]` |
| [`tools/eco/registry/lib/`](../../tools/eco/registry/lib/) | `registry.mjs`（加载/校验/渲染/构建）、`schema-lite.mjs`（schema 解释器）、`secrets.mjs`（秘密扫描）、`args.mjs`、`cli.mjs` |
| [`tools/eco/registry/test/`](../../tools/eco/registry/test/) | 4 个 `*.test.mjs` + `helpers.mjs`（node:test，全部用 `os.tmpdir()` 临时夹具） |
| `docs/evidence/registry-01-report.md` | 本报告 |

零第三方 npm 依赖（仅 `node:fs` / `node:path` / `node:url` / `node:os` / `node:child_process` / `node:test` / `node:assert`）；未改 `ecosystem/tools/eco/src|bin|forge`、`CONSTITUTION.md`、`docs/ARCHITECTURE.md`；未在 ecosystem 仓库 commit/push。

## 2. 卡片清单（32 张）

分层统计：host 11（stable 1 / beta 7 / experimental 3）· team 1（experimental）· data 2（stable 1 / beta 1）· collab 8（stable 6 / beta 1 / experimental 1）· forge 1（beta）· external 2（external 1 / experimental 1）· tool 7（beta 5 / experimental 2）。

| id | 名称 | 层 / kind | 稳定性 | 归属 | home |
| --- | --- | --- | --- | --- | --- |
| `host.dsh` | DeepSeek Harness（DSH）0.4.0-rc.1 | host / host | beta | lead | `upstream` `@deepseek-ai/dsh@0.4.0-rc.1` |
| `plugin.agent-mode-return` | 返回普通 Agent 按钮（@local/dsh-agent-mode-return） | host / plugin | beta | lead | `workspace-path` `plugins/dsh-agent-mode-return` |
| `plugin.b2-readonly-firewall` | B2 只读观察工具防火墙（b2-readonly-firewall） | host / plugin | experimental | lead | `workspace-path` `plugins/b2-readonly-firewall` |
| `plugin.dsh-basket-dock` | 小筐停靠 UI（dsh-basket-dock） | host / plugin | beta | lead | `workspace-path` `plugins/dsh-basket-dock` |
| `plugin.dsh-budget-gauge` | 上下文预算秤（dsh-budget-gauge） | host / plugin | beta | lead | `workspace-path` `plugins/dsh-budget-gauge` |
| `plugin.dsh-collect-basket` | 收集小筐（dsh-collect-basket） | host / plugin | beta | lead | `workspace-path` `plugins/dsh-collect-basket` |
| `plugin.dsh-handoff-lite` | 交接本（dsh-handoff-lite） | host / plugin | beta | lead | `workspace-path` `plugins/dsh-handoff-lite` |
| `plugin.dsh-memory` | dsh-memory（渐进式长期记忆，@jipika/dsh-memory） | host / plugin | stable | lead | `workspace-path` `plugins/dsh-memory` |
| `plugin.dsh-memory-fortress-plus` | 记忆堡垒增强（dsh-memory-fortress-plus） | host / plugin | experimental | lead | `workspace-path` `plugins/dsh-memory-fortress-plus` |
| `plugin.dsh-memory-minimal` | 最小记忆/澄清骨架（dsh-memory-minimal） | host / plugin | experimental | lead | `workspace-path` `plugins/dsh-memory-minimal` |
| `plugin.dsh-pkg-guard` | 开源包体检（dsh-pkg-guard） | host / plugin | beta | lead | `workspace-path` `plugins/dsh-pkg-guard` |
| `team.dsbot` | DS Bot 0.5.0-alpha.1（Chief 团队） | team / team | experimental | lead | `upstream` `ds-bot@0.5.0-alpha.1` |
| `knowledge.warehouse` | 墨库 warehouse（知识真源） | data / knowledge | stable | nuomu | `workspace-path` `warehouse` |
| `service.whd` | 墨库 whd（索引与服务） | data / service | beta | lead | `workspace-path` `tools/whd` |
| `collab.workbench` | 同僚阁 workbench（协作中枢） | collab / collaboration | stable | lead | `workspace-path` `tools/whd/workbench` |
| `collab.workbench.agent-directory` | 同僚名录（agent-directory） | collab / plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/agent-directory` |
| `collab.workbench.collab-ui` | 同僚阁 · 协作 UI（collab-ui） | collab / plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/collab-ui` |
| `collab.workbench.hello-notes` | 你好便笺（hello-notes 外部示例） | collab / plugin | experimental | community | `workspace-path` `tools/whd/workbench/examples/hello-notes` |
| `collab.workbench.project-board` | 项目看板（project-board） | collab / plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/project-board` |
| `collab.workbench.resource-steward` | 资源与能力总管（resource-steward） | collab / plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/resource-steward` |
| `collab.workbench.team-chat` | 议事厅（team-chat） | collab / plugin | stable | lead | `workspace-path` `tools/whd/workbench/plugins/team-chat` |
| `commons.ecosystem` | 公地仓库 moku/ecosystem | collab / collaboration | beta | nuomu | `repo-path` `.` |
| `forge.gitea` | 同僚仓 Moku Forge（Gitea 28.5.0） | forge / service | beta | lead | `url` `http://127.0.0.1:3300` |
| `external.github` | GitHub 公开镜像 nuomu1123/moku-ecosystem | external / mirror | external | nuomu | `url` `https://github.com/nuomu1123/moku-ecosystem` |
| `link.github-bridge` | GitHub 成员接入桥（tools/eco/github） | external / connector | experimental | lead | `repo-path` `tools/eco`（临时；见限制） |
| `index.registry` | 墨库生态登记表（registry + MAP） | tool / index | beta | lead | `repo-path` `tools/eco/registry` |
| `tool.agent-dispatch` | agent-dispatch（跨智能体派单三条通道） | tool / tool | experimental | lead | `workspace-path` `tools/agent-dispatch` |
| `tool.checkup` | 项目体检（checkup） | tool / tool | beta | lead | `workspace-path` `tools/checkup` |
| `tool.digest` | 情报日报引擎（digest） | tool / tool | beta | lead | `workspace-path` `tools/digest` |
| `tool.dsb-mod` | dsb-mod（模块治理薄层） | tool / tool | beta | lead | `workspace-path` `tools/dsb-mod` |
| `tool.eco-cli` | eco（墨库生态统一 CLI） | tool / tool | beta | lead | `repo-path` `tools/eco` |
| `tool.web-ingest` | web-ingest（网页→候选知识最小原型） | tool / tool | experimental | lead | `workspace-path` `tools/web-ingest` |

每张卡的 `sources` 写明文件路径 / 命令 / 观测日期；不确定或未实测的在 `notes` + `verifiedWith` 中如实标注（例如三个未挂载插件的 `verifiedWith` 为 `[]`）。

## 3. 本轮核实的关键事实（均为 2026-12-29 观测）

- **版本**：`node tools/dsb-mod/bin/dsb-mod.mjs status --root D:/dsh-workspace` → `@deepseek-ai/dsh@0.4.0-rc.1`、`ds-bot@0.5.0-alpha.1`、`profile bundles: 37`、`DS Bot: 1 个 Bot, lastSeen=0.5.0-alpha.1`；`node --version` → `v24.22.2`；`dsb-mod` 报 `ws.agent-mode-return@0.2.0` 的已观测版本在 `compat.verified` 中（其 `module.json` 的 verified 含 0.4.0-rc.1 + 0.5.0-alpha.1）。
- **DS Bot 状态**：`C:/Users/nuomu/.dsh/bot/state.json` → 1 个主 Bot（Chief，Chief of Staff），`lastSeenVersion: 0.5.0-alpha.1`，`plugins.enabled {}`、`slotsSuspended: true`。
- **本地插件挂载**（只读桌面 profile `C:/Users/nuomu/.dsh/profiles/desktop/package.json` 的 `dsh.profile.bundles` 与 `cordis.patch.yml`）：
  - bundles 中：`@jipika/dsh-memory`、`@local/dsh-handoff-lite`、`@local/dsh-budget-gauge`、`@local/dsh-collect-basket`、`@local/dsh-basket-dock`、`@local/dsh-agent-mode-return`、`dsh-pkg-guard`（`dsh-pkg-guard` 的 package.json 兼容声明写的是 0.2.x，可能滞后于当前 0.4.0-rc.1，已在卡片 notes 注明）。
  - `cordis.patch.yml` 中只有 `dsh-memory` 显式出现且 `disabled: false`。
  - **不在** bundles 中：`dsh-memory-fortress-plus`、`dsh-memory-minimal`、`b2-readonly-firewall` → 卡片标 `experimental` + 未启用说明。
  - 当前会话工具面可见 `basket_add` / `basket_list`（collect-basket）、`context_budget`（budget-gauge）、`pkg_inspect` 等（pkg-guard）。
- **同僚阁**：`GET http://127.0.0.1:8720/api/workbench/health` → `ok:true, apiVersion:1, plugins 5 total / 5 active / 0 error`；`agent-directory`（auth, agents，10 路由）、`project-board`（projects, tasks，11）、`team-chat`（chat，4）、`resource-steward`（requests, allocations，5）、`collab-ui`（ui:desk，hasUi=true，0 路由），均 version 1.0.0。示例 `hello-notes` 位于 `examples/`，不在 health 的 active 列表中 → 未启用示例。
- **whd / warehouse**：`eco status --json` → `ok:true, healthy:true`；workbench ok（5/5 插件 active）、warehouse ok（version 0.1.0，count=2780，active 653 / archived 2127——数量随使用变化，只作观测记录，不写入稳定字段）、forge ok（28.5.0）。`tools/whd/package.json` 为 0.1.0，`engines node>=20`，存在 67 个 `*.test.mjs`（文件数观测，本次未运行）。`tools/whd` 下没有 README.md / MCP.md，契约以 `CONTRACT.md` 为准。
- **Forge**：`127.0.0.1:3300` 可连；`GET /api/v1/version` → `{"version":"28.5.0"}`；`.moku/forge/` 下有 `bin/gitea.exe`、`data/gitea.db`、`custom/conf/app.ini`、`log/`、`run/gitea.pid`；当时 `.moku/forge/FORGE.json` 未出现（卡片 notes 已写）。
- **eco CLI**：`node ecosystem/tools/eco/bin/eco.mjs --help` 与 `status --json` 实测可用；观测到 `bin/eco.mjs`、`src/cli.mjs`、`src/commands/{admit,merge,pr,repo,review,status,submit,verify,whoami}.mjs`、`forge/bootstrap-config.mjs`、`test/`。
- **尚未出现（并行建设中）**：`ecosystem/tools/eco/github/`、`ecosystem/.github/`、`ecosystem/docs/GITHUB.md`、`ecosystem/templates/`（README 目录树里提到）。`external.github` 的远端同步状态**未验证**；`link.github-bridge` 按 `docs/ARCHITECTURE.md §7` 登记为 `experimental`。

## 4. 验证记录

在 `D:\dsh-workspace\ecosystem`（ecosystem 仓库根）执行：

```text
$ node tools/eco/registry/build.mjs
✓ 已生成 registry/index.json 与 MAP.md：32 张登记卡，0 个警告

$ node tools/eco/registry/validate.mjs
✓ 登记表校验通过：32 张登记卡，0 个错误，0 个警告

$ node tools/eco/registry/validate.mjs --json
{ "ok": true, "errors": [], "warnings": [], "count": 32 }

$ node --test tools/eco/registry/test/*.test.mjs
ℹ tests 37
ℹ pass 37
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ duration_ms 1360.3365
```

从工作区根（`D:\dsh-workspace`）执行同样通过：

```text
$ node ecosystem/tools/eco/registry/build.mjs
✓ 已生成 registry/index.json 与 MAP.md：32 张登记卡，0 个警告
$ node --test ecosystem/tools/eco/registry/test/*.test.mjs
ℹ tests 37 / pass 37 / fail 0
```

`eco verify` 调用形式（`--root <ecosystem 仓库根>`，cwd 在 ecosystem 仓库根）：

```text
$ node tools/eco/registry/validate.mjs --root D:\dsh-workspace\ecosystem --json
{ "ok": true, "errors": [], "warnings": [], "count": 32 }
```

**确定性**（连续两次 `build` 后计算 SHA-256，生成物逐字节相同）：

- `registry/index.json`：`36867DA644DF2684CD5A00794BAA889A36B43C8843A8B7223E3CB62849D5ADC5`
- `MAP.md`：`F9A336DB7C33FFBC7276E58A5307BE5D186625F76A4330E6A3462F3FDE9BAF17`

**与 `eco verify` 的集成实测**（`node ecosystem/tools/eco/bin/eco.mjs verify --path D:\dsh-workspace\ecosystem --json`）：

- check `registry` → **ok: true**，`登记校验通过（validate.mjs 退出码 0）`。
- `json-parse` → ok（34 个 JSON 文件均可解析）；`forbidden-paths` / `large-files` → ok；`protected-paths` → 列出 `registry/schema.json`（受保护路径，属预期，需要所有者批准）。
- 该次运行整体 `ok: false` 的两项来自**并行开发中的其他文件**（不在本交付范围）：`secrets` 命中 `tools/eco/test/admit-mock.test.mjs:359`（hardcoded-credential），`tests` 中 `admit-mock.test.mjs` 1 项失败（`--resume 对完整欢迎包幂等不轮换 token`）。本交付的 `registry/` 与 `tools/eco/registry/` 没有被秘密扫描命中，registry 测试为 37/37 通过。

测试覆盖（`tools/eco/registry/test/`，全部使用 `os.tmpdir()` 临时夹具、不碰生产数据）：

- `build.test.mjs`：生成、重复执行字节一致、输入写法无关、无时间字段、失败不写产物/不破坏已有产物、`--allow-missing`、CLI `--root` / `--json` / 退出码、未知参数。
- `validate.test.mjs`：正例；缺字段；坏枚举（kind/layer/stability）；重复 id；文件名≠id；悬空 related 与自引用；秘密（GitHub 令牌形态、`s[k]-` 形态、PEM）与占位符放行；缺失路径（workspace-path / repo-path 各自相对正确的根）；路径穿越/绝对路径/盘符/反斜杠/`.` 段/空段；url 仅 http/https；upstream 不查路径；`--allow-missing`；工作区根推断（含 `.moku/work/<agent>/ecosystem` 嵌套）与模拟 CI 无工作区根场景；未知字段（`generatedAt`）；坏 JSON；非 `.json` 文件仅警告；生成物缺失/被篡改的 stale 检测与重建恢复；CLI `--json` 形状与退出码；`--root=` 形式。
- `map.test.mjs`：图例/层标题/层说明取自 schema；按层分组与排序；增卡/删卡联动（证明不写死模块清单）；竖线与换行转义；notes 进入每层表格后的备注列表；改 schema 立即改地图。
- `schema.test.mjs`：schema 为 draft 2020-12 且必填覆盖架构 §8 字段；`x-*` 图例与枚举一致；schema-lite 对不支持的约束关键词（`oneOf`、`format`）抛错；type/required/enum/const/pattern/长度/数组/额外字段行为；真实登记表通过（推断不到工作区根时自动 skip，供 CI 使用）。

## 5. 设计要点（评审看这里）

1. **Schema 即真源，校验器解释执行**：`lib/schema-lite.mjs` 直接执行 `registry/schema.json`（draft 2020-12 子集：`type/required/properties/additionalProperties/enum/const/pattern/minLength/maxLength/minItems/maxItems/uniqueItems/items`），遇到不认识的**校验关键词直接抛 `SchemaLiteError`**，避免「schema 写了却没人执行」。`additionalProperties: false` 同时阻止未定义字段（包括时间戳）。
2. **MAP 图例也来自 schema**：`x-layerOrder`、`x-layers`（标题 + 每层一句说明）、`x-stability`、`x-location` 由 build 读取 → MAP 的图例、分组标题、层说明全部出自 `schema.json`，模块清单与表格内容全部出自卡片；测试里改 schema / 增删卡即可验证。
3. **一张卡四种 home**：`workspace-path`（相对工作区根）、`repo-path`（相对 `--root`）、`url`（仅 http/https，不探测可达）、`upstream`（不查本机）。`workspace-path`/`repo-path` 的值先过严格格式校验（相对、正斜杠、禁盘符/绝对路径/反斜杠/`.` 段/空段/`..`），再 `path.resolve` 做根目录封闭检查（`path-traversal` 兜底），最后检查存在性。`workspace-path` 的基准 `workspaceRoot` 依次取 `--workspace` → `ECO_WORKSPACE` → 从 `--root` 向上找同时含 `warehouse/` 与 `tools/whd/` 的祖先（因此在 `ecosystem/` 与 `.moku/work/<agent>/ecosystem/` fork 中都可工作）。
4. **并行建设与 CI 的语义区分**：
   - 工作区根**可知**而 `workspace-path` 缺失 → 默认 `path-missing` 错误；`--allow-missing` 可临时降级为警告（就绪后须去掉）。
   - 工作区根**不可知**（如 GitHub Actions 干净 checkout，仓库里本就没有 `warehouse/`、`tools/whd/`）→ 只记 `workspace-root-unknown` 警告并跳过本机路径存在性检查；`repo-path`、schema、秘密、生成物新鲜度仍严格。这样 `eco verify` 的固定调用 `validate.mjs --root <root>` 在本地与 CI 都能通过，而不会为了 CI 把本机路径校验放宽。
5. **确定性**：模块文件按码点排序；层按 `x-layerOrder`、层内按 id 排序；无 `generatedAt`/随机值；输出固定 2 空格缩进 JSON + LF；`MAP.md` 用 `\n` 拼装；两次 build 的 SHA-256 一致（见 §4）。`validate` 的 freshness 比较会把 CRLF 归一为 LF。
6. **秘密扫描不回显**：`lib/secrets.mjs` 覆盖 GitHub 令牌形态、`s[k]-` 形态密钥、PEM 私钥块、AWS Access Key、Slack / npm 令牌、Bearer 长串、URL 内嵌凭据、凭据赋值形态；允许 `$VAR`/`${...}`/`<token>`/`TODO`/环境变量名形态；错误只带规则 id 与字段路径（测试断言回显失败）。扫描对象既包括卡片原文也包括解码后的所有字符串字段（防止转义绕过）。
7. **不握手改生成物**：任何 schema/语义错误都会让 `build` 零写入；`validate` 在卡片本身无错误时比对 `index.json` 与 `MAP.md` 的期望字节，缺失或被手改报 `stale-index` / `stale-map`。

## 6. 限制与后续

- **`link.github-bridge` 的 home 是临时值**：`ecosystem/tools/eco/github/` 截至交付时尚未出现（当时 `tools/eco` 只有 `bin/`、`forge/`、`src/`、`registry/`、`test/`）。卡片 `home` 暂写 `repo-path: tools/eco`，`notes`/`sources` 已写明规划路径 `tools/eco/github`；目录落地后请更新该卡（改为 `tools/eco/github`、按实际文件补 `interfaces` 与 `verifiedWith`）并重新 `build`。
- **未做插件功能回归**：本卡登记的 `verifiedWith` 仅代表观测到版本/挂载/工具面存在（如 profile bundles、`/api/workbench/health`），不代表功能逐项回归；三个未挂载插件标 `experimental` 且 `verifiedWith: []`。`dsh-pkg-guard` 的兼容声明（0.2.x）与当前宿主（0.4.0-rc.1）不一致已在卡片注明。
- **`external.github` 与 `.github/`**：本地 `git remote origin` 指向公开镜像地址，但镜像是否同步、Actions 工作流是否存在均未验证/尚未出现；卡片与 `notes` 已写明，不推断远端状态。
- **eco verify 另外两项失败**（`admit-mock.test.mjs` 的秘密命中与 1 项测试失败）属并行开发中的其他文件，不在本次交付路径内，未修改。
- **描述性字段不校验**：`contracts`、`interfaces[].entry`、`sources` 不校验路径存在或 URL 可达；`url` 不探测可达性；不访问网络；不做未登记模块的自动发现/接管（架构 §8：登记是可发现索引，入口仍由宿主负责）。
- **工作区路径只在有工作区根的环境核验**：干净 CI checkout 里 `workspace-path` 项会被 `workspace-root-unknown` 警告跳过（见 §5.4）；仓库内成员（`tool.eco-cli`、`index.registry`、`commons.ecosystem`、`link.github-bridge`）用 `repo-path`，在 CI 中仍严格校验。
- **秘密扫描是启发式门禁**：覆盖常见令牌形态（见 README），不保证拦下一切凭据；不要把真实凭据写进卡片，只写变量名/占位符。
- **README 提到的 `templates/`**：2026-12-29 观测尚未创建，未为模板单独立卡。
- **建议**：目录落地/成员就绪后更新对应卡片（尤其 `link.github-bridge`、`external.github` 的同步状态、`tool.eco-cli` 的 notes）；将 registry 的 37 项测试与 `validate.mjs` 纳入 GitHub Actions 的 `eco verify --ci` 流程（由 `.github/` 所有者决定）；需要「提示未登记模块」时按架构 §8 只做提示、不自动接管。
