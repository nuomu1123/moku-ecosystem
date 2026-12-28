# 墨库生态 · GitHub 桥（`tools/eco/github`）

把 GitHub 作为墨库生态的**公开投影 + 外部 PR 入口**接进来：本地 Forge 仍是协作真源，
GitHub `nuomu1123/moku-ecosystem` 只镜像 `ecosystem` 仓库内容；根工作区（含个人文档、`warehouse/`、
`workbench-data/`、`.moku/`）**绝不**推 GitHub。

概念与流程说明见 [docs/GITHUB.md](../../../docs/GITHUB.md)；实测证据见
[docs/evidence/github-01-report.md](../../../docs/evidence/github-01-report.md)。

## 文件一览

| 文件 | 作用 |
| --- | --- |
| `sync-push.mjs` | 把本地 `main` **快进**推到 GitHub `origin`（`--dry-run`、`--json`、`--status`） |
| `status.mjs` | 认证 / 公开仓可达性 / 本地 main 与 GitHub main 的 ahead-behind / 未同步提交 |
| `import-pr.mjs` | 把 GitHub 外部 PR 导入本地 Forge 走评审（建/复用 fork 分支与本地 PR，**不自动合并**） |
| `lib/common.mjs` | 参数解析、git/gh 调用、`GIT_CONFIG_*` 注入认证、Forge 配置/令牌读取、脱敏 |
| `lib/secrets.mjs` | 推送前扫描：新增行 + 提交信息秘密、禁入路径、>1 MiB 文件 |
| `lib/status-core.mjs` | 状态采集（供 `status.mjs` 与 `sync-push --status` 复用） |
| `test/github.test.mjs` | 自测（只用 Node 内置 + 本地 git，不访问 GitHub/Forge） |

配套：`.github/workflows/eco-verify.yml`（Actions 门禁）、`.github/PULL_REQUEST_TEMPLATE.md`、
`.github/ISSUE_TEMPLATE/*`。

## 前置条件

- Node ≥ 20（本机与 Actions 用 Node 24），git（本机 2.56），**零第三方 npm 依赖**。
- `gh` 官方 CLI 已安装并登录（`gh auth status`）；脚本用 `gh auth token` 取令牌，**不打印、不落盘**。
- `import-pr.mjs` 还需要本机 Forge（默认 `http://127.0.0.1:3300`，`gitea`）已部署：
  - `.moku/forge/FORGE.json`（`url`/`org`/`repos`/`tokensFile`）
  - `.moku/secrets/forge-tokens.json`（扁平 JSON `{ "<agentId>": "<pat>" }`，`lead` 账号的 PAT）
- 认证方式：令牌只通过子进程 `env` 的 `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_*`/`GIT_CONFIG_VALUE_*` 注入
  `http.extraHeader`（HTTP Basic），并把 `credential.helper` 清空；不写临时凭据文件、不进 argv、不进日志。

## 快速开始

```powershell
# 在 ecosystem 仓库根执行（或 node D:\dsh-workspace\ecosystem\tools\eco\github\...）

# 1) 看状态
node tools/eco/github/status.mjs

# 2) 同步前预演（只 fetch + 检查 + 扫描，不推送）
node tools/eco/github/sync-push.mjs --dry-run

# 3) 正式快进推送到 GitHub（仅干净工作树、仅 main、仅快进）
node tools/eco/github/sync-push.mjs

# 4) 导入 GitHub 外部 PR（先预演，再实跑）
node tools/eco/github/import-pr.mjs 12 --dry-run
node tools/eco/github/import-pr.mjs 12 --fork agent=lead
```

## `status.mjs`

```text
node tools/eco/github/status.mjs [--source <dir>] [--repo <owner/name>] [--no-fetch] [--json]
```

- 检查：`gh` 是否可用/已登录（账号、scopes 只做展示）、GitHub 仓库 API 可达性、`git ls-remote` 可达性
  （失败会重试一次）、`git fetch origin main`（失败重试一次）、本地 main 与 `origin/main` 的
  `ahead/behind`、未同步提交（最多列 20 条）、工作树是否干净。
- `ahead` = 本地有而 GitHub main 没有的提交数（未同步提交数）；`behind` = GitHub main 有而本地没有的提交数。
- 退出码：`0` 全部成功；`1` 任一项不可用（仍输出其余信息）；`2` 参数错误。
- `--no-fetch` 时使用上次的 `origin/main`，可能过期。

## `sync-push.mjs`

```text
node tools/eco/github/sync-push.mjs [--source <dir>] [--repo <owner/name>]
                                    [--dry-run] [--run-verify] [--status] [--json]
```

硬约束：

1. **仅干净工作树**（`git status --porcelain --untracked-files=all` 必须为空）且当前分支必须是 `main`。
2. 先 `git fetch origin`（显式 `+refs/heads/main:refs/remotes/origin/main`），仅当 `origin/main` 是本地
   `HEAD` 的祖先才推送（`git push origin refs/heads/main:refs/heads/main`，无任何 force 参数）。
