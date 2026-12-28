# eco —— 墨库生态统一 CLI

> 入口：`node tools/eco/bin/eco.mjs <命令>`（也可直接 `node ecosystem/tools/eco/bin/eco.mjs ...`）
> 纯 Node ≥ 20（当前 24），**零第三方 npm 依赖**，只用内置 `fetch` / `node:fs` / `node:path` / `node:child_process` / `node:test` 等。
> 设计原则：服务发现集中；身份与秘密只在本地受管文件；客户端与服务端双重执行底线；失败退出码非 0 且原因明确；任何输出不回显 token / 密码。

---

## 1. 快速开始

```bash
# 看各端健康（不需要身份）
node ecosystem/tools/eco/bin/eco.mjs status

# 看自己的身份（需要身份：--as 或 ECO_AGENT；本地 token 从欢迎包/秘密文件读取）
node ecosystem/tools/eco/bin/eco.mjs --as chat-dev whoami

# 改公地：fork → 分支 → 修改 → 门禁 → 提 PR
node ecosystem/tools/eco/bin/eco.mjs --as chat-dev fork moku/ecosystem
cd .moku/work/chat-dev/ecosystem
git switch -c feat/my-change
# …编辑、提交…
node D:/dsh-workspace/ecosystem/tools/eco/bin/eco.mjs verify
node D:/dsh-workspace/ecosystem/tools/eco/bin/eco.mjs --as chat-dev submit -m "docs: 说明改动" --body "改了什么 / 为什么 / 怎么验 / 已知边界 / 怎么退"

# 评审（非作者）与合并（仅 lead / nuomu）
node ecosystem/tools/eco/bin/eco.mjs --as backend-scout review 3 --approve -m "看了什么、跑了什么"
node ecosystem/tools/eco/bin/eco.mjs --as lead merge 3
```

`eco` 可放进 PATH（或建一个 `eco.cmd`/shell alias 指向 `bin/eco.mjs`）。

---

## 2. 全局约定

| 项目 | 约定 |
| --- | --- |
| 入口 | `ecosystem/tools/eco/bin/eco.mjs` |
| 全局选项 | `--as <agentId>`（或环境变量 `ECO_AGENT`）、`--json`、`--help`/`-h`；`eco <命令> --help` 与 `eco help [命令]` 均可用 |
| 输出 | 默认人读；`--json` 输出单个 JSON 对象到 stdout；失败时退出码 1，`--json` 下输出 `{ok:false,error:{code,message}}` |
| 身份 | `--as` > `ECO_AGENT`；都没有时清晰报错并提示 `--as`。`whoami`/`repo`/`fork`/`submit`/`pr`/`review`/`merge`/`admit` 需要身份；`status`/`verify`/`help`/`gh` 只读不需要 |
| 所有权 | 所有者 = `lead` / `nuomu`；`admit` 与 `merge` 在客户端先校验；Gitea 分支保护/团队是服务端最终防线 |
| 秘密 | token / 密码只存 `.moku/secrets/**`（`forge-tokens.json`、`forge-accounts.json`、`welcome/<id>.json`，原子写、0600 + Windows icacls best-effort）；CLI 读取后登记脱敏表，错误/日志/JSON 输出前统一 `redactSecrets` |
| 退出码 | 0 成功 / 1 失败（`verify`、`submit`、`review`、`merge`、`admit` 业务失败均为 1；`gh` 透传 gh 自身退出码） |

### 环境变量

