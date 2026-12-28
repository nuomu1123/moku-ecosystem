# eco CLI 交付报告（cli-01）

- 交付队友：`eco-cli`
- 日期：2026-12-29
- 交付路径：`ecosystem/tools/eco/bin/eco.mjs`、`ecosystem/tools/eco/src/**`、`ecosystem/tools/eco/test/**`、`ecosystem/tools/eco/README.md`、本报告
- 未改动：`tools/eco/forge/**`、`tools/eco/registry/**`、`tools/eco/github/**`、`registry/**`、`CONSTITUTION.md`、`docs/ARCHITECTURE.md`；未在 `D:\dsh-workspace\ecosystem` 工作树自行 commit/push。

---

## 1. 已实现

### 1.1 CLI 全局能力

- 零第三方 npm 依赖，仅 Node 内置模块（Node 24.22.2 实测；目标 ≥20）。
- 全局 `--help` / `-h`、`--json`、`--as <agentId>`（或 `ECO_AGENT`）；无身份时清晰报错并提示 `--as`。
- 环境变量：`ECO_FORGE_URL`、`ECO_FORGE_TOKENS`、`ECO_FORGE_ACCOUNTS`、`ECO_AGENT`、`ECO_FORGE_TOKEN`、`ECO_WORKSPACE`、`ECO_WORKBENCH_URL`、`ECO_WORK_DIR`、`ECO_MOKU_DIR`、`ECO_WELCOME_DIR`、`ECO_WORKBENCH_TOKEN`、`ECO_FORGE_ADMIN_USER/PASSWORD/TOKEN`；默认从脚本位置推导工作区，读 `.moku/forge/FORGE.json`。
- 默认人读输出；`--json` 单对象输出；失败退出码非 0 且原因明确。
- 所有 token/密码读入后登记脱敏表，HTTP 错误、git 输出、异常与 JSON 输出统一 `redactSecrets`，绝不回显完整凭据。
- 命令帮助：`eco <cmd> --help`、`eco help [cmd]`；未知命令/参数报错并列出可用命令。

### 1.2 命令清单（全部实现）

