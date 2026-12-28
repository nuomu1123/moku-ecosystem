# GitHub 接入实测报告（github-01）

- 日期：2026-12-29（Asia/Shanghai）
- 环境：Windows；Node `v24.22.2`；git `2.56.1.windows.2`；`gh` `2.106.1`；本地 Forge Gitea `28.5.0`（`http://127.0.0.1:3300`）
- 公开仓库：<https://github.com/nuomu1123/moku-ecosystem>（PUBLIC；默认分支 `main`）
- 本文只记录实际运行过的命令/结果；所有令牌均未写入文件、命令行参数日志或本报告。

## 1. 交付物

| 路径 | 内容 |
| --- | --- |
| `.github/workflows/eco-verify.yml` | GitHub Actions：`pull_request`、`push main`、`workflow_dispatch`；checkout（fetch-depth 0）→ setup-node 24 → `node tools/eco/bin/eco.mjs verify --ci`；`permissions: contents: read`、`persist-credentials: false` |
| `.github/PULL_REQUEST_TEMPLATE.md` | 改了什么 / 为什么 / 怎么验 / 已知边界与怎么退 / 底线与评审自查 |
| `.github/ISSUE_TEMPLATE/{bug_report,feature_request,config}.yml` | 问题报告、改进提案、空白 Issue 开关 |
| `tools/eco/github/sync-push.mjs` | 本地 main → GitHub 快进同步（干净工作树、仅 main、仅快进、无 force、推送前秘密/禁入路径/>1MiB 扫描、`--dry-run`、`--json`、`--status`、`--run-verify`） |
| `tools/eco/github/status.mjs` | GitHub 认证、公开仓 API/git 可达性、ahead/behind、未同步提交、工作树状态（`--json`、`--no-fetch`） |
| `tools/eco/github/import-pr.mjs` | GitHub 外部 PR → 本地 Forge：gh 元数据、fetch PR head（失败回退 patch）、建/复用 fork、推 `upstream/pr-<n>`、开/复用本地 PR；不自动合并；`--dry-run`、`--fork <agent|agent=lead>`、`--json`、`--method` |
| `tools/eco/github/lib/{common,secrets,status-core}.mjs` | 公共工具（参数、git/gh、env 注入认证、脱敏）、扫描与禁入检查、状态采集 |
| `tools/eco/github/test/github.test.mjs` | 自测（Node 内置 + 本地临时 git 仓库，不访问 GitHub/Forge） |
| `tools/eco/github/README.md` | 使用手册（命令、策略、限制、故障排查） |
| `docs/GITHUB.md` | GitHub 成员接入说明（同步方向、外部 PR 流程、gh / 官方 MCP 两条路径） |
| `docs/evidence/github-01-report.md` | 本报告 |

## 2. 认证与仓库事实

- `gh auth status`：已登录 `github.com` 账号 `nuomu1123`（keyring），git 协议 https，token scopes：`gist, read:org, repo, workflow`。
- `gh repo view nuomu1123/moku-ecosystem`：`PUBLIC`，`defaultBranchRef.name=main`，`viewerPermission=ADMIN`，URL `https://github.com/nuomu1123/moku-ecosystem`。
- 首次 `gh api rate_limit`：limit 5000，remaining 4940，used 60；`gh api`（api.github.com）持续可用；`gh api user` 返回 `nuomu1123`。
- GitHub main 在本轮开始时为 `ee9f7cd63d5913af8fc822a049b94b854f901586`（`ee9f7cd`），本地 ecosystem main 为 `6e72100`（含 Forge 合并提交 `f39114c docs: forge e2e 权限实测记录`），`origin/main` 是 `HEAD` 的祖先（ahead 2 / behind 0，可快进）。
- 本地 Forge（实读 `FORGE.json`）：`url=http://127.0.0.1:3300`，`org=moku`，`repos.ecosystem="moku/ecosystem"`（脚本兼容全名，取最后一段作为仓库名），`tokensFile=D:\dsh-workspace\.moku\secrets\forge-tokens.json`，令牌文件是顶层扁平 `{ "<agentId>": "<pat>" }`（`lead` 键）。
- Forge 侧实测（不打印令牌）：`GET /api/v1/version` → 200 `{"version":"28.5.0"}`；用 `lead` PAT `GET /api/v1/user` → `lead`；`GET /api/v1/repos/moku/ecosystem` → `default_branch=main`；测试前 `lead/ecosystem` 返回 404（由 `import-pr` 首次创建）。