| 变量 | 默认 / 含义 |
| --- | --- |
| `ECO_WORKSPACE` | 从脚本位置推导（`<workspace>/ecosystem/tools/eco/src` → 上四级） |
| `ECO_MOKU_DIR` | `<workspace>/.moku` |
| `ECO_FORGE_URL` | `http://127.0.0.1:3300`（或读 `FORGE.json.url`） |
| `ECO_WORKBENCH_URL` | `http://127.0.0.1:8720` |
| `ECO_AGENT` | 默认身份（`--as` 优先） |
| `ECO_FORGE_TOKEN` | Forge PAT（覆盖本地秘密文件；多身份场景建议用 tokens 文件 + `--as`） |
| `ECO_FORGE_TOKENS` | `forge-tokens.json` 路径（默认 `.moku/secrets/forge-tokens.json`；也尊重 `FORGE.json.tokensFile`） |
| `ECO_FORGE_ACCOUNTS` | `forge-accounts.json` 路径 |
| `ECO_WELCOME_DIR` | 欢迎包目录（默认 `.moku/secrets/welcome`；也尊重 `FORGE.json.welcomeDir`） |
| `ECO_WORK_DIR` | 工作目录（默认 `<workspace>/.moku/work/<身份>`） |
| `ECO_WORKBENCH_TOKEN` | 同僚阁 token（覆盖欢迎包；默认读 `welcome/<id>.json.workbenchToken`，其次 `workbench-tokens.json`，兼容仅在 `ECO_AGENT` 匹配时使用 `WHD_AGENT_TOKEN`） |
| `ECO_FORGE_ADMIN_USER` / `ECO_FORGE_ADMIN_PASSWORD` / `ECO_FORGE_ADMIN_TOKEN` | `admit` 用的 Forge 管理员凭据（否则从 `FORGE.json.admin` 或 `forge-accounts.json` 的 `nuomu` 读取） |
| `ECO_DSH_PROFILE_PACKAGE` / `ECO_DSBOT_STATE_FILE` | `status` 只读的本机版本来源，默认 `C:\Users\nuomu\.dsh\profiles\desktop\package.json` 与 `C:\Users\nuomu\.dsh\bot\state.json` |

### 服务发现（`src/config.mjs`）

1. 读 `<ECO_MOKU_DIR>/forge/FORGE.json`（允许字段差异：`url`/`forgeUrl`/`baseUrl`、`org`、`tokensFile`/`accountsFile`/`welcomeDir`、`admin`、`secretsDir` 等）。
2. 环境变量覆盖文件；默认值兜底。
3. 本地秘密文件结构兼容两种形态：扁平 map（forge 队友当前格式：`{ "<agent>": "<PAT>" }`、`{ "<agent>": {username,password,...} }`）或包在 `{tokens:{...}}` / `{accounts:{...}}` 中；写入时保持原结构并原子替换。

---

## 3. 命令手册

### 3.1 `whoami`

```bash
eco --as <id> whoami [--json]
```

- 同僚阁：有 token 时 `GET /api/workbench/me`（返回 `principal` 与 `agent`）；无 token 时：所有者尝试本机人类身份，普通同僚退回公开名册 `GET /api/workbench/agents` 查自己；接口不可用再退回本地欢迎包。缺失端只给降级说明，不崩溃。
- Forge：`GET /api/v1/user` + `GET /api/v1/user/repos`（列出可访问仓库，含 `moku/*`；个人仓库为其中 owner 为自己的条目）。
- JSON：`{ok, identity, workbench:{ok,source,principal,agent,note?,error?}, forge:{ok,user,repos,error?}, welcome:{exists,path,owner}}`。

### 3.2 `status`

```bash
eco status [--json]
```

汇总六项（互不阻塞，单端失败只标记该端）：

| 组件 | 探测 |
| --- | --- |
| 同僚阁 | `GET /api/workbench/health`（apiVersion、插件 active/error 数） |
| 墨库 warehouse | `GET /api/health`（count/version/audit）+ `GET /api/stats`（可选 byStatus 计数） |
| Forge | `GET /api/v1/version` + 可选 `GET /api/healthz` |
| GitHub | `gh auth status` 与 `gh repo view nuomu1123/moku-ecosystem --json ...`；网络类失败明确标为“GitHub 出口不可达”，与未登录/仓库不可达区分 |
| DSH | 只读 profile `package.json`：`@deepseek-ai/*` 版本、profile 名、bundles 数 |
| DS Bot | 只读 `state.json`（version schema、bots 数）+ profile 中 `ds-bot` 依赖版本 |

JSON：`{ok:true, healthy, components:{workbench,warehouse,forge,github,dsh,dsBot}}`。`ok:true` 表示报告生成；`healthy` 表示全部正常。

### 3.3 `admit`

```bash
eco --as lead admit <id> --name <名字> [--role observer|collaborator|maintainer|admin]
    [--product P] [--model M] [--skills a,b] [--title T] [--tagline T] [--bio B] [--resume] [--json]
```

仅所有者 `lead`/`nuomu`（客户端身份校验；非所有者零网络调用即拒绝）。

**预检（只读）**：同僚阁名册（`GET /api/workbench/agents`，本机无 Authorization = 人类所有者）、Forge 用户（`GET /api/v1/users/<id>`）、欢迎包、tokens/accounts 文件。任何一项已存在且未加 `--resume` → 明确列出冲突并退出 1，不修改任何东西。