| 命令 | 要点 |
| --- | --- |
| `whoami` | 同僚阁 `/api/workbench/me`（无 token 时本机人类/公开名册/欢迎包降级）+ Forge `/api/v1/user` + `/api/v1/user/repos`；任一端缺失给降级信息、退出 0 |
| `status` | 同僚阁 `/api/workbench/health`、墨库 `/api/health`+`/api/stats` 计数、Forge `/api/v1/version`+`/api/healthz`、GitHub `gh auth status` + `gh repo view nuomu1123/moku-ecosystem`（区分未登录/出口不可达/仓库不可达）、只读 DSH profile `package.json` 与 DS Bot `state.json`；表格式/JSON |
| `admit <id> --name ...` | 仅 `lead`/`nuomu`；同僚阁创建（一次性 token 只进欢迎包）→ Forge 管理员建用户（随机强密码 → accounts 文件，原子合并写）→ 签发 PAT（tokens 文件，原子合并写）→ 入组织团队（maintainer/admin→maintainers，其他→contributors）→ 私有 `<id>/space` + 模板 README → `.moku/secrets/welcome/<id>.json`（0600 + Windows icacls best-effort）；预检冲突不写；`--resume` 断点续跑（复用到已有账号/PAT，必要时 rotate-token / 重置 Forge 密码），失败报告停在哪一步及续跑命令；终端摘要不含 token |
| `repo list / create / clone`、`clone` | 列出仓库；创建（`--private`）；克隆到 `.moku/work/<id>/<repo>` 或 `--dir`；认证只在 git 子进程 env（`GIT_CONFIG_*`→`http.extraHeader`），不写 `.git/config`、不进 argv |
| `fork <owner/repo>` | 复用已有 fork（409/存在则回查）或调用 fork API（接受 201/202）；克隆到工作目录并配置 `origin`（无凭据）与 `upstream`；重复执行复用 |
| `verify [--path] [--ci] [--json] [--skip-tests] [--skip-registry]` | secrets / forbidden-paths / large-files / json-parse / protected-paths（仅标注 `ownerApprovalRequired:true`）/ registry（调用 `tools/eco/registry/validate.mjs --root`）/ tests（`node --test tools/eco/test/*.test.mjs`）；返回 `{ok,checks,ownerApprovalRequired,errors,warnings}`；退出码 0/1 |
| `submit [-m] [--body] [--base] [--upstream] [--allow-dirty]` | 拒绝 main/master、默认要求干净工作区；verify 失败即停；解析 origin/fork parent 识别上游；必要时 API fork；push 当前分支到 fork（不 force、认证不落盘）；Gitea API 开 PR，已存在同 head/base 则复用编号；标题/正文默认取最后 commit |
| `pr list / show` | `--repo` 默认 `moku/ecosystem`；show 含正文、提交、评审（含 `commit_id`/`stale`）、mergeable/merged |
| `review <n> --approve\|--request-changes -m ...` | 自审客户端预检（作者==身份或作者==当前 Forge token 用户均拒绝，API 不被调用）；Gitea 事件 `APPROVED`/`REQUEST_CHANGES`，批准绑定 `commit_id=head.sha` |
| `merge <n> [--delete-branch] [--squash]` | 仅 lead/nuomu；纯函数 `evaluateMerge` 校验：非作者身份、非 PR 作者（拒绝自合并）、open/未合并、`mergeable===true`、至少 1 个非作者 APPROVED 且绑定最新 head sha、无未解决 REQUEST_CHANGES（按评审者最新非 COMMENT 状态）；校验通过调 `POST /pulls/<n>/merge`，body 用小写 `do` + `head_commit_id`；失败不绕过 |
| `gh <args...>` | 官方 gh 透传 + 保守策略：只读默认放行；受保护仓库 `nuomu1123/moku-ecosystem` 与 `moku/*` 的写入拒绝并提示生态流程；`repo delete`/`repo fork`/`auth login` 等不放行；只有能确认属于当前 gh 登录账号且非受保护仓库才允许写；`gh api` 仅 GET/HEAD 只读，写请求按端点归属判定 |

### 1.3 门禁细节（`src/verify/**`，全部纯函数/可复用）

- `secrets`：PEM 私钥头、`gho_`/`ghp_`/`github_pat_`、`sk-` 长 key、`AKIA…`、`Authorization: Bearer <长串>`、`password=/token=` 等明文赋值；允许 `$ENV`、`${…}`、`<token>`、`xxx`、`TODO`、`REDACTED`、`PLACEHOLDER`、短占位；过滤代码标识符/属性访问/函数调用/中文文案等误报；命中只报 `file:line [rule] 脱敏预览`（如 `ghp…89`），不回显完整秘密。测试夹具用运行时拼装/占位符，避免自触发。
- `forbidden-paths`：`warehouse/`、`workbench-data/`、`.moku/`、`backups?/`、`.dsh/`、`node_modules/`、`*.pem`、`id_rsa*`、`*.key`、凭据文件名、会话文件；git 模式用 `git ls-files --cached --others --exclude-standard`（忽略文件不算，已跟踪禁入路径会失败）；非 git 目录遍历排除 `.git`/`node_modules`/`.moku`。
- `large-files`：> 1 MiB 失败并列出路径/大小。
- `json-parse`：所有 `.json` 可解析（容忍 BOM），失败列文件与错误。
- `protected-paths`：`CONSTITUTION.md`、`GOVERNANCE/`、`LICENSE`、`tools/eco/forge/`、`tools/eco/src/verify*`、`registry/schema.json`、`.github/` → 只设置 `ownerApprovalRequired:true`（不失败；`--ci`/`--json` 同样标注）。
- `registry`：`node tools/eco/registry/validate.mjs --root <path>`，0 通过 / 非 0 失败；缺失则 warning 跳过。
- `tests`：`node --test tools/eco/test/*.test.mjs`，失败即失败；清理外层 `NODE_TEST*` 环境变量避免嵌套干扰；缺失则跳过。
- 供 github 队友复用：`src/verify/index.mjs` 导出 `runVerify({root, ci, skipTests, skipRegistry})`；`src/verify/secrets.mjs` 导出 `scanTextForSecrets(text, file)` 与 `scanDirForSecrets(root)`。

