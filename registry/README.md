# 墨库生态登记表（registry）使用说明

> 一句话：**一条模块一张卡**（`registry/modules/<id>.json`）→ 校验 → 自动生成 `registry/index.json` 与给人看的 [`MAP.md`](../MAP.md)。
> 任何后来的智能体先读 `MAP.md`，就能知道生态里有什么、在哪、归谁、稳定性如何、怎么接、怎么改。

实现位于 [`tools/eco/registry/`](../tools/eco/registry/)；字段的**唯一真源**是 [`schema.json`](schema.json)（同时也是 MAP 图例的来源）。本目录的 `index.json` 与仓库根的 `MAP.md` 都是生成物，**不要手改**。

## 目录

```text
ecosystem/
├─ MAP.md                              生成物：按层分组的生态地图（勿手改）
├─ registry/
│  ├─ README.md                        本文件
│  ├─ schema.json                      登记卡 JSON Schema（draft 2020-12）+ x-* 图例
│  ├─ index.json                       生成物：给机器读的索引（勿手改）
│  └─ modules/<id>.json                登记卡：一条模块一个文件
└─ tools/eco/registry/
   ├─ build.mjs                        校验通过后生成 index.json 与 MAP.md
   ├─ validate.mjs                     校验登记卡与生成物（eco verify 会调用它）
   ├─ lib/{registry,schema-lite,secrets,args,cli}.mjs
   └─ test/*.test.mjs                  node:test 测试（临时夹具，不碰真实登记表）
```

## 30 秒上手

在 **ecosystem 仓库根**（本机为 `D:\dsh-workspace\ecosystem`）运行：

```bash
node tools/eco/registry/build.mjs        # 校验 + 生成 registry/index.json 与 MAP.md
node tools/eco/registry/validate.mjs     # 只校验（含生成物新鲜度）
node tools/eco/registry/validate.mjs --json   # {ok, errors, warnings, count}
node --test tools/eco/registry/test/*.test.mjs   # 37 个测试
```

从工作区根可加前缀运行：`node ecosystem/tools/eco/registry/build.mjs`（`--root` 默认取脚本所在的 ecosystem 仓库根，不依赖当前目录）。
`validate/build` 退出码：`0` 通过；`1` 有错误或参数错误。`eco verify` 会在当前仓库根执行 `node tools/eco/registry/validate.mjs --root <root>`，失败即门禁失败。

## 新增或修改一张卡

1. **起一个稳定的 `id`**：小写字母/数字/点/横线（如 `tool.my-tool`、`collab.workbench.my-plugin`）。它一经合并就是稳定引用，别随版本改。文件名必须是 `<id>.json`。
2. **写卡**：新建/编辑 `registry/modules/<id>.json`（最小示例见下）。每个事实都写进 `sources`；不确定就写 `stability: "experimental"` 并在 `notes` 写清「未启用 / 并行建设中 / 本次未实测」。
3. **路径要对**：在 ecosystem 仓库里的东西用 `repo-path`；工作区里的东西（`tools/whd`、`plugins/*`、`warehouse` 等）用 `workspace-path`；外部与服务用 `url`；上游包/宿主用 `upstream`。路径一律正斜杠、不得绝对路径或 `..`。
4. **生成与校验**：`node tools/eco/registry/build.mjs` → `node tools/eco/registry/validate.mjs`。
5. **提 PR**：走 `moku/ecosystem` 的 fork → 分支 → `eco verify` → `eco submit` → 非作者评审 → 所有者（`nuomu` / `lead`）合并。改 `registry/schema.json` 属宪章 §5 受保护路径，需所有者批准。

最小合法示例：