## 3. 门禁与工作流校验

- 在工作树（含本轮全部交付文件与队友产出）运行 `node tools/eco/bin/eco.mjs verify --ci`（退出码 0）：
  - `PASS secrets — 未发现疑似秘密（扫描 117 个文件）`
  - `PASS forbidden-paths`、`PASS large-files`
  - `PASS json-parse — 34 个 JSON 文件均可解析`
  - `PASS protected-paths — 命中 25 个受保护路径，需所有者批准（ownerApprovalRequired=true）`
  - `PASS registry — 登记校验通过`
  - `PASS tests — node --test 通过（6 个文件，tests=34 pass=34 fail=0）`
  - `[eco verify] OK`
- 完整 `node tools/eco/bin/eco.mjs verify`（无 `--ci`）同样 `结果：通过`；受保护路径列表包含 `.github/**`（只标记 ownerApprovalRequired，不失败），符合 eco-cli 的接口说明。
- 用本机 PyYAML 解析 4 个 YAML（workflow + 3 个 Issue 模板）均成功（`eco-verify.yml` 顶层键 name/on/permissions/concurrency/jobs）。
- 用 `tools/eco/src/verify/secrets.mjs#scanTextForSecrets` 与自带的 `scanText` 双重扫描本轮 14 个新文件：0 命中。
- 自测：`node --test tools/eco/github/test/github.test.mjs` → 8 tests / 8 pass / 0 fail。覆盖：秘密识别与占位符豁免、禁入路径、diff 新增行行号、PR 元数据归一化与 `--fork agent=lead` 解析、`gitAuthEnv` 不含明文令牌、`scanRange`（新增行/提交信息/禁入路径/超大文件）、`sync-push`（本地裸远端：快进推送、幂等、dirty 拒绝、非快进退出码 3 不强推、`--force` 拒绝退出码 2、含秘密提交被拦截）、`collectStatus`（无 GitHub 环境计算 ahead/behind）。
- 注：`eco verify` 当前只发现并运行 `tools/eco/test/*.test.mjs`（顶层），不会自动运行 `tools/eco/github/test/*.test.mjs`；这是 eco-cli 现有实现，本轮未改其文件，自测通过上面的命令单独运行。

## 4. sync-push / status 实测

- `status.mjs --source D:\dsh-workspace\ecosystem`：认证 ✓ `nuomu1123` / scopes 完整；`gh API` 可达（public，默认分支 main）；`git ls-remote` 首测一次 `Connection was reset`，重试一次后 ✓；手动再次运行输出 ahead/behind 与工作树（工作树因队友未提交文件显示不干净，属预期）。
- 真实 GitHub 认证与快进权限验证（不修改远端）：用 `lib/common.mjs#gitAuthEnv` + `gh auth token`（仅在内存 env）对 `origin` 执行 `git push --dry-run origin refs/heads/main:refs/heads/main`：
  - `ok=true status=0`
  - stderr：`To https://github.com/nuomu1123/moku-ecosystem.git |    ee9f7cd..6e72100  main -> main`
  - 说明：令牌 env 注入方式可用、`github.com` push 出口可用、本地 main 对 GitHub main 为快进；`--dry-run` 未写入远端。
- 在干净的 `.moku/work/github/ecosystem` 测试克隆中验证过 `status.mjs --json` 的结构（`ok/source/branch/repo/remoteUrl/auth/repoInfo/transport/remoteMainSha/local/fetch/fastForwardPossible/errors`）。
- 真实 `sync-push` 推送与 GitHub Actions 结果见第 7 节。