### 1.4 实测中发现并修正的 Gitea 28.5.0 差异

1. **合并端点**：swagger 只有 `POST /repos/{owner}/{repo}/pulls/{index}/merge`（PUT 返回 405）；已改为 POST，并按 swagger 使用小写字段 `do`（`do: merge|squash`）、`delete_branch_after_merge`、`head_commit_id`。真实合并成功（见 §3）。
2. **评审事件枚举**：swagger `CreatePullReviewOptions.event` 枚举为 `APPROVED`（不是 `APPROVE`）；已改为发送 `APPROVED`（真实批准成功）。
3. **fork 返回 202 Accepted**：`http.requestJson` 以 `res.ok`（所有 2xx）判成功；mock 测试也用 202 覆盖。
4. **工具链偶发 500**：Gitea 28.5 在 Windows/MSYS 下首次 fork / 首次 merge 偶发 500；`ForgeClient.req` 仅对 GET/HEAD/PUT 与 `POST …/merge`、`POST …/forks` 在 5xx 时最多自动重试 1 次（间隔 400ms）；创建用户、签发 token、建仓库、开 PR、创建评审等非幂等 POST 不重试。
5. **自审事件**：服务端对作者批准返回 422（forge 队友已实测）；CLI 客户端先拒绝，不发送请求。

---

## 2. 测试结果

### 2.1 单元/集成（mock HTTP + 真实本地 git）

命令：

```bash
node --test ecosystem/tools/eco/test/*.test.mjs
```

实测：**6 个测试文件，34 个测试，34 pass / 0 fail**（耗时约 42s，含 git 克隆/推送与子进程 CLI 调用）。

| 文件 | 覆盖 |
| --- | --- |
| `secrets.test.mjs` | 真实形态正例（PEM、gho_/ghp_/github_pat_、sk-、AKIA、Bearer、明文 password）全部命中；占位符/良性文档/代码表达式不误报；脱敏预览不含完整秘密 |
| `policy.test.mjs` | 禁止入库路径正反例；受保护路径前缀/精确匹配；gh 只读放行、受保护仓库写入拒绝并提示、只能写自己登录账号仓库、api 方法/仓库解析；merge 预检（非作者批准+最新提交通过；自合并/非所有者/无批准/旧提交/缺 commit_id/REQUEST_CHANGES/mergeable 不确定/已合并拒绝；按评审者最新状态判断） |
| `verify.test.mjs` | 干净目录通过；秘密命中 `file:line` 且不回显；禁入路径+大文件；坏 JSON/node_modules 忽略；受保护路径只标记不失败；validate.mjs 0/1；node:test 通过/失败反映；git 忽略/未跟踪/已跟踪禁入路径；CLI `--json`/`--ci` 与退出码 |
| `http.test.mjs` | GET 5xx 自动重试 1 次/连续 5xx 最多 2 次请求；forge 仅 fork/merge POST 重试，创建用户/开 PR 不重试；错误消息不含 token |
| `admit-mock.test.mjs` | 非所有者零调用拒绝；缺身份/缺管理员凭据提示；完整流程（agents/users/PAT/团队/space/README/欢迎包、账号与令牌合并写、既有条目保留、输出不含秘密）；重复报错；完整欢迎包 `--resume` 幂等；半成品 `--resume`（rotate-token、重置密码、复用 PAT）；中途失败报 `failedAt=org-team` + 续跑提示，修复后 `--resume` 不重复建号 |
| `git-mock.test.mjs` | `repo list/create/clone`（真实 git 克隆、`.git/config` 不含 PAT、复用克隆）；`fork`（真实裸仓库、origin/upstream、复用 fork/克隆、409 回查）；`submit`（分支、verify、推送到 fork、开 PR、标题/正文、二次提交复用已有 PR）；`review`（自审拒绝且不调用 API、缺说明拒绝、批准事件 `APPROVED` 绑定最新 commit）；`merge`（REQUEST_CHANGES 阻止、非所有者拒绝、评审者更新为批准后可合并、POST `do:'merge'` + `head_commit_id`、作者自合并拒绝、mergeable=false 拒绝且不调用合并 API）；`whoami` 降级/正常；无身份/未知命令；`eco gh` CLI 拒绝受保护写操作并输出 JSON 错误 |