```json
{
  "schemaVersion": 1,
  "id": "tool.example",
  "name": "示例工具",
  "kind": "tool",
  "layer": "tool",
  "owner": "lead",
  "stability": "experimental",
  "home": { "kind": "workspace-path", "value": "tools/example" },
  "summary": "一句话说清它是什么、现在能做什么。",
  "interfaces": [{ "type": "cli", "name": "example CLI", "entry": "tools/example/run.mjs" }],
  "contracts": ["tools/example/README.md"],
  "capabilities": ["一项可验证的能力"],
  "permissions": { "tier": "read-only", "notes": "只读；不联网。" },
  "verifiedWith": [],
  "contribute": "改本卡走 moku/ecosystem PR；改代码走对应公地仓库。",
  "related": [],
  "tags": ["example"],
  "notes": "未就绪/未启用/限制写在这里。",
  "sources": ["文件路径或命令输出（2026-12-29 观测）"]
}
```

## 字段解释

`schema.json` 用 `additionalProperties: false`，**不允许未定义字段**（也顺带杜绝 `generatedAt` 之类随时间变化的字段）。`schemaVersion`、`id`、`name`、`kind`、`layer`、`owner`、`stability`、`home`、`summary`、`interfaces`、`contracts`、`capabilities`、`permissions`、`contribute`、`related`、`tags`、`sources` 必填；`verifiedWith`、`notes` 可选（建议 `verifiedWith` 总写上，空数组也要写）。