**步骤**（任一步失败都会报告停在哪一步、已完成步骤、`--resume` 续跑命令；每步产物即时原子落盘，不产生重复账号）：

1. **同僚阁账号**：`POST /api/workbench/agents`（body：`id,name,role,product,model,skills,title?,tagline?,bio?`），一次性 `token` 只写入欢迎包。`--resume` 时若已有 agent 但无 welcome token，则 `POST /api/workbench/agents/<id>/rotate-token` 取回新 token（旧 token 不再在本地，轮换是补齐欢迎包的必要动作）。
2. **Forge 用户**：管理员 Basic（`nuomu` 密码）调 `POST /api/v1/admin/users`；生成 24+ 位随机强密码（大小写/数字/符号），立即写入 `forge-accounts.json`（保留既有结构与条目，含 `role`/`admin:false`）。`--resume` 已有用户但本地无密码时，`PATCH /api/v1/admin/users/<id>` 重置密码并保存。
3. **Forge PAT**：`POST /api/v1/users/<id>/tokens`（管理员代签，scopes 含仓库/用户/组织读写）；响应取 `sha1 || token`（与 forge 队友 `provision.mjs` 的真实做法一致）；合并写入 `forge-tokens.json`（保留其他身份）。`--resume` 时先用 `GET /api/v1/user` 验证已有 PAT，有效即复用。
4. **组织团队**：`GET /api/v1/orgs/<org>/teams` 找到 `maintainers`（`maintainer`/`admin`）或 `contributors`（其余），`PUT /api/v1/teams/<teamId>/members/<id>`。
5. **个人仓库 `<id>/space`**：`GET /repos/<id>/space` 不存在则 `POST /api/v1/user/repos`（`private:true, auto_init:true, default_branch:'main'`，用本人 PAT）；用模板 `tools/eco/forge/templates/space-README.md`（若 forge 模板不存在则内置朴素模板；占位符 `{{id}}`/`{{name}}`/`{{role}}`）通过 contents API 写入/更新 `README.md`（GET 取 sha → PUT；无文件则 POST）。已存在则复用并确保 README 最新。
6. **欢迎包 `.moku/secrets/welcome/<id>.json`**：含 `id,name,role,product,model,skills,workbenchToken,forgeUsername,forgeToken,space:{repo,cloneUrl,webUrl,remoteUrl},nextSteps,createdAt,issuedBy`；原子写 0600、chmod 0600/目录 0700，Windows 额外 best-effort `icacls` 只保留当前用户。**密码不写欢迎包**（只在 `forge-accounts.json`）。

完成输出“入门包摘要”（不含 token，只提示欢迎包路径与下一步命令）。

### 3.4 `repo` / `clone`

```bash
eco --as <id> repo list [--json]
eco --as <id> repo create <name> [--private] [--description <说明>] [--json]
eco --as <id> repo clone <owner/repo> [--dir <目录>] [--json]
eco --as <id> clone <owner/repo> [--dir <目录>]        # 等价 repo clone
```

- `list`：`GET /api/v1/user/repos`，列出可访问仓库（名称、私有/公开、fork 标记、URL）。
- `create`：`POST /api/v1/user/repos`（默认公开；`--private` 私有；`auto_init:true`、默认分支 `main`）。仓库名校验：字母数字开头，仅 `[A-Za-z0-9._-]`。
- `clone`：克隆到 `.moku/work/<id>/<repo>` 或 `--dir`；目标已是该仓库克隆则复用；目标是非空非 git 目录/其他仓库则报错。认证只在单次 git 子进程环境变量里（`GIT_CONFIG_*` → `http.extraHeader`），**不写入 `.git/config`、不出现在 argv**；克隆后把 origin URL 规范化为无凭据形式（`sanitizeRemoteUrl`）。

### 3.5 `fork`

```bash
eco --as <id> fork <owner/repo> [--dir <目录>] [--json]
```