## 5. import-pr 真实冒烟（GitHub PR #1 → 本地 Forge PR #2）

- 测试 PR（由脚本创建、测试后关闭并删除分支）：<https://github.com/nuomu1123/moku-ecosystem/pull/1>
  - 作者 `nuomu1123`；标题 `test: GitHub PR 导入冒烟（可关闭）`；分支 `smoke/github-import-1798474525433`；head SHA `3961ad4eda82d425308772c618f88e226d8264e7`；base `main`；同仓 PR（`isFork=false`）；`mergeable=true / clean`；变更 1 文件 +1/-0；正文含验证说明。
- `import-pr.mjs 1 --dry-run --fork agent=lead`（退出码 0）：正确归一化元数据；读取到 Forge 可达；计划显示 `D:\dsh-workspace\.moku\work\lead\ecosystem`（将克隆）→ 分支 `upstream/pr-1` → `lead/ecosystem`（将创建）→ 开本地 PR；未写任何状态（dry-run 后 `lead/ecosystem` 仍为 404）。
- `import-pr.mjs 1 --fork agent=lead` 首次实跑（退出码 0）：
  - `gh api` 获取元数据成功；
  - 直接 `git fetch https://github.com/nuomu1123/moku-ecosystem.git +refs/pull/1/head:refs/heads/upstream/pr-1` 失败：`RPC failed; curl 56 Recv failure: Connection was reset`（含一次重试仍失败）→ 自动回退 `gh pr diff` + 临时 index `git apply --cached` + `git commit-tree`；
  - 工作克隆 `D:\dsh-workspace\.moku\work\lead\ecosystem` 由 `lead` PAT 从 `moku/ecosystem` 克隆创建（main 在 `6e72100`）；
  - fork `lead/ecosystem` 由 `POST /api/v1/repos/moku/ecosystem/forks`（202）创建，轮询后就绪；
  - 分支 `upstream/pr-1` @ `0643f1f` 推送到 fork；
  - 本地 PR **#2** 创建：<http://127.0.0.1:3300/moku/ecosystem/pulls/2>，标题 `[GitHub #1] test: GitHub PR 导入冒烟（可关闭）`，head `lead/ecosystem:upstream/pr-1` → base `main`；正文包含 GitHub PR 链接、原作者 `@nuomu1123`、原始标题/状态/描述、head/base/sha、`isFork=false`、mergeable、变更规模、导入方式（patch）与导入说明、不自动合并提示（读取接口核对过正文前 900 字符与 `merged=false`、`mergeable=true`）。
  - 补丁落盘 `D:\dsh-workspace\.moku\tmp\github-pr-1.patch`（测试后删除）；工作树未被 checkout 或修改。
- 复跑与复用：
  - 一次复跑返回退出码 1（当时只汇总了 warnings，未保留完整 error；未复现；随后一次复跑成功）；
  - 随后 `import-pr.mjs 1`（默认 `--fork lead`）退出码 0：`本地 PR：复用已有 #2`，fork 分支由 `--force-with-lease` 更新到新的 patch 提交（`e98b434`）。Gitea open PR 列表结构中 `head.ref=upstream/pr-1`、`head.repo.full_name=lead/ecosystem`、`head.repo.owner.login=lead`（匹配逻辑已按此实现）。
  - 另一次直接验证 `gitAuthEnv` 拉取 PR head（两次尝试）均失败：`Failed to connect to github.com:443 after 21s`——本机对 `github.com:443` 的 git 出口在该时段不稳；因此 **fetch 取 PR head 的代码路径未在真实 GitHub 上成功跑通**，而 patch 回退路径与复用路径已实测通过。