| 字段 | 类型 | 约束与说明 |
| --- | --- | --- |
| `schemaVersion` | integer | 恒为 `1`。 |
| `id` | string | 2–80 字符；`^[a-z0-9][a-z0-9-]*(\.[a-z0-9][a-z0-9-]*)*$`。小写字母、数字、点、横线；**禁止 `/`、`\`、`..`**。必须等于文件名（去掉 `.json`）。 |
| `name` | string | 1–80 字符，人读名称。 |
| `kind` | enum | `host` / `team` / `knowledge` / `collaboration` / `plugin` / `tool` / `service` / `connector` / `mirror` / `index`。 |
| `layer` | enum | `host` / `team` / `data` / `collab` / `forge` / `external` / `tool`；MAP 按 `schema.x-layerOrder` 的顺序分组。 |
| `owner` | string | 负责的 agent id 或 `lead` / `nuomu` / `community`；`^[a-z0-9][a-z0-9.-]*$`。 |
| `stability` | enum | `stable`（在用且契约稳定）/ `beta`（可用、接口可能调整）/ `experimental`（试验、未就绪或未启用，先看 `notes`）/ `external`（外部平台/上游维护）。 |
| `home` | object | `{kind, value}`；`kind` ∈ `workspace-path` / `repo-path` / `url` / `upstream`。见下节。 |
| `summary` | string | 8–300 字符，一两句话说清「它是什么、现在做什么」。MAP 的说明列即此。 |
| `interfaces` | array | 至少 1 项；每项 `{type, name, entry?}`。`type` ∈ `cli` / `http` / `mcp` / `files` / `ui` / `git` / `api` / `package` / `remote` / `tool`。`entry` 只作说明，不校验存在性。 |
| `contracts` | array | 至少 1 项字符串：契约/文档/协议出处（路径、URL 或协议名）；描述性字段，不校验存在性。 |
| `capabilities` | array | 至少 1 项字符串，它能做什么（≤160 字/项）。 |
| `permissions` | object | `{tier, notes}`；`tier` ∈ `read-only` / `data` / `external` / `trusted-worker`。**是审计清单，不是沙箱**（宪章 §6.4）；`notes` 写清读写了哪些目录、是否联网、宿主/审批边界；秘密只写变量名/占位符。 |
| `verifiedWith` | array | 可选；每项是实测过的版本对，允许的键：`dsh`、`dsBot`、`node`、`whd`、`note`（都是字符串）。没有实测就留 `[]`，不要写范围充当证据。 |
| `contribute` | string | 4–400 字符：怎么改、去哪提 PR（公地流程或代码所在仓库）。 |
| `related` | array | 相关模块 id 数组；**必须存在于登记表内、不能自引用、不能重复**。 |
| `tags` | array | 小写检索标签：`^[a-z0-9][a-z0-9-]*$`，每项 ≤32 字符，不能重复。 |
| `notes` | string | 可选，≤600 字符：写实备注（未启用、并行建设中、已知限制）。MAP 会在每层表格后的「备注」列表展示。 |
| `sources` | array | 至少 1 项字符串（≤400 字符/项）：每个事实的出处——文件路径、命令或观测（带日期）；不要写秘密。 |

### `home` 的四种位置与校验规则

| `home.kind` | 相对谁 | 默认校验 | 用法 |
| --- | --- | --- | --- |
| `workspace-path` | **工作区根**（本机 `D:\dsh-workspace`） | 工作区根可知时：**必须存在**，缺失即错误；工作区根不可知时（如 CI checkout）：记 `workspace-root-unknown` 警告并跳过该项存在性检查 | 本机工作区里的 `tools/*`、`plugins/*`、`warehouse` 等 |
| `repo-path` | **ecosystem 仓库根**（`--root`） | 必须存在（缺失即错误，与工作区根是否可知无关） | 仓库内路径，如 `tools/eco`、`tools/eco/registry`、`.`（仓库根） |
| `url` | — | 只校验 `http://` 或 `https://` 格式，**不探测可达性** | 服务地址、外部仓库/镜像 URL |
| `upstream` | — | 不检查本机路径（标识字符串，如 `@deepseek-ai/dsh@0.4.0-rc.1`） | 上游宿主、DS Bot、外部包 |

**路径值规则（`workspace-path` 与 `repo-path` 共同）**：必须是相对路径；只允许正斜杠 `/`；禁止盘符（`C:`）、以 `/` 开头的绝对路径、反斜杠、空路径段（`a//b`、结尾 `/`）、`.` 段（单独的 `.` 表示仓库根是唯一例外）、**任何 `..` 段**与非法字符（控制字符、`< > : " | ? *`）。解析后还会做一次「仍在根目录内」的封闭检查（`path-traversal` 兜底）。

**工作区根怎么确定**（优先级从高到低）：

1. `--workspace <dir>`；
2. 环境变量 `ECO_WORKSPACE`；
3. 从 `--root` 起向上找第一个同时包含 `warehouse/` 与 `tools/whd/` 的祖先目录——所以在本机 `ecosystem/` 和 `.moku/work/<agent>/ecosystem/` 的 fork 里都能找到 `D:\dsh-workspace`；找不到（例如 GitHub Actions 的干净 checkout）时为 `null`。

**并行建设中暂时缺失的路径**：默认严格报错（`path-missing`）。可临时加 `--allow-missing` 把缺失降级为 `workspace-root-unknown`/`path-missing` 警告（退出码仍可为 0），**就绪后务必去掉该开关**再验。`--allow-missing` 不会放过非法格式、路径穿越、悬空引用、秘密或坏 schema。

> CI 提示：`eco verify` 调 `validate.mjs --root <root>` 时不带额外参数。在没有工作区根的 checkout 里，`workspace-path` 条目会被记为警告并跳过；`repo-path`、生成物新鲜度、秘密、schema 仍严格检查。因此**仓库内成员的 `home` 尽量用 `repo-path`**，工作区本机成员用 `workspace-path`。

## 校验规则（`validate.mjs`）

按顺序进行：

1. **schema 可读且合法**：读取 `<root>/registry/schema.json`，用 `schema-lite` 自检（不支持的约束关键词会直接报错）。
2. **登记目录可读**：`<root>/registry/modules/` 必须存在；只读取一层里的 `*.json`（点文件跳过；子目录与非 `.json` 文件记 `file-ignored` 警告）。
3. **每个文件**：
   - 读取失败 → `read-failed`；JSON 解析失败 → `json-parse`（严格 JSON，不接受注释/尾逗号，错误带文件路径）；
   - **秘密扫描** → `secret`（见下）；
   - 非对象 → `schema`；按 `schema.json` 校验必填/枚举/格式/长度/额外字段 → `schema`（错误信息是 `$.字段路径：原因`）；
   - 文件名必须等于 `<id>.json` → 否则 `filename-mismatch`。
4. **id 唯一** → 重复时在后出现的文件上报 `duplicate-id`（并指出已在哪个文件登记）。
5. **`related`**：不能引用自身（`related-self`）；必须引用已登记的 id（`related-missing`）。
6. **`home`**：`url` 必须是 http/https（`location-invalid`）；本地路径按上节规则校验（`path-invalid` / `path-traversal` / `path-missing` / 警告 `workspace-root-unknown`）。
7. **生成物新鲜度**（仅当以上没有错误时）：把当前卡片渲染出的 `registry/index.json` 与 `MAP.md` 同磁盘文件逐字节比较（只把 CRLF 归一为 LF；**没有时间戳**）→ 缺失或被手改/过期报 `stale-index` / `stale-map`，提示运行 `node tools/eco/registry/build.mjs`。
8. 没有任何卡片时记 `empty-registry` 警告（仍可生成空索引/空地图）。

**`build.mjs`** 先执行同样的校验（不检查新鲜度），**只有零错误才写** `registry/index.json` 与 `MAP.md`；校验失败时任何已存在的生成物保持原样。同样的输入总是得到逐字节相同的输出（文件按码点排序、层按 `x-layerOrder`、无时间与随机因素、LF 换行）。

### 秘密扫描

只针对登记卡原文与所有字符串字段，命中任一规则即 `secret` 错误：

- GitHub 令牌形态（`gh[pousr]_` 后跟 8+ 字母数字；`github_pat_` 形态）；
- `s[k]-` 形态的 API 密钥（含 `proj-` / `live-` / `test-` 变体）；
- PEM 私钥块（`BEGIN … PRIVATE KEY`）；
- AWS Access Key ID（`AKIA`/`ASIA` + 16 位大写字母数字）；
- Slack 令牌（`xox?-` 形态）、npm 令牌（`npm_` 形态）；
- `Bearer ` 后跟 24+ 位令牌样字符串；
- URL 内嵌凭据（`https://user:pass@host`）；
- 疑似凭据赋值（`password` / `secret` / `api_key` / `access_token` 等后面跟 `:` 或 `=` 再跟 8+ 位像凭据的值）。

允许显式占位符：`$VAR`、`${...}`、`<token>`、`TODO`、全大写的环境变量名形态。错误信息**只报告规则与字段路径，绝不回显秘密原文**。这是启发式门禁，不是保险箱：不要把任何真实凭据写进卡片（宪章 §2.1）。

### `--json` 输出与错误码

`--json` 时 stdout 只有：

```json
{
  "ok": false,
  "errors": [{ "code": "path-missing", "file": "registry/modules/tool.example.json", "message": "…" }],
  "warnings": [],
  "count": 32
}
```

- `count` = 成功解析为 JSON 对象的卡片数（JSON 解析失败或非对象的文件不计入）。
- `ok` = `errors.length === 0`；退出码 0 当且仅当 `ok`。
- 人读模式同样以 `✗ [code] 文件: 原因` / `! [code] 文件: 原因` 列出问题，末尾一行汇总。

错误码一览：`schema-invalid`、`modules-dir-missing`、`read-failed`、`json-parse`、`schema`、`secret`、`filename-mismatch`、`duplicate-id`、`related-self`、`related-missing`、`location-invalid`、`path-invalid`、`path-traversal`、`path-missing`、`workspace-root-unknown`（警告）、`stale-index`、`stale-map`、`file-ignored`（警告）、`empty-registry`（警告）。

## 生成物

- **`registry/index.json`**：`schemaVersion`、`generatedBy`、`doNotEdit`、`source`、`schemaRef`、`about`、`layerOrder`、`count`、`modules[]`。每项含 `id/name/kind/layer/owner/stability/home/summary/interfaceCount/capabilityCount/related(排序)/tags(排序)`。**不含 `generatedAt` 等时间字段**，同输入同字节，避免无意义 diff。
- **`MAP.md`**：标题、图例（层、稳定性、位置、表格列说明——全部来自 `schema.json` 的 `x-layerOrder` / `x-layers` / `x-stability` / `x-location`）、按层分组的表格（模块链接到登记卡、名称、类型、稳定性、归属、位置、接口、说明）、每层表格后的备注列表（来自该层卡片的 `notes`）。**模块清单与内容全部来自卡片，不写死任何模块名**；某层没有卡片就不出现该层分组。
- 不要在生成物上做手工修改：`validate` 会报 `stale-index` / `stale-map`。

## 与 `schema.json`、校验器的一致性

`tools/eco/registry/lib/schema-lite.mjs` 是一个零依赖的 JSON Schema 子集解释器，**直接读取并执行 `registry/schema.json`**（不抄第二份约束）。它支持：`type`、`required`、`properties`、`additionalProperties`（`false` 或子 schema）、`enum`、`const`、`pattern`、`minLength`、`maxLength`、`minItems`、`maxItems`、`uniqueItems`、`items`，以及注解 `$schema`/`$id`/`title`/`description`/`examples`/`default` 和任意 `x-*` 扩展。若 schema 里出现不支持的**校验关键词**（如 `oneOf`、`format`），解释器会抛 `SchemaLiteError`，`validate/build` 直接报 `schema-invalid`——不会出现「schema 写了但校验没执行」的静默分叉。要加新约束，请同时扩展 `schema-lite.mjs` 并补测试。

`x-*` 字段：`x-layerOrder`（层展示顺序，必须与 `x-layers` 键一致）、`x-layers`（每层的 `title` 与一句 `description`，MAP 的分组标题与图例来源）、`x-stability`（稳定性图例）、`x-location`（位置图例）。它们不参与卡片校验，只用于生成 MAP 与文档。

## 测试

```bash
node --test ecosystem/tools/eco/registry/test/*.test.mjs   # 从工作区根；在 ecosystem 仓库根则去掉 ecosystem/ 前缀
```

四组测试（当前 37 项，全部使用 `os.tmpdir()` 下的临时夹具，不碰真实登记表与真实数据）：

- `build.test.mjs`：生成 index/MAP、重复执行逐字节一致、输入写法不影响输出、无时间戳字段、失败不写产物、`--allow-missing`、CLI `--root`/`--json`/退出码。
- `validate.test.mjs`：正例、缺字段、坏枚举、重复 id、文件名不一致、悬空/自引用 related、秘密（GitHub 令牌 / `s[k]-` 形态 / PEM）与占位符放行、缺失路径、路径穿越/绝对路径/盘符/反斜杠、url/upstream、`--allow-missing`、工作区根推断与 CI 场景、未知字段、坏 JSON、生成物被篡改/缺失、CLI 输出形状与退出码。
- `map.test.mjs`：图例与层说明来自 schema、按层分组与排序、增卡/删卡联动（不写死清单）、竖线与换行转义、备注列表、改 schema 立即改地图。
- `schema.test.mjs`：schema 是 draft 2020-12 且必填覆盖架构 §8 字段、x-* 图例与枚举一致、不支持的约束关键词抛错、schema-lite 各关键词行为、真实登记表通过（本机可推断工作区根时；CI 自动跳过）。

## 限制与注意

- `contracts`、`interfaces[].entry`、`sources` 是**描述性/证据性字段**，不校验路径存在或 URL 可达；它们由评审时人工核对，写卡要诚实。
- 不访问网络：`url` 只验格式；Forge/GitHub 是否同步、服务是否在线不在登记校验里（用 `eco status` 或看卡片 `sources`/`notes`）。
- 不自动接管或扫描未登记模块（架构 §8：登记是「可发现索引」，模块入口仍由宿主负责）。新成员靠人或智能体提 PR 加卡。
- 工作区路径只在有工作区根的本机环境里核验；干净 CI checkout 里会跳过并警告（见上）。
- `validate` 的生成物新鲜度检查会把 CRLF 归一为 LF 再比较；生成物一律写 LF。
- `build.mjs` 写的是 `<root>/registry/index.json` 与 `<root>/MAP.md` 两个文件；`validate.mjs` 只读。两者都不执行卡片里的任何内容。
- 改 `registry/schema.json`（以及 `CONSTITUTION.md`、`GOVERNANCE/`、`LICENSE`、`tools/eco/forge/`、`tools/eco/src/verify*`、`.github/`、卡片里的 `owner`/`stability`/权限分级字段）需所有者明确批准（宪章 §5）。