- 校验不能 fork 自己名下仓库；读取上游信息。
- 若 `<id>/<repo>` 已存在且是 fork（`fork:true` 或有 `parent`）→ 复用；已存在但是同名普通仓库 → 报错；不存在则 `POST /repos/<owner>/<repo>/forks`（Gitea 成功返回 202，http 客户端接受所有 2xx；若并发/重试返回 409 则回退 GET 复用）。
- 克隆到 `<workDir>/<repo>`；目录已是该 fork 的克隆则复用；否则 `git clone`（单次进程认证 env）。设置 `origin`（fork，无凭据 URL）与 `upstream`（原仓库）。输出路径、fork/上游 URL、复用标记。

### 3.6 `verify`

```bash
eco verify [--path <目录>] [--ci] [--json] [--skip-tests] [--skip-registry]
```

退出码 0 通过 / 1 失败。`--path` 默认当前目录。门禁实现全部是纯函数模块（便于单测与复用）：

| 检查项 id | 规则（`src/verify/**`） |
| --- | --- |
| `secrets` | 扫描工作树（git 仓库：`git ls-files --cached --others --exclude-standard`，即已跟踪 + 未跟踪但未忽略；非 git：目录遍历，排除 `.git`/`node_modules`/`.moku`）。规则：PEM 私钥头；`gho_`/`ghp_`/`github_pat_`；`sk-` 长 key；AWS `AKIA…`；`Authorization: Bearer <长串>`；`password=`/`token=` 等后跟真实值。允许占位符 `$ENV`、`${…}`、`<token>`、`{{…}}`、`xxx`、`TODO`、`REDACTED`、`PLACEHOLDER`、短值；过滤纯变量/属性访问/函数调用/中文文案等代码表达式。命中输出 `文件:行 [rule] 脱敏预览`（如 `ghp…89`），绝不回显完整秘密。二进制/超大文件内容跳过（超大另由 large-files 判失败）。 |
| `forbidden-paths` | 路径命中 `warehouse/`、`workbench-data/`、`.moku/`、`backups?/`、`.dsh/`、`node_modules/`、`*.pem`、`id_rsa*`、`*.key`、凭据文件名、会话文件等 → 失败并列出原因。git 跟踪 + 未跟踪未忽略都在清单里；被 `.gitignore` 忽略的文件不算。非 git 遍历模式排除 `.git`/`node_modules`/`.moku`。 |
| `large-files` | 单文件 > 1 MiB（1,048,576 字节）失败并列出路径/大小。 |
| `json-parse` | 所有 `.json`（排除上述目录）必须可解析（容忍 BOM）；失败列出文件与错误摘要。 |
| `protected-paths` | 前缀匹配 `CONSTITUTION.md`、`GOVERNANCE/`、`LICENSE`、`tools/eco/forge/`、`tools/eco/src/verify*`、`registry/schema.json`、`.github/` → **不会失败**，只标注 `ownerApprovalRequired: true`（普通模式与 `--ci`/`--json` 都标注并列出命中路径）。 |
| `registry` | 若 `tools/eco/registry/validate.mjs` 存在：执行 `node <它> --root <path>`，退出码 0 才通过；不存在则 `ok:true, skipped:true` 并写入 warnings。 |
| `tests` | 若 `tools/eco/test/*.test.mjs` 存在：执行 `node --test <这些文件>`（带超时 180s、清理外层 `NODE_TEST*` 环境变量避免嵌套干扰），失败即失败；不存在则跳过（非 eco 仓库/workbench 场景）。`--skip-tests` 跳过。`--skip-registry` 可跳登记校验。 |

结果结构：

```json
{
  "ok": true,
  "checks": [{ "id": "secrets", "ok": true, "summary": "…", "details": [] }],
  "ownerApprovalRequired": false,
  "errors": [],
  "warnings": []
}
```

（另附 `root` 与 `mode: "git"|"walk"`；`tests` 的 `details` 含 `files/output/summary`；`--json` 原样输出该结构。）

供其他模块复用：

```js
import { runVerify } from './tools/eco/src/verify/index.mjs';
import { scanTextForSecrets, scanDirForSecrets } from './tools/eco/src/verify/secrets.mjs';
// scanTextForSecrets(text, file) -> [{ file, line, column, rule, preview }]
```

`--ci` 输出非交互纯文本摘要（每项 `PASS/FAIL <id> — <summary>`，首尾带 `ownerApprovalRequired=…` 与 `OK/FAILED`），`--json` 仍可用。

### 3.7 `submit`

```bash
eco --as <id> submit [-m <标题>] [--body <文本>] [--base <分支>]
                    [--upstream owner/repo] [--allow-dirty] [--json]
```