- 清理（不留测试噪音）：
  - GitHub PR #1：`gh pr close 1 --repo nuomu1123/moku-ecosystem --delete-branch` → 状态 `CLOSED`，分支 `smoke/github-import-1798474525433` 已删除（`gh pr view` 核对）。
  - 本地 Gitea PR #2：`PATCH /api/v1/repos/moku/ecosystem/pulls/2 {"state":"closed"}` → `state=closed, merged=false`；fork 分支 `upstream/pr-1` 已删（`DELETE .../branches/upstream%2Fpr-1`），fork 仅剩 `main`；本地测试分支 `upstream/pr-1` 已删；补丁文件已删。
  - `.moku/work/lead/ecosystem` 保留（按契约工作克隆，main=`6e72100`）。
- 未实测：真实冲突 PR（`mergeable=false/dirty`）与 closed PR 的失败分支仅做代码核对；draft PR 未测。

## 6. GitHub 官方 MCP（只读核实，未接入现役）

- 官方仓库：`github/github-mcp-server`（MIT；GitHub API 描述 `GitHub's official MCP Server`；`archived=false`；默认分支 main；latest release `v2.4.2`，`published_at=2026-12-22T14:34:40Z`）。
- Release 资产（`gh api repos/github/github-mcp-server/releases/latest`）：`github-mcp-server_Windows_x86_64.zip`、`github-mcp-server_Windows_arm64.zip`、`github-mcp-server_Windows_i386.zip`、macOS/Linux 包、`github-mcp-server_2.4.2_checksums.txt`。
- 远端服务器 `https://api.githubcopilot.com/mcp/` 只读探测（2026-12-29；JSON-RPC `initialize`，`protocolVersion=2025-06-18`，`Accept: application/json, text/event-stream`）：
  - 无 `Authorization` → HTTP **401**；
  - 带 `Authorization: Bearer <gh auth token>`（令牌仅在内存环境变量中使用，未打印）→ HTTP **200**，SSE：`event: message` + `data: {"jsonrpc":"2.0","id":1,"result":{"capabilities":{"completions":{},"prompts":{},"resources":{},"tools":{}},"instructions":"The GitHub MCP Server provides tools to interact with GitHub platform...","serverInfo":...}}`。
  - 未调用 `tools/list` / `tools/call`，未做任何写操作；OAuth 流程未测。
- 本地二进制：尝试 `gh release download v2.4.2 --repo github/github-mcp-server --pattern "github-mcp-server_Windows_x86_64.zip"` 至临时目录，等待约 3 分钟无响应/超时后终止（GitHub release 资产出口问题）；**未下载成功、未运行 exe、未安装任何 MCP/插件**。资产存在性仅由 GitHub API 证实。
- DSH / DS Bot：仅阅读本机安装包内文档（`@deepseek-ai/dsh-mcp-client` README、`dsh-doc` 的 MCP bundle 指南；ds-bot `ds-bot-plugin-dev/references/capabilities-and-mcp.md`），把要点写入 `docs/GITHUB.md`；**未修改现役 DSH profile / DS Bot 状态**。

## 7. 真实推送与 GitHub Actions

### 7.1 首次推送与 Actions（workflow @v4）

