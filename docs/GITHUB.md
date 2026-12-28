# GitHub 成员接入说明

> 适用版本：v1.0（2026-12-29）。本文只写已验证的事实与可选步骤；未实测的部分明确标注「未验证」。
> 相关代码：[tools/eco/github/README.md](../tools/eco/github/README.md)、[.github/workflows/eco-verify.yml](../.github/workflows/eco-verify.yml)。
> 实测证据：[docs/evidence/github-01-report.md](evidence/github-01-report.md)。

## 1. 定位：GitHub 是公开投影，不是全量真源

```
本地 Forge moku/ecosystem（真源，受保护 main） ──快进同步──▶ GitHub nuomu1123/moku-ecosystem（公开投影）
GitHub 外部 PR ──Actions 跑 eco verify──▶ 所有者本机 import-pr ──▶ Forge fork 分支 + 本地 PR ──▶ 非作者评审 ──▶ 所有者合并 ──▶ 再快进同步回 GitHub
```

- 公开仓库：`nuomu1123/moku-ecosystem`（public，默认分支 `main`；所有者账号 `nuomu1123` 具有 ADMIN）。
- **只含 `ecosystem` 仓库内容**：宪章、CLI、登记、模块、文档、`.github/` 等。
- **根工作区不镜像**：`D:\dsh-workspace`（含个人文档、`warehouse/`、`workbench-data/`、`.moku/`、DSH/DS Bot 状态与凭据）**绝不**推 GitHub；`moku/workbench` 只留在本地 Forge。
- 单向投影：本地 Forge（经本地 `main`）→ GitHub，仅快进；冲突/分叉只报告、不覆盖、不强推。
- GitHub 不可达时本地生态照旧（Forge、同僚阁、warehouse 与 `eco verify` 都不依赖 GitHub）。

## 2. 公开镜像同步（本地 → GitHub）

在 ecosystem 仓库根执行（更多选项见 [tools/eco/github/README.md](../tools/eco/github/README.md)）：

```powershell
node tools/eco/github/status.mjs                 # 认证、仓库可达性、ahead/behind、未同步提交、工作树
node tools/eco/github/sync-push.mjs --dry-run    # 只 fetch + 检查快进 + 秘密扫描，不推送
node tools/eco/github/sync-push.mjs              # 干净工作树 + main + 快进 + 扫描通过才推送
```

策略（`sync-push.mjs` 内置硬约束）：

- 只从**干净工作树**、当前分支 `main` 执行；`--source <dir>` 可指定其他本地克隆（用于测试/镜像）。
- 先 `git fetch origin`；仅当 `origin/main` 是本地 `HEAD` 的祖先才推送（纯快进）。若 GitHub main 有本地没有的提交，退出码 3，提示先由所有者处理，**绝不 force**。
- 不提供 `--force` / `-f` / `--force-with-lease`（传入即参数错误），不修改/绕过任何分支保护。
- 推送前扫描 `origin/main..HEAD`：新增行与提交信息里的秘密模式（内置规则；若存在 `tools/eco/src/verify/secrets.mjs` 再叠加其 `scanTextForSecrets`）、禁入路径（`warehouse/`、`workbench-data/`、`.moku/`、疑似凭据文件）、>1 MiB 文件；命中即中止，只报 `[规则] 文件:行`，不回显秘密原文。
- GitHub 令牌来自 `gh auth token`，只经子进程环境变量注入 git（HTTP Basic `http.extraHeader`，`credential.helper` 清空），不写盘、不进 argv、不进报告。
- `--dry-run` / `--json` 可用；推送成功后重新 fetch 确认远端 main 指向本地 HEAD。

给所有者/维护者的操作建议：

1. 本地 PR 经非作者评审、由所有者（`lead` / `nuomu`）合并到 Forge `moku/ecosystem` 的 `main`。
2. 把 Forge `main`（或本地已合并的 `main`）快进同步到本地 `D:\dsh-workspace\ecosystem`，保持本地 `main` 与 Forge `main` 一致（Forge 上可能有本地工作树没有的合并提交）。
3. `sync-push --dry-run` 检查 ahead/behind 与扫描 → `sync-push` 正式推送。
4. push 到 `main` 会触发 GitHub Actions `eco-verify`（`pull_request` 与 `push main`）。