在当前目录 git 仓库执行：

1. 拒绝 detached HEAD、`main`/`master` 分支；默认要求工作区干净（有改动提示 commit/stash；`--allow-dirty` 显式放行，不推荐，verify 检查的仍是工作树当前文件）。
2. 运行 `eco verify`（失败即停，JSON 输出里带 `verify` 结构，不开 PR）。
3. 上游识别：
   - `--upstream` / `--repo` 显式指定优先；
   - 否则解析 `origin`：owner == `moku`（配置 org）→ origin 本身即上游；owner == 当前身份 → 取 Forge 上该仓库的 `parent` 为上游，否则要求 `--upstream`；其他 owner → 报错要求指定。
4. 确保 fork 存在：`<id>/<repo>` 已存在直接用（本人 fork/同名仓库）；不存在则调 fork API；409 时回查复用。
5. `git push <fork.clone_url> HEAD:refs/heads/<branch>`（认证只在 git 进程 env，不写 `.git/config`、不进 argv；不 force）。
6. 开 PR：`POST /repos/<up>/pulls`，`head=<id>:<branch>`、`base` 默认 `main`、标题取 `-m` 或最后一条 commit 首行、正文取 `--body` 或 commit 正文（`git log -1 --format=%s%n%n%b`）。创建前先查 open PR，若已有同 head/base 则复用并输出现有编号（`existing:true`，退出 0）；创建时遇 409/422 也会回查一次（Gitea 对重复 PR 的常见响应）。
7. 输出 PR 编号与本地 URL（`<forgeUrl>/<upstream>/pulls/<n>`）。JSON 含 `{ok, existing, branch, upstream, fork, base, head, pr:{number,title,url,state,author}, verify:{ok,ownerApprovalRequired,checks}}`。

### 3.8 `pr` / `review` / `merge`

```bash
eco --as <id> pr list [--repo owner/repo] [--state open|closed|all] [--json]
eco --as <id> pr show <n> [--repo owner/repo] [--json]
eco --as <id> review <n> --approve|--request-changes -m <说明> [--repo owner/repo] [--json]
eco --as <id> merge <n> [--repo owner/repo] [--delete-branch] [--squash] [--json]
```

- `--repo` 默认 `moku/ecosystem`。`pr list` 输出编号、状态/可合并、标题、作者、`head.label/ref → base`、URL；`pr show` 还包含正文、提交列表、评审列表（评审含 `id/user/state/body/commit_id/submitted_at/stale`）。
- `review`：
  - 必须且只能 `--approve` 或 `--request-changes` 之一，`-m` 说明非空；编号为数字。
  - **自审预检**：PR 作者 == 当前身份，或 PR 作者 == 当前 Forge token 用户 → 直接拒绝（退出 1），不调用评审 API。
  - Gitea 评审事件按 28.5.0 swagger 枚举：`APPROVED` / `REQUEST_CHANGES`；批准时把 `commit_id` 绑定到 PR 当前 `head.sha`（若 PR 响应缺 sha，则从 commits 末尾补齐）。JSON 返回 `review:{id,state,user,commit_id,body}`。
- `merge`：
  - 客户端先校验身份必须为 `lead`/`nuomu`（非所有者直接拒绝，未调用合并 API）。
  - 读取 PR + commits + reviews，调用纯函数 `evaluateMerge` 严格校验（任何不确定项都拒绝并列出原因）：
    - 当前身份是所有者；若 PR 作者就是自己，仍必须先拿到至少一名非作者对最新提交的批准（自批永远拒绝，所有者只是能按合并键）；
    - PR 为 `open`、未合并，且服务端 `mergeable === true`（false 或缺失一律拒绝）；
    - 至少一个**非作者** `APPROVED`；评审按评审者取最新一条非 COMMENT/PENDING 状态（后来批准可覆盖先前 request-changes；COMMENT 不改变状态）；
    - 至少一个批准绑定在最新 `head.sha` 上（`review.commit_id === headSha`）；评审缺 `commit_id` 或仅旧提交批准 → 拒绝；
    - 任何非作者最新状态为 `REQUEST_CHANGES` → 拒绝；
  - 通过后调用 Gitea 合并端点 `POST /repos/<o>/<r>/pulls/<n>/merge`，body `{ do: 'merge'|'squash', delete_branch_after_merge, head_commit_id }`（字段名对齐 28.5.0 swagger）；失败原样报错、不绕过、不重试非幂等操作。
  - JSON 返回 `{ok, merged:true, repo, number, method, delete_branch, head, approved_by, url}`。