- 所有者（lead）统一提交 `88bf106`（`feat(eco): 同僚仓部署、eco 统一 CLI 与门禁、32 张模块登记、GitHub 桥与公开镜像 CI`）并推送到 GitHub；实测 GitHub main 的 SHA 为 `88bf106f4f1cc553a839c79bf37946b51e851e2c`，工作流 `.github/workflows/eco-verify.yml` 已在仓库中。
- GitHub Actions 自动触发 **run `52336350007`**（事件 `push`，分支 `main`，提交 `88bf106`）：
  - 结论：**success**（`completed/success`，总耗时 19s；job `eco-verify (Node 24)` 11s，job id `161868053692`）；
  - URL：<https://github.com/nuomu1123/moku-ecosystem/actions/runs/52336350007>；
  - runner：`ubuntu-26.04`；`actions/setup-node@v4`（node-version 24）→ node `v24.24.0`、npm `11.21.3`；
  - 日志（节选）：
    ```text
    [eco verify] root=/home/runner/work/moku-ecosystem/moku-ecosystem mode=git ownerApprovalRequired=true
    PASS secrets — 未发现疑似秘密（扫描 121 个文件）
    PASS forbidden-paths — 没有禁止入库的路径
    PASS large-files — 没有超过 1 MiB 的文件
    PASS json-parse — 34 个 JSON 文件均可解析
    PASS protected-paths — 命中 25 个受保护路径，需所有者批准（ownerApprovalRequired=true）
    PASS registry — 登记校验通过（validate.mjs 退出码 0）
    PASS tests — node --test 通过（6 个文件，tests=34 pass=34 fail=0）
    [eco verify] OK
    ```
  - 说明：Actions 环境没有 `.moku/`、8720、3300、gh，`eco verify --ci` 正常通过，符合「不依赖本地服务」约束。
  - 唯一提示（非失败）：runner 注释 `Node.js 20 is deprecated... actions/checkout@v4, actions/setup-node@v4` 被强制运行在 Node 24。随后已将 workflow 升为 `actions/checkout@v7` 与 `actions/setup-node@v7`（已核实两个仓库均存在 `v7` tag；checkout 最新 release `v7.0.1`、setup-node 最新 release `v7.2.0`）。
- 真实 `sync-push` 实推验证：按 lead 的统一流程，Gitea PR #4 合并到 `moku/ecosystem` main（merge commit `40db882`，含 v7 工作流 `67a4d1a`）后，由 lead 用 `sync-push` 快进推送到 GitHub：GitHub main 由 `88bf106` 前进到 `40db882`，并触发第 7.2 节的 `push main` Actions；此前 `git push --dry-run`（env 注入认证）已验证可快进推送 `ee9f7cd..6e72100`，以及 `sync-push --dry-run` 在 up-to-date 状态下返回 0。

### 7.2 v7 工作流验证（临时 PR #2）与第二次 Actions（PR #4 合并后同步触发）

- 为提前验证升级后的工作流，按 lead 许可把同一工作流（仅 `@v4 → @v7` 两行差异）推到临时分支 `ci/node-v7-check`（基于 GitHub main `88bf106`，commit `2abbb6c`）并开临时 PR #2：<https://github.com/nuomu1123/moku-ecosystem/pull/2>。
- `pull_request` 触发的 Actions **run `52337049562`**：结论 **success**；job `eco-verify (Node 24)` 成功（12s，job id `161870453776`）；运行页面无 Node.js 20 deprecated 注释。
  - 日志：`Download action repository 'actions/checkout@v7' (SHA:3d3c42e5aac5ba805825da76410c181273ba90b1)`、`'actions/setup-node@v7' (SHA:8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce)`；node `v24.24.0`；
    ```text
    [eco verify] root=/home/runner/work/moku-ecosystem/moku-ecosystem mode=git ownerApprovalRequired=true
    PASS secrets — 未发现疑似秘密（扫描 121 个文件）
    PASS forbidden-paths — 没有禁止入库的路径
    PASS large-files — 没有超过 1 MiB 的文件
    PASS json-parse — 34 个 JSON 文件均可解析
    PASS protected-paths — 命中 25 个受保护路径，需所有者批准（ownerApprovalRequired=true）
    PASS registry — 登记校验通过（validate.mjs 退出码 0）
    PASS tests — node --test 通过（6 个文件，tests=34 pass=34 fail=0）
    [eco verify] OK
    ```
  - URL：<https://github.com/nuomu1123/moku-ecosystem/actions/runs/52337049562>