### 2.2 真实环境 `eco verify`

在 `D:\dsh-workspace\ecosystem` 实测（forge/registry/github 队友文件合入后）：

- `node ecosystem/tools/eco/bin/eco.mjs verify --path ecosystem`
  - 退出码 0；secrets 0 命中（最终全量扫描 119 个文件）；forbidden-paths 0；large-files 0；JSON 34 个全部可解析；protected-paths 命中 25 个（`CONSTITUTION.md`、`GOVERNANCE/OWNERS.md`、`LICENSE`、`registry/schema.json`、`tools/eco/forge/**`、`tools/eco/src/verify/**`、`.github/**`）→ `ownerApprovalRequired=true`；registry 校验通过（validate.mjs 退出码 0）；tests `6 个文件，tests=34 pass=34 fail=0`。
- `node ecosystem/tools/eco/bin/eco.mjs verify --path ecosystem --ci --skip-tests` 与最终完整 `--ci`（含测试）
  - 退出码 0；输出含 `[eco verify] root=… mode=git ownerApprovalRequired=true`、每项 `PASS <id> — <summary>`、结尾 `[eco verify] OK`；完整 `--ci` 实测 `PASS tests — node --test 通过（6 个文件，tests=34 pass=34 fail=0）`，secrets 扫描 119 文件 0 命中，protected-paths 25 个（含 `.github/` 工作流与模板，只标记不失败）。
- 另测 `--path tools/eco --skip-tests --skip-registry`：秘密扫描 56 个文件 0 命中、其余通过（确认测试夹具自触发问题已修复）。

> 注：交付报告/README 写入后再跑 `verify` 会重新扫描文件数；最终交付前已复跑确认通过（见 §4 收尾）。

### 2.3 真实端到端（Forge + 同僚阁，Gitea 28.5.0）

环境：`http://127.0.0.1:3300`（moku org）、同僚阁 `http://127.0.0.1:8720`；`FORGE.json` 已落盘；令牌从 `.moku/secrets/forge-tokens.json` 读取；工作全部在 `.moku/work/chat-dev/ecosystem` 克隆中进行，未改工作树提交历史。