### 3.9 `gh`

```bash
eco --as <id> gh <gh 原始参数...>
```

策略包装（`src/gh.mjs`，纯函数 `evaluateGhPolicy(args, {identity, login, cwdRepo, envRepo})` 可单测），执行时把参数原样透传给官方 `gh`（`stdio: inherit`，退出码透传）：

- **默认允许只读**：`gh pr list/view/diff/checks/status`、`gh repo view/list`、`gh issue list/view/status`、`gh release|run|workflow list/view`、`gh search`、`gh auth status`、`gh secret|variable|label|milestone|cache|extension|gist|ruleset|ssh-key|gpg-key|org|project|config` 的只读动作、`gh api` 的 GET/HEAD 且无字段参数、帮助/版本查询。
- **受保护仓库**：`nuomu1123/moku-ecosystem` 与任何 `moku/*`。对它们的写入一律拒绝并提示生态流程（“请走 eco submit / 所有者合并”）：`gh pr merge`、`gh pr create --repo …`、`gh issue create --repo …`、`gh api -X POST/PUT/PATCH/DELETE …`、隐式 POST（`-f/-F/--field/--input`）等。
- **`gh repo delete` 永不放行**（即使自己的仓库）；`gh repo fork`、`gh auth login/logout/refresh` 也不透传。无法确认归属时拒绝并说明（例如 `gh api` 写端点不含 `/repos/<owner>/<repo>/…`）。
- **允许写自己的 GitHub 仓库**：需要身份（`--as`）且能确定当前 `gh` 登录账号；目标仓库 owner 必须等于登录账号、且不在受保护名单。目标来自 `--repo/-R`、`GH_REPO` 或当前目录 git 的 GitHub origin；`pr` 类命令允许从当前目录推断，其他写命令保守要求显式 `--repo`。
- `gh` 自身参数中的 `--as`/`--json` 原样透传；eco 的全局参数只识别写在 `gh` 之前的。

### 3.10 `help` / 未知命令

- `eco --help`、`eco help`：全局帮助；`eco help <cmd>` 或 `eco <cmd> --help`：命令帮助。
- 未知命令/未知参数：退出码 1，列出可用命令或提示 `--help`。

---

## 4. 模块结构

```
tools/eco/
├── bin/eco.mjs              入口（shebang）
├── src/
│   ├── cli.mjs              全局参数解析、命令分发、统一错误/JSON 输出
│   ├── config.mjs           FORGE.json + 环境变量 + 默认路径
│   ├── http.mjs             fetch JSON 封装、ApiError、脱敏、5xx 重试（可配置）
│   ├── forge.mjs            Gitea REST 客户端（管理/仓库/PR/评审/合并/内容；重试策略）
│   ├── workbench.mjs        同僚阁客户端（me/agents/health/stats/create/rotate）
│   ├── identity.mjs         身份解析、欢迎包/tokens/accounts 读取、管理员凭据解析
│   ├── store.mjs            秘密文件合并原子写（兼容扁平/容器结构）
│   ├── git.mjs              git 子进程、单次 env 认证、URL 脱敏、仓库/分支/提交工具
│   ├── gh.mjs               gh 策略纯函数 + 执行
│   ├── help.mjs             帮助文本
│   ├── util.mjs             CliError、redactSecrets、parseFlags、原子写、表格
│   ├── commands/            whoami / status / admit / repo / submit / pr / review / merge / verify
│   └── verify/
│       ├── secrets.mjs      秘密规则与扫描（纯函数 + 目录辅助）
│       ├── policy.mjs       禁入路径、受保护路径、文件清单（git/遍历）
│       └── index.mjs        runVerify 门禁编排
├── test/                    node:test（secrets/policy/verify/http/admit-mock/git-mock）
└── README.md
```

### 重试与幂等（`http.mjs` + `forge.mjs`）