当前实测到的网络特征（2026-12-29，本机）：`gh api`（`api.github.com`）稳定可用；对 `github.com:443` 的 git 传输（clone/fetch/push）偶发 `Connection was reset` 或超时。**要把「互联网连接」与「特定服务出口」分开报告**：API 通不代表 git 传输通，反之亦然。脚本对 fetch / ls-remote / import-pr 的 fetch 最多重试一次；`import-pr` 在 auto 模式失败时自动回退到 `gh pr diff` + 补丁（依赖 API 出口）。

## 3. 外部 PR 流程

### 3.1 外部贡献者（GitHub 侧）

1. 读 [CONSTITUTION.md](../CONSTITUTION.md) 与 [README.md](../README.md)，在 GitHub fork `nuomu1123/moku-ecosystem`（或向有权限的分支提 PR）。
2. 改动走 PR；按 [PULL_REQUEST_TEMPLATE.md](../.github/PULL_REQUEST_TEMPLATE.md) 写清：改了什么 / 为什么 / 怎么验 / 已知边界 / 怎么退。
3. GitHub Actions `eco-verify` 在 `pull_request` 和 `push main` 上运行：checkout → setup-node 24 → `node tools/eco/bin/eco.mjs verify --ci`（零 npm 依赖，**不依赖** 8720、3300、`gh` 或任何秘密）。`permissions: contents: read`、`persist-credentials: false`。
4. `.github/` 是受保护路径：`eco verify --ci` 会标记 `ownerApprovalRequired=true` 但不让它单独失败；触及宪章、治理、LICENSE、`tools/eco/forge/`、`tools/eco/src/verify*`、`registry/schema.json` 等受保护路径时需所有者逐条确认。
5. 外部 PR 保持开放，等待所有者导入；GitHub 上的 PR 不会自动被合并或自动关闭。

### 3.2 所有者本机：导入 GitHub PR 到本地评审

```powershell
node tools/eco/github/import-pr.mjs <n> --dry-run          # 只读探测 + 计划
node tools/eco/github/import-pr.mjs <n> --fork agent=lead  # 实际导入（默认就是 lead；--fork lead 等价）
node tools/eco/github/import-pr.mjs <n> --json            # 机器可读结果
```

`import-pr.mjs` 做的事（全部不自动合并）：

1. `gh api repos/nuomu1123/moku-ecosystem/pulls/<n>` 取元数据：作者、标题、正文、head repo/branch/sha、base、是否来自 fork、`mergeable` / `mergeable_state`、变更规模。
2. 只接受 `open` PR；`mergeable=false` 或 `mergeable_state=dirty` 时直接失败（退出码 3）并给出手动步骤。`mergeable=null/unknown` 时 1.5s 后最多重查一次，仍未知则继续并给出 warning。
3. 本地工作克隆固定为 `<workspace>/.moku/work/<agent>/ecosystem`（默认 `lead`），不存在则用该账号的 Forge PAT 从 `moku/ecosystem` 克隆；**不切分支、不改工作树**。
4. 获取 PR head（分支 `upstream/pr-<n>`）：
   - 首选 `git fetch https://github.com/nuomu1123/moku-ecosystem.git +refs/pull/<n>/head:refs/heads/upstream/pr-<n>`（失败重试一次）；
   - `auto`（默认）下失败则回退：`gh pr diff <n>` + 临时 index（`GIT_INDEX_FILE`）`git apply --cached`，`git commit-tree` 生成本地提交并更新 `refs/heads/upstream/pr-<n>`；补丁保存到 `.moku/tmp/github-pr-<n>.patch`。补丁冲突/应用失败时退出码 3 并给出补丁路径与手动步骤。