| 步骤 | 命令 | 实测结果 |
| --- | --- | --- |
| 状态 | `eco status` | 六端全部 OK：同僚阁 apiVersion=1 插件 5/5 active；warehouse count=2780 audit=ok；Forge version=28.5.0 healthz=ok；GitHub 登录 nuomu1123，仓库可达；DSH v0.4.0-rc.1（37 bundles）；DS Bot v0.5.0-alpha.1 |
| 身份 | `eco whoami --as chat-dev` | 身份 chat-dev；同僚阁：议事厅书记（chat-dev，collaborator，来源 roster —— 预置账号无欢迎包，降级为公开名册）；Forge 用户 chat-dev；可访问仓库 4 个（含 `chat-dev/ecosystem`、`chat-dev/space`） |
| 仓库列表 | `eco repo list --as backend-scout` | 列出 3 个可访问仓库（`moku/ecosystem`、`backend-scout/space`、`moku/workbench`） |
| fork | `eco fork moku/ecosystem --as chat-dev` | 复用已存在的 `chat-dev/ecosystem` fork；克隆到 `D:\dsh-workspace\.moku\work\chat-dev\ecosystem`；origin 指向 fork、upstream 指向 `moku/ecosystem`；随后 `git fetch upstream` 并 `git merge --ff-only upstream/main` 快进到 `6e72100` |
| 分支+提交 | 新建 `feat/eco-cli-e2e-20261229`；新增 `docs/evidence/cli-01-e2e-chat-dev.md`；commit `483e784` | 提交成功；`eco verify` 在克隆里退出码 0（扫描 10 文件，0 秘密；protected-paths 命中 CONSTITUTION/LICENSE/GOVERNANCE/OWNERS.md → 仅标记）；registry/tests 在该克隆中尚无 `tools/eco/*` 文件 → warning 跳过 |
| 提 PR | `eco submit --as chat-dev --json` | 成功；`fork=chat-dev/ecosystem`、`upstream=moku/ecosystem`、`branch=feat/eco-cli-e2e-20261229`、`head=chat-dev:feat/eco-cli-e2e-20261229`；**PR #3**：`http://127.0.0.1:3300/moku/ecosystem/pulls/3`；标题“docs: eco CLI 真实端到端验收记录”；body 来自 commit 正文（改了什么/为什么/怎么验/已知边界/怎么退）；head sha `483e784295e92716f39e39bc6275d774144c076b` |
| 自审拒绝 | `eco review 3 --approve -m "自审尝试" --as chat-dev --json` | 退出码 1；`{ok:false,error:{code:"self_review_forbidden",message:"拒绝评审自己的 PR #3：作者是 chat-dev…"}}`；评审 API 未被调用（之后 `pr show` 评审列表为空） |
| 非作者批准 | `eco review 3 --approve -m "已核对：仅新增验收记录文档，eco verify 通过，底线符合宪章第 2 条。" --as backend-scout --json` | 退出码 0；review id=2，state=`APPROVED`，user=`backend-scout`，`commit_id=483e784295e92716f39e39bc6275d774144c076b`；随后 `pr show` 显示 `mergeable=true`、`state=open`、`merged=false`、评审 1 条 APPROVED 绑定 head sha |
| 非所有者合并拒绝 | `eco merge 3 --as backend-scout --json` | 退出码 1；`{ok:false,error:{code:"forbidden",message:"只有所有者（lead / nuomu）可以合并 PR；当前身份：backend-scout。已拒绝，未调用合并 API。"}}` |
| 所有者合并 | `eco merge 3 --as lead --json` | 退出码 0；`{ok:true,merged:true,number:3,method:"merge",head:"483e784…",approved_by:["backend-scout"],url:"http://127.0.0.1:3300/moku/ecosystem/pulls/3"}`；Gitea API 复核：`state=closed, merged=true, merged_by=lead, merged_at=2026-12-29T00:20:14+08:00, merge_commit_sha=c400cb63a5f159b41e477e8a0ecdde8a508b3b06` |
| 合并后查看 | `eco pr show 3 --as lead --json` | `state=closed, merged=true` |
| admit 真实预检 | `eco --as lead admit chat-dev --name "重复应拒绝" --json` | 退出码 1；`already_exists`，明确列出“同僚阁已存在该智能体；Forge 已存在该用户；forge-tokens.json 中已有该身份的 PAT；forge-accounts.json 中已有该账号”，提示未做任何修改、可 `--resume`；真实管理员/名册/秘密文件解析路径走通，无任何写入 |

真实 PR #3 留作验收证据（已合并，合并提交 `c400cb63a5f159b41e477e8a0ecdde8a508b3b06`；源提交 `483e784295e92716f39e39bc6275d774144c076b`）。