3. **不提供 `--force` / `-f` / `--force-with-lease`**，传入即报错退出（退出码 2）；不绕过任何分支保护。
4. **推送前扫描** `origin/main..HEAD`：
   - 新增行与提交信息：内置规则（私钥块、`gho_`/`ghp_`/`github_pat_`、`sk-`、AWS、Slack、Google、
     `Bearer <值>`、`password=...`、URL 凭据）+ 若存在 `tools/eco/src/verify/secrets.mjs` 则叠加其
     `scanTextForSecrets` 导出函数；
   - 禁入路径：`warehouse/`、`workbench-data/`、`.moku/`、疑似凭据文件（`.env*`、`*.pem/key/p12/pfx`、
     `id_rsa` 等）；
   - 变更的 blob > 1 MiB；
   - 发现项只输出 `[规则] 文件:行`，**不回显秘密原文**。
5. 默认源：本脚本所在仓库根（通常 `D:\dsh-workspace\ecosystem`），可用 `--source` 指定其他克隆（测试用）。
6. `--run-verify` 可在推送前额外执行 `node tools/eco/bin/eco.mjs verify --ci`（非默认）。
7. 令牌来自 `gh auth token`（仅 origin 是 github.com 时需要）；推送后重新 fetch 确认远端 main 指向本地 HEAD。

退出码：`0` 已同步/已推送/dry-run 可推送；`1` 失败（dirty、扫描未通过、认证/网络、verify 失败等）；
`2` 参数错误；`3` 非快进（远端领先/分叉）或推送被拒（不会强推）。

`--json` 主要字段：`ok, dryRun, source, repo, remoteUrl, branch, localSha, remoteBefore, remoteAfter,
ahead, behind, upToDate, fastForward, pushed, confirmed, commits[], scan{scanners,changedFiles,findings,
forbidden,oversized,warnings}, verify, warnings, error?, code?`。

## `import-pr.mjs`

```text
node tools/eco/github/import-pr.mjs <githubPrNumber> [--fork <agent|agent=lead>] [--dry-run]
                                    [--method auto|fetch|patch] [--repo <owner/name>]
                                    [--workspace <dir>] [--forge-url <url>] [--org <org>]
                                    [--repo-name <name>] [--json]
```

流程：

1. `gh api repos/<repo>/pulls/<n>` 取元数据：作者、标题、正文、head repo/branch/sha、base、是否来自 fork、
   `mergeable`/`mergeable_state`、变更规模。`mergeable` 为 `null/unknown` 时 1.5s 后最多重查一次。
2. 仅接受 `open` PR；`mergeable=false` 或 `dirty` 时**直接失败**（退出码 3）并给出手动步骤，不导入。
3. 本地工作克隆：`<workspace>/.moku/work/<agent>/ecosystem`（默认 `agent=lead`，`--fork agent=lead` 或
   `--fork lead` 等价）；不存在则用该账号 PAT 从 Forge 克隆 `moku/ecosystem`。**不改动工作树**。
4. 取 PR head：优先
   `git fetch https://github.com/<repo>.git +refs/pull/<n>/head:refs/heads/upstream/pr-<n>`（失败重试一次）；
   `auto` 模式下若仍失败或首次失败，回退 `gh pr diff` + `git apply --cached` 到临时 index，再用
   `git commit-tree` 生成本地提交并更新 `refs/heads/upstream/pr-<n>`（工作树保持不动；补丁落盘到
   `<workspace>/.moku/tmp/github-pr-<n>.patch` 供人工查看）。
5. 确保 fork `<agent>/ecosystem` 存在：`GET` 404 时 `POST /api/v1/repos/moku/ecosystem/forks`（返回 202），
   最多轮询 20 次 × 0.5s。fork clone URL 用 `FORGE.json` 的 `url` 拼出（避免 Gitea 返回的 host 不可达）。
6. 推分支到 fork：先 `ls-remote` 读远端分支 SHA，再
   `git push --force-with-lease=refs/heads/upstream/pr-<n>:<远端SHA> <forkUrl> refs/heads/upstream/pr-<n>:refs/heads/upstream/pr-<n>`。
   **仅**对导入专用分支 `upstream/pr-<n>` 使用带 lease 的更新（作者强推后重新导入时可覆盖旧导入分支）；
   不会触碰 `main` 或受保护分支。
7. 在 `moku/ecosystem` 开/复用本地 PR：先列 `state=open` 的 PR，按 `head.ref` + `head.repo.owner.login`
   （或 `label === "<agent>:upstream/pr-<n>"`）匹配同 head 的 open PR，命中则复用（`action: "reused"`）；
   否则 `POST /pulls`（`head: "<agent>:upstream/pr-<n>"`，`base: main`，标题 `[GitHub #<n>] <原标题>`，
   正文含来源链接、原作者、原始描述、导入说明）。创建返回 409/422 时再列一次尝试复用。
8. **绝不自动合并**，不调用合并/评审端点。