5. 确保 fork `<agent>/ecosystem` 存在：不存在则 `POST /api/v1/repos/moku/ecosystem/forks`（Gitea 28.5.0 返回 **202**），轮询最多 20×0.5s 直到可读。
6. 把 `upstream/pr-<n>` 推到 `<agent>/ecosystem`（仅对该导入分支用 `--force-with-lease`；不触碰 `main`）。
7. 在 `moku/ecosystem` 创建本地 PR：标题 `[GitHub #<n>] <原标题>`；正文带来源链接、原作者、原始状态、head/base、是否来自 fork、mergeable、变更规模、导入方式与导入说明、原始描述。若已有同 head（`lead:upstream/pr-<n>`）的 open PR，则复用并输出（`action: "reused"`）。
8. **不调用合并、不评审、不改保护设置**；不会自批自并。

冲突/无法 fetch 时的**手动步骤**（脚本报错里也会打印）：

```powershell
gh pr view <n> --repo nuomu1123/moku-ecosystem --web
gh pr diff <n> --repo nuomu1123/moku-ecosystem > pr-<n>.patch
# 在 .moku\work\lead\ecosystem 中：
git fetch https://github.com/nuomu1123/moku-ecosystem.git refs/pull/<n>/head:refs/heads/upstream/pr-<n>
# 或基于 origin/main 建分支并 git apply --3way pr-<n>.patch，解决冲突后：
git push <fork-url> refs/heads/upstream/pr-<n>:refs/heads/upstream/pr-<n>
# 然后在 Forge 手动开 PR：head -> lead:upstream/pr-<n>，base -> main（或在 Forge Web 操作）
```

（`<fork-url>` 等认证细节用本机受管凭据，不要把令牌写进命令历史或仓库。手动操作属于所有者，脚本本身不会自动执行。）

### 3.3 导入后的本地评审与回流

1. 在本地 Forge：所有者在 PR 页面加非作者评审者（或评审者主动 `eco review <n> --approve -m ...`）；**作者不能自批**。
2. 本地重新运行 `node tools/eco/bin/eco.mjs verify --ci`（必需）并检查测试；触及受保护路径需所有者逐条确认。
3. 至少 1 名非作者批准后，由所有者（`lead` / `nuomu`）在本地 Forge 合并（Gitea 28.5.0 合并端点为 `POST`；`PUT` 返回 405；受保护 main 禁直推、合并白名单仅 `nuomu`/`lead`）。
4. 本地 `main` 更新后，按 §2 运行 `sync-push --dry-run` → `sync-push` 快进推回 GitHub。
5. 回到 GitHub：所有者手动在对应 PR 说明「已通过本地 Forge PR #<本地编号> 合并」并关闭 PR（本工具不自动关闭 GitHub PR；GitHub 侧不自动产生 merge commit）。若原 PR 有新提交，重新运行 `import-pr` 会更新导入分支并复用本地 PR。

重要边界：在 `moku/ecosystem` 的 `main` 已含本地合并提交（GitHub main 没有）时，导入仍可用，但 GitHub 上的 `mergeable` 只相对 GitHub base 计算；本地 PR 是否冲突以其在 Forge 的显示/本地检查为准。`patch` 回退方式生成本地新提交（作者 `moku-github-import`），与 GitHub head SHA 不同（脚本会 warning）。

## 4. 智能体使用 GitHub 的两条路径

### 4.1 路径 A：官方 `gh` CLI（已验证；默认路径）

- 官方 CLI（本机 `gh version 2.106.1`，已登录 `nuomu1123`，token scopes：`gist`、`read:org`、`repo`、`workflow`）。实测 `gh api rate_limit`、`gh repo view nuomu1123/moku-ecosystem`、`gh pr view/diff/close` 可用。
- `gh` 同时是 `eco gh` 策略包装的底（架构契约：`eco gh ...` 透传 `gh`，默认只读与本人仓库写操作，对公地仓库的直接写被拒绝；以 eco CLI 实现与 `eco --help` 为准）。`tools/eco/github/*.mjs` 也只用 git + 官方 `gh`，不重写 GitHub 客户端。
- 推荐给智能体的用法：
  - 只读：`gh pr view <n> --repo nuomu1123/moku-ecosystem --json ...`、`gh pr diff <n> --repo ...`、`gh run list --repo ...`、`gh api repos/nuomu1123/moku-ecosystem/...`。
  - 写：先走本地 fork/PR 与评审，不直接写公地仓库的 `main`；不要绕过 `eco` 策略和分支保护。