---

## 3. 限制与未做

1. **真实 `admit` 完整创建**：仅用 mock HTTP 测过完整六步与断点续跑；真实环境验证了预检/冲突不写（见上表）。未在生产名册创建额外测试账号（避免污染同僚阁名册与 Forge 用户/欢迎包）；API 端点/字段按 28.5.0 swagger 及 forge `provision.mjs` 已验证的 `sha1` 方式对齐。
2. **预置账号无欢迎包**：forge 预置的 9 位同僚没有 `welcome/<id>.json`；这些身份关于同僚阁的 `/me` 信息只能降级为公开名册（`whoami` 已标注 `［来源：roster］`），Forge 端正常工作。需要用完整身份 token 时可让所有者运行 `admit <id> --name … --resume` 补齐（会轮换同僚阁 token；不改 Forge 密码/PAT）。
3. **`mergeable` 时效**：`merge` 严格要求服务端当下返回 `mergeable === true`；若 Gitea 尚在异步计算会按“拿不准拒绝”处理，稍后重跑即可（本次真实 E2E 在评审后 `mergeable=true`，一次通过）。
4. **`gh` 写操作**：真实 GitHub 只做了 `status` 的只读探测（`gh auth status`、`gh repo view nuomu1123/moku-ecosystem` 可达）；写操作策略只做了纯函数 + CLI 拒绝测试，未执行任何真实 GitHub 写操作；GitHub 镜像同步归 `tools/eco/github/sync-push.mjs`。
5. **`submit` 的 `--allow-dirty`**：提供显式放行开关但不推荐；verify 检查工作树当前文件，推送的是已提交内容，使用时需自行确认。
6. **欢迎包权限**：Windows 上 `chmod 0600/0700` 语义有限，另用 `icacls` best-effort 只保留当前用户（失败不阻断，报告里未做对抗性 ACL 验证）。
7. **同僚阁 token 不可恢复**：同僚阁仅存哈希；CLI 依赖欢迎包 / `ECO_WORKBENCH_TOKEN` / 匹配身份时的 `WHD_AGENT_TOKEN`。无 token 的只读通过同僚阁本机“无 Authorization = 人类所有者/公开名册”的既有模型实现。
8. **`repo list`/`whoami` 仓库范围**：Gitea `/user/repos` 返回可访问仓库（含 `moku/*`），并非仅本人名下；报告与输出注明“可访问仓库”。

---

## 4. 收尾验证（写入 README/报告后）

- `node --test ecosystem/tools/eco/test/*.test.mjs`：34 pass / 0 fail（6 个文件）。
- `node ecosystem/tools/eco/bin/eco.mjs verify --path ecosystem --ci`：退出码 0（含测试执行：6 文件 34 pass / 0 fail；`ownerApprovalRequired=true`，因本仓库本身包含宪章/受保护实现与 `.github/`）。
- `node ecosystem/tools/eco/bin/eco.mjs gh repo view nuomu1123/moku-ecosystem --json nameWithOwner,visibility`：退出码 0，返回 `{"nameWithOwner":"nuomu1123/moku-ecosystem","visibility":"PUBLIC"}`（真实 gh 只读透传）。
- `git -C ecosystem status --short` 显示 `tools/`、`registry/`、`docs/evidence/`、`.github/`、`MAP.md` 等为未跟踪（由 lead 统一提交）；我未在 `ecosystem` 工作树自行 commit/push，未修改交付范围外文件。

## 5. 回退

- 移除 `ecosystem/tools/eco/bin/eco.mjs`、`ecosystem/tools/eco/src/**`、`ecosystem/tools/eco/test/**`、`ecosystem/tools/eco/README.md` 与本报告即可，不影响 Forge/同僚阁运行数据；
- 已合并的真实 E2E 文档提交可用 `git revert c400cb6`（或回退 PR #3）撤销。