退出码：`0` 成功/复用/dry-run；`1` 一般失败（Forge 未就绪、参数正确但环境不满足等）；`2` 参数错误；
`3` PR 冲突、无法 fetch/应用补丁（输出原因 + 手动步骤）。

`--json` 主要字段：`ok, dryRun, github{...}, local{workClone,cloned,branch,localSha,method,patchPath,baseSha},
fork{owner,fullName,url,created,branchPushed}, pr{action,number,url,title,state,base,head,autoMerged:false},
plan{...}(dry-run), warnings, error?`。

限制与注意：

- 只导入 open PR；draft 会导入并在正文标注；closed/merged PR 不导入。
- patch 回退会生成本地新提交（作者 `moku-github-import`），本地分支 SHA 与 GitHub PR head 不同，会有 warning；
  diff 无法干净应用（冲突/基准不一致）时退出码 3，补丁已保存并给手动步骤。
- 如果 `moku/ecosystem` 的 `main` 已包含 GitHub main 没有的提交（例如本地已合并其他 PR），`import-pr`
  仍可导入：它从 GitHub 拉 PR head / 基于本地 `origin/main` 生成分支，是否冲突以本地 `open PR` 的
  mergeable 为准（GitHub 上的 `mergeable` 只相对 GitHub base 计算）。
- 创建 fork 后如果 Gitea 尚未就绪返回 404，会轮询 10 秒；仍失败则报错退出。
- 如果 Forge 尚未就绪：先 `--dry-run`（只读探测 Forge 与否，仅需 gh）；实跑会明确报错并提示等待 Forge。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `ECO_WORKSPACE` | 覆盖工作区根（默认从本仓库向上找含 `.moku` 的目录） |
| `ECO_FORGE_URL` | 覆盖 `FORGE.json` 的 `url`（也可用 `--forge-url`） |
| `ECO_FORGE_TOKEN` | 覆盖令牌读取（默认读 `FORGE.json` 的 `tokensFile` 中 `<agent>` 键）；仅在受控环境临时使用 |

## 故障排查

| 现象 | 原因 / 处理 |
| --- | --- |
| `无法取得 GitHub 令牌` | 未安装 `gh` 或未登录：`gh auth login`；`gh auth status` 自查 |
| GitHub API 401/403 | 令牌被撤销/scope 不足/被限流：`gh auth status`、`gh api rate_limit` |
| `git fetch`/`git push` 超时或 `Connection was reset` | 特定服务出口不稳（`github.com:443` 的 git 传输 vs `api.github.com` 的 API 可能不同）；脚本对 fetch/ls-remote/fetch PR head 最多重试一次；仍失败则稍后再试或换网络。`import-pr` 在 auto 模式自动回退 patch（依赖 `gh api`/`gh pr diff`） |
| 退出码 3 `NON_FAST_FORWARD` | GitHub main 有本地没有的提交（或双方分叉）。不要 force：先由所有者把 GitHub 上的新提交合入/拉回本地 main，再 `sync-push` |
| 退出码 1 `DIRTY_WORKTREE` | 工作树有未提交/未跟踪文件：先提交或清理（检查 `git status --porcelain`） |
| 退出码 1 `SCAN_FAILED` | 扫描命中秘密/禁入路径/超大文件：按 `[规则] 文件:行` 修正并提交后再推；不会显示秘密原文 |
| 退出码 3 `PUSH_REJECTED` | fetch 后远端又有新提交或分支保护拒绝：重新运行会重新检查快进；不要加 `--force` |
| Forge 未就绪 / 连接失败 | 确认 `http://127.0.0.1:3300/api/v1/version` 可达、`.moku/forge/FORGE.json` 存在；见 [docs/GITHUB.md](../../../docs/GITHUB.md) |
| Forge 401/403 | `forge-tokens.json` 中该账号 PAT 无效/缺权限；向 forge 维护者确认（不打印令牌） |
| 本地 PR 无法创建（422） | 查看错误 message：可能 base 不存在、head 分支未推送、或同名 PR 冲突；脚本已尝试复用同 head 的 open PR |
| `eco verify --ci` 失败 | 在仓库根本地运行同样命令复现；Actions 日志里 `Run eco verify --ci` 步骤会给出具体检查项 |

## 自测

```powershell
node --test tools/eco/github/test/*.test.mjs
```

自测只用 Node 内置模块 + 本地临时 git 仓库（不访问 GitHub/Forge，不依赖 `gh`），覆盖：秘密扫描与占位符豁免、
禁入路径、diff 新增行行号、PR 元数据归一化、`gitAuthEnv` 不暴露明文、`scanRange`、`sync-push` 的快进/
幂等/dirty/非快进/`--force` 拒绝/秘密拦截，以及 `collectStatus` 在无 GitHub 环境下计算 ahead/behind。

> 注：`eco verify` 目前只运行 `tools/eco/test/*.test.mjs`（顶层 eco 测试目录），不会自动包含本目录的测试；
> 接入 CI 时可单独运行上面的命令（零额外依赖）。详见 `docs/GITHUB.md`。