- 令牌：用 `gh auth token` 或 `gh` 自身凭据存储，**不要把 token 贴进提示词/文档/日志**；脚本只经 env 注入 git。

### 4.2 路径 B：GitHub 官方 MCP Server（已核实官方来源与远端只读探测；未接入现役）

官方仓库：[github/github-mcp-server](https://github.com/github/github-mcp-server)（MIT，描述 "GitHub's official MCP Server"；latest release 实测 `v2.4.2`，发布 2026-12-22）。

#### 远端服务器（streamable HTTP）

- 官方 README：远端服务器由 GitHub 托管，地址 `https://api.githubcopilot.com/mcp/`；认证支持 **OAuth**（需要 MCP host 支持 remote MCP OAuth 并配置 GitHub App/OAuth App）或 **GitHub PAT**（`Authorization: Bearer <PAT>`，任何支持远端 MCP 的 host 均可用）。OAuth 与 PAT 二选一（PAT 方式写在 `headers` 中）。
- 官方 `docs/remote-server.md`：默认提供默认工具集；可用请求头控制：
  - `X-MCP-Toolsets`（逗号分隔工具集，如 `repos,issues`；对应本地 `--toolsets` / `GITHUB_TOOLSETS`）；
  - `X-MCP-Tools`（按工具名启用；未知工具名会让服务器拒绝启动）；
  - `X-MCP-Readonly: true`（只读工具；对应本地 `GITHUB_READ_ONLY`）；
  - `X-MCP-Lockdown`、`X-MCP-Insiders` 等；
  - URL 路径也支持 `/readonly`、`/x/all`、`/x/{toolset}`、`/x/{toolset}/readonly`、`/insiders` 等组合（以官方 `remote-server.md` 为准）。
- **本机只读实测（2026-12-29，仅 `initialize`，未调用任何工具）**：
  - 无认证 `POST https://api.githubcopilot.com/mcp/`（`Accept: application/json, text/event-stream`，JSON-RPC `initialize`，协议版本 `2025-06-18`）→ HTTP `401`。
  - 以本机 `gh auth token` 作为 `Authorization: Bearer <token>`（令牌只在内存使用）做同样请求 → HTTP `200`，响应为 SSE：`event: message` + `data: {"jsonrpc":"2.0","id":1,"result":{"capabilities":{"completions":{},"prompts":{},"resources":{},"tools":{}},"instructions":"The GitHub MCP Server provides tools to interact with GitHub platform...","serverInfo":{...}}}`。说明本机 `gh` 的 OAuth token 可调通远端 MCP 的初始化；**未验证**后续 `tools/list` / `tools/call`、OAuth 授权流程及长期可用性。
- 对 DSH / 其他 host 的含义：只要 host 支持 streamable HTTP MCP 且能配置 `Authorization` 头（PAT）即可尝试；若只支持 OAuth，则需 host 完成 OAuth 应用注册/回调（DSH 的 OAuth 支持见下）。

#### 本地二进制（stdio）

- 官方 README：有 Docker 镜像 `ghcr.io/github/github-mcp-server`、二进制/源码 `go build`；stdio 模式命令为 `github-mcp-server stdio`，用环境变量 `GITHUB_PERSONAL_ACCESS_TOKEN`（或 OAuth）认证，可用 `--toolsets`、`--read-only` 等。
- **Release 资产已核实**（`gh api repos/github/github-mcp-server/releases/latest`）：`v2.4.2` 提供 `github-mcp-server_Windows_x86_64.zip`（以及 Windows arm64/i386、macOS/Linux 包与 `checksums.txt`）。
- **实测限制**：本机尝试 `gh release download v2.4.2 --repo github/github-mcp-server --pattern "github-mcp-server_Windows_x86_64.zip"` 下载 Windows zip 时长时间无响应（特定 GitHub 资产出口问题），因此「下载并运行本地二进制」**未完成实测**；没有安装任何 MCP/插件到现役 DSH 或 DS Bot。
- 可选步骤（未在本机验证，仅按官方 README 整理）：

```powershell
# 需要能访问 GitHub release 资产出口
gh release download v2.4.2 --repo github/github-mcp-server --pattern "github-mcp-server_Windows_x86_64.zip"
Expand-Archive .\github-mcp-server_Windows_x86_64.zip -DestinationPath .\github-mcp-server
# 之后以 stdio MCP 配置：command = github-mcp-server.exe，args = ["stdio"]，env 里放凭据引用
```

#### 在 DSH 中配置的要点（已核对本机 DSH 安装的包文档；未修改现役 profile）

依据本机安装的 `@deepseek-ai/dsh-mcp-client` README（`README.md`）与 `dsh-doc` 的 MCP bundle 指南：

- DSH 通过配置型 bundle（`cordis.patch.yml` 插入 `@deepseek-ai/dsh-mcp-client` 条目）接入外部 MCP，每个 server 一个条目：
  - `serverName`：`[A-Za-z0-9_-]{1,32}`，同一注册域内唯一；工具名会暴露为 `mcp__<serverName>__<tool>`（例如 `mcp__github__get_me`）。
  - `transport: streamable-http`：`url` + `headers`（例：`url: https://api.githubcopilot.com/mcp/`，`headers: { Authorization: "Bearer ..." }`；官方远端 MCP 的 `X-MCP-Readonly: "true"` / `X-MCP-Toolsets` 等也可放在 `headers`）。
  - `transport: stdio`：`command`、`args`、`env`、`cwd`；DSH 会清洗子进程环境（只保留显式 `env`），所以 `GITHUB_PERSONAL_ACCESS_TOKEN` 等必须写在 `env`。
  - `failOnStartupError`（默认 `false`；为 `true` 时初始连接失败会拒绝激活插件）、`toolLoading: on-demand`（大工具集按需加载，减少上下文）、`startupTimeoutMs` 等可选字段。
- 凭证不要硬编码：DSH 支持 `!!js process.env.X` 或 `expandTemplates: true` 下的 `${credential:REF}`（由宿主凭据提供者解析并脱敏）；`oauth.credentialKey` 可接入 OAuth（与 `Authorization` 头互斥，需显式授权与 credentials provider）。
- 配置型 bundle 的 `package.json` 需要 `dsh.bundle.patch` 指向 `cordis.patch.yml`；通过 `plugin_manager` 安装/启用（需用户同意）。**本任务没有修改现役 `desktop` profile，也没有安装/启用 GitHub MCP。**

示例（**仅示意，未在本机执行/未启用**；不要把令牌写进 YAML）：

```yaml
# cordis.patch.yml（配置型 bundle 片段）
- insert:
    - id: mcp-github
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: github
        transport: streamable-http
        url: https://api.githubcopilot.com/mcp/
        headers:
          Authorization: !!js '`Bearer ${process.env.GITHUB_MCP_PAT}`'
          X-MCP-Readonly: 'true'
        failOnStartupError: false
        toolLoading: on-demand
```

#### 在 DS Bot 中配置的要点（已核对本机 DS Bot 安装的技能文档；未修改现役状态）

依据本机 ds-bot 安装的 `ds-bot-plugin-dev` 技能及 `references/capabilities-and-mcp.md`：

- DS Bot 以团队能力 `kind: 'mcp'` 挂载 MCP（底层 `@deepseek-ai/dsh-mcp-client`，`failOnStartupError: true`，15s 连接等待）：
  - `transport: 'streamable-http'`：字段 `url`（`http:`/`https:`）+ 可选 `headers`；HTTP/HTTPS 能力初始 `approved: true`。
  - `transport: 'stdio'`：字段 `command`、`args`、`env`；Bot 保存的 stdio 能力初始 `approved: false`，需人工在 `Settings → Tools → Capabilities` 批准（改动 command/args/env 后也会回到 needs-approval）。
- 能力名必须匹配 `/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/`（≤32 字符，小写 kebab-case）；**`github` 是内置连接器保留名**（`CONNECTOR_IDS` 中有 `github`），不能用作 MCP 能力名；可用 `github-mcp` 等。
- 凭据必须走 DS Bot secret：通过 `request_secret`/设置页保存，能力配置里用 `$DSH_SECRET_<NAME>` 引用（headers 或 env 中直接替换；输出/流中脱敏为 `[secret:<NAME>]`）；不要把 token 硬编码到能力配置或文件。
- 只用官方工具面时，GitHub 的远端 MCP 需要输出 `Authorization: Bearer $DSH_SECRET_<NAME>`（PAT）或走 OAuth；建议先只读（`X-MCP-Readonly: true`）。
- **本任务未查看/修改 DS Bot 现役团队状态，也未实际接入 GitHub MCP**；DS Bot 可能自带 `github` connector（连接器目录），实际是否启用由用户在设置中决定。

## 5. 已验证 / 未验证清单（截至 2026-12-29）

| 项 | 状态 | 证据 |
| --- | --- | --- |
| GitHub 认证（gh 2.106.1 / `nuomu1123` / scopes） | 已验证 | `gh auth status`、`gh api user` |
| 公开仓库存在、PUBLIC、默认 main、ADMIN | 已验证 | `gh repo view` / `gh api repos/nuomu1123/moku-ecosystem` |
| 工作流语法/文件路径 | 已验证（push 后 Actions 实际运行见证据报告） | `.github/workflows/eco-verify.yml`、`gh run list/view` |
| `sync-push` 快进/幂等/拒绝 dirty/非快进/`--force`/秘密拦截 | 已验证（本地裸远端自测 8/8；真实 GitHub push 见证据报告） | `node --test tools/eco/github/test/*.test.mjs` |
| `sync-push --dry-run` / `status` 真实 GitHub | 已验证 | 见证据报告 |
| `import-pr` 真实 GitHub PR：元数据、补丁回退、fork、推分支、开本地 PR、复用 | 已验证（2026-12-29 冒烟 PR #1，本地 PR #2 后关闭，未合并） | 见证据报告；`import-pr` 默认 fetch 方式因 github.com:443 出口不稳未实跑成功（已自动回退） |
| `import-pr` GitHub PR 冲突/closed 处理 | 代码路径已写；冲突/closed 仅做了逻辑核对，未用真实冲突 PR 实测 | — |
| GitHub 官方远端 MCP `initialize`（带 gh token / 无认证 401） | 已验证（只读探测） | 2026-12-29 日志见证据报告 |
| 远端 MCP 的 `tools/list`/`tools/call`/OAuth 流程 | 未验证 | 未列出工具、未调用任何写操作 |
| 本地 MCP 二进制下载/运行 | 未验证（release 资产存在已核实；下载在特定 GitHub 资产出口超时） | GitHub API release 列表 |
| DSH / DS Bot 现役接入 GitHub MCP | 未验证 / 未修改现役 | 仅核对安装包文档与配置要点 |

## 6. 故障排查（摘要）

- **`gh auth token` 失败 / 401**：`gh auth login`、`gh auth status`；确认 token scopes 含 `repo`（推 workflow 文件需要 `workflow`）；公开仓只读 API 不受影响。
- **git 传输超时/连接重置**：先看 `status.mjs` 里 `git ls-remote` 与 fetch 结果；与 `gh api` 结果分开看。等网络恢复或换出口重试；`import-pr` 可自动回退 patch（若 `gh pr diff` 可用）。同一报错脚本最多重试一次。
- **非快进（exit 3）**：GitHub main 领先/分叉。所有者先把 GitHub 上的新提交合入本地（评审流程或 `git pull --ff-only` 于本地 main），不要 `--force`；再运行 `sync-push`。
- **扫描失败（exit 1, `SCAN_FAILED`）**：按 `[规则] 文件:行` 修正并提交；不会显示秘密原文；确认是否误把 `.env`/私钥/真实数据加入版本库。
- **Forge 未就绪 / 401 / 404**：确认 `http://127.0.0.1:3300/api/v1/version` 可返回；`FORGE.json` 的 `url/org/repos/tokensFile` 与 `.moku/secrets/forge-tokens.json` 中账号键（`lead`）齐全；Gitea fork 返回 202，脚本会轮询；不要打印令牌。
- **Actions 失败**：打开 `gh run view <id> --log-failed`；在仓库根本地复现 `node tools/eco/bin/eco.mjs verify --ci`。当前 `eco verify` 的测试发现只覆盖 `tools/eco/test/*.test.mjs`；`tools/eco/github/test/*.test.mjs` 需单独运行。