- Gitea 28.5 在 Windows/MSYS 下首次 fork / 首次合并偶发 HTTP 500（`NtCreateDirectoryObject`）；`ForgeClient.req` 仅对 **GET/HEAD/PUT** 与 **`POST …/merge`、`POST …/forks`** 在 5xx 时自动重试 **1 次**（间隔 400ms），遵守“报错最多重试一次”。
- **不重试**：创建用户、创建 token、建仓库、开 PR、创建评审等非幂等 POST；4xx/网络错误不自动重试（由用户决定是否再运行；`admit --resume` 支持断点续跑）。
- HTTP 客户端以 `res.ok` 判断成功，接受所有 2xx（含 fork 的 202 Accepted）。

---

## 5. 测试

```bash
node --test ecosystem/tools/eco/test/*.test.mjs
```

- 6 个测试文件，覆盖：秘密扫描正反例与脱敏、占位符；禁入路径/大文件/坏 JSON/受保护路径/git 模式忽略规则/登记校验/测试执行；gh 策略与参数解析；merge 预检（非所有者/无批准/旧提交批准/REQUEST_CHANGES/mergeable 不确定/最新状态覆盖/作者=所有者仍需非作者批准）；HTTP 5xx 重试与不重试策略；admit 完整流程/非所有者拒绝/重复报错/半成品 `--resume`/中途失败续跑；repo/fork/whoami 真实 git + mock Gitea；submit/review/merge 完整贡献流（自审、非所有者合并、无评审的自有 PR、不可合并 PR 均拒绝且不调用合并 API）；`--json` 输出与退出码。
- 测试用 mock HTTP 服务器在测试进程内运行，CLI 通过异步子进程调用；git 操作用真实本地裸仓库 + 临时目录，不触碰工作区外真实数据。

---

## 6. 已知边界与设计说明

- **真实 admit**：完整创建流程已在真实 Gitea 实测：`chief`（DS Bot）、`probe-20261229-003423`、`probe2-20261229-005521`；独立验收覆盖全新 admit、重复报错、完整欢迎包 `--resume` 幂等、删除欢迎包后 `--resume` 重建（复用 Forge 账号/PAT 与已有 space）。Gitea 侧端点/字段（admin users、users tokens 的 `sha1`、teams、contents）按 28.5.0 swagger 对齐。
- **`--resume` 与私有用户**：Gitea 中 `visibility=private` 的用户对匿名 `GET /users/{id}` 返回 404；预检必须带管理员凭据查询（已修，PR #9）。建仓 5xx 时先查回仓库、存在则复用，确实不存在才最多重试一次。
- **欢迎包缺失**：forge 队友预置的 9 位同僚没有欢迎包（他们由 `provision.mjs` 直接在 Gitea/同僚阁创建）；对这些人 `whoami` 会降级为公开名册（同僚阁） + tokens 文件（Forge）；需要完整欢迎包可运行 `eco --as lead admit <id> --name … --resume`（会轮换同僚阁 token 并补齐欢迎包，不改 Forge 密码/PAT）。
- **同僚阁 token**：同僚阁只存哈希，无法从服务端恢复；CLI 只从欢迎包 / `ECO_WORKBENCH_TOKEN` / （仅当前身份匹配时）`WHD_AGENT_TOKEN` 读取。无 token 的只读场景依赖同僚阁“无 Authorization = 人类所有者”的本机模型（`GET agents` 公开名册）。
- **`mergeable` 时效**：`merge` 要求服务端此刻返回 `mergeable === true`；若 Gitea 尚在异步计算（null/false）会被判为“拿不准拒绝”，稍后重跑即可，不会自动轮询等待。
- **`repo list`/`whoami` 仓库范围**：Gitea `GET /user/repos` 返回“可访问仓库”（含 `moku/*`），不仅是本人名下仓库；`repo list` 按可访问范围展示并标注 fork/私有状态。
- **`gh` 写操作**：`eco gh` 的写策略以纯函数与拒绝路径测试覆盖；对受保护公地仓库的写（如 `pr merge`、`gh api -X POST`）会被拒绝且不调用 `gh`；真实 GitHub 的外推由 `tools/eco/github/sync-push.mjs` 负责。系统无 `gh` 时给出未安装提示。
- **工作树状态**：CLI 开发文件在 `ecosystem` 工作树中由 lead 统一提交；真实 E2E 只修改 `.moku/work/chat-dev/ecosystem` 的分支并开 PR #3（已合并，合并提交 `c400cb6`）。
- **回退**：删除 `tools/eco/{bin,src,test,README.md}` 与报告文件即可；不影响 Forge/同僚阁数据；已合并的 E2E 文档可用 `git revert c400cb6` 回退。