- 验证后已关闭 PR #2 并删除分支 `ci/node-v7-check`：`gh pr view 2` → `state=CLOSED`；GitHub 远端 branches 仅剩 `main`；临时克隆已删除。
- PR #4（`feat/eco-v1-integration`，含 v7 工作流与真实运行证据提交 `67a4d1a`）在 Gitea 合并为 merge commit **`40db882`**；随后由 lead 用 `sync-push` 快进推送到 GitHub（GitHub main `88bf106 → 40db882`），触发第二次 `push main` Actions：
  - **run `52337594997`**：结论 **success**；事件 `push`、分支 `main`、提交 `40db8825ff6d9192828304a77f6beab276bdefcc`；job `eco-verify (Node 24)` 12s（`2026-12-28T16:32:00Z → 16:32:12Z`，job id `161872323333`）；无 deprecated 注释；
  - URL：<https://github.com/nuomu1123/moku-ecosystem/actions/runs/52337594997>；
  - 日志：`actions/checkout@v7`（SHA `3d3c42e5…`）、`actions/setup-node@v7`（SHA `8fccf151…`）、node `v24.24.0`；`PASS secrets — 未发现疑似秘密（扫描 121 个文件）`、`PASS forbidden-paths`、`PASS large-files`、`PASS json-parse — 34 个 JSON`、`PASS protected-paths — 25 个受保护路径（ownerApprovalRequired=true）`、`PASS registry`、`PASS tests — 6 个文件，tests=34 pass=34 fail=0` → `[eco verify] OK`。
- 结论：v7 工作流在 `pull_request`（run `52337049562`）与 `push main`（run `52337594997`）两种事件下均实测成功；真实镜像快进推送后 GitHub main=`40db882`、本地 main 与 `origin/main` 一致。

## 8. 已知问题与限制

1. **GitHub git 出口不稳**：`github.com:443` 的 clone/fetch/push 偶发 `Connection was reset` / 超时（`api.github.com` 的 `gh api` 正常）。脚本对 fetch/ls-remote/import 的 fetch 最多重试一次；`import-pr` 默认 `auto` 会回退 patch。真实 `import-pr` 的 fetch 路径因此未成功实跑（patch 回退已实测）；`sync-push` 的 fetch 与推送已由 lead 在真实 GitHub 上实跑成功（快进 3 个提交 `88bf106 → 40db882`、扫描通过，触发 run `52337594997` success）。
2. **`eco verify` 测试发现范围**：当前只运行 `tools/eco/test/*.test.mjs`，未包含 `tools/eco/github/test/*.test.mjs`；自测需单独命令（零额外依赖，可让 eco-cli 后续把发现范围扩到 `tools/eco/**/test`）。
3. **import-pr 只导入 open PR**；conflict/closed 真实分支未测；GitHub 上的原 PR 不会被自动关闭/标记 merged（所有者手动处理）；`patch` 回退生成本地新提交（作者 `moku-github-import`），与 GitHub head SHA 不同。
4. **本地 Forge main 与本地工作树可能不同步**：本轮 Forge `moku/ecosystem` 的 `main=6e72100`（含合并提交 `f39114c`），本地工作树随后已 ff 到 `6e72100`；`sync-push` 只镜像本地 `main`，同步前需确保本地 `main` 已包含 Forge main 的合并提交（否则 GitHub 会缺少本地合并内容）。
5. **MCP 未接入**：远端 MCP 仅验证 `initialize`（带 gh OAuth token 200）；本地二进制下载超时未验证；DSH/DS Bot 现役未改动。
6. **复制的一次性瞬时失败**：`import-pr` 连续复跑中曾出现一次退出码 1（未保留完整错误，随后复跑成功）；已为 Forge 幂等 GET 与 `ls-remote` 增加最多一次重试，仍建议遇到异常时用 `--dry-run`/`--json` 留完整输出。
7. **`.github/` 属于受保护路径**：`eco verify` 对 `.github/**` 只标记 `ownerApprovalRequired=true`；本次新增的 `.github/` 文件由所有者（lead）在评审/合并时逐条确认。

## 9. 复现用命令

```powershell
# 自测（不访问网络）
node --test tools/eco/github/test/github.test.mjs

# 状态与同步预演（在 ecosystem 仓库根）
node tools/eco/github/status.mjs
node tools/eco/github/sync-push.mjs --dry-run

# 导入 GitHub PR（需本地 Forge 就绪）
node tools/eco/github/import-pr.mjs <n> --dry-run
node tools/eco/github/import-pr.mjs <n> --fork agent=lead --json
```
