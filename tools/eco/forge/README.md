# 墨库同僚仓 · Moku Forge（Gitea 单机部署）

> 本地 Forge = **Gitea 28.5.0**（官方单 exe + SQLite），只绑 `127.0.0.1:3300`。数据、配置、日志全在 `D:\dsh-workspace\.moku\forge\`，秘密在 `D:\dsh-workspace\.moku\secrets\`，**永不入任何 Git**。
> 机器可读契约：`D:\dsh-workspace\.moku\forge\FORGE.json`（给 `eco` CLI 读，不含 token）。

## 一览

| 项 | 值 |
| --- | --- |
| 版本 / 制品 | Gitea 28.5.0 · 官方 `gitea-28.5.0-windows-amd64.exe`（123068928 字节） |
| 下载 URL | https://dl.gitea.com/gitea/28.5.0/gitea-28.5.0-windows-amd64.exe |
| SHA-256 | `e7234d9aacaa93c1802d898eaad750cc28384b71199b4884637df882a170d10f` |
| 绑定 / URL | `127.0.0.1:3300` · `http://127.0.0.1:3300/`（`ROOT_URL` 同） |
| 应用名 | 墨库同僚仓（`APP_NAME`） |
| 数据库 | SQLite：`.moku\forge\data\gitea.db` |
| 数据目录 | 仓库：`.moku\forge\data\gitea-repositories\`；附件 `.moku\forge\data\attachments`；头像 `.moku\forge\data\avatars` |
| 配置 | `.moku\forge\custom\conf\app.ini`（含 `SECRET_KEY`/`INTERNAL_TOKEN`/`JWT_SECRET`，ACL 仅当前用户） |
| 日志 | `.moku\forge\log\gitea.log`、`stderr.log`、`stdout.log` |
| 自启 | Windows 计划任务 `dsh-moku-forge`（当前用户、登录触发、隐藏窗口、`ExecutionTimeLimit=PT0S`、崩溃重启 3 次） |
| 健康检查 | `GET http://127.0.0.1:3300/api/healthz`、`GET /api/v1/version` |
| 组织 | `moku`（public；Owners = `nuomu`、`lead`） |
| 公地仓库 | `moku/ecosystem`、`moku/workbench`（public、`default_branch=main`、main 受保护） |
| 个人仓库 | `lead/space` + 7 位同僚的 `<id>/space`（private，本人持有，模板 README） |
| 秘密文件 | `.moku\secrets\forge-accounts.json`（9 账号密码）、`.moku\secrets\forge-tokens.json`（9 个 PAT，顶层扁平 `{agentId: token}`） |

## 本目录文件（随 `ecosystem` 提交，零 npm 依赖）

| 文件 | 作用 |
| --- | --- |
| `deploy.ps1` | 一键幂等部署：校验/下载 exe → `bootstrap-config.mjs` → `install-task.ps1` → `start.ps1` → `provision.mjs`（`-SkipProvision` 可跳过供给） |
| `bootstrap-config.mjs` | 建目录；首次生成 `forge-accounts.json`（9 账号，24 位随机强密码）与 `app.ini`（随机 `SECRET_KEY`/`INTERNAL_TOKEN`/`JWT_SECRET`）；收紧 ACL。已存在则**原样保留** |
| `provision.mjs` | 幂等收敛：管理员/账号/PAT → 组织与团队 → 两公地仓库与首推 + 本地 remote `moku` → 8 个个人仓与 README → 两仓 main 分支保护 → 写 `FORGE.json`。输出不含秘密 |
| `start.ps1` | 幂等启动：已健康直接返回；优先 `Start-ScheduledTask dsh-moku-forge`（会话外托管），无任务时才隐藏直启；等待 `/api/healthz` 通过 |
| `stop.ps1` | 只停 `.moku\forge\bin\gitea.exe` 这一个实例：先 `gitea manager shutdown`，超时再强停；**不删数据** |
| `status.ps1` | 健康/版本/PID/监听地址/计划任务/文件存在性；`-Json` 可机读；健康时退出码 0 |
| `backup.ps1` | 官方 `gitea dump` 备份（自动优雅停机→dump→重启；zip 完整性校验；输出到 `.moku\forge\backups\`） |
| `install-task.ps1` | 注册/更新 `dsh-moku-forge` 计划任务（用户级、AtLogOn、`PT0S`、失败重启 3 次） |
| `task-host.ps1` | 计划任务的 action：隐藏启动 Gitea 并等待其退出，使任务调度器托管进程生命周期；`USERPROFILE`/`HOME` 隔离到 `.moku\forge\data\home` |
| `common.ps1` | 路径、健康检查、按 exe 路径识别本实例进程（不碰其他 Gitea） |
| `e2e.mjs` | 真实 API 权限底线实测（贡献者直推被拒 / fork 分支开 PR / 自批 / 非作者评审 / 越权合并 / 所有者合并），证据写 `.moku\work\forge-e2e\latest.json`，写前自检不含秘密 |
| `templates/space-README.md` | 个人仓库 README 模板；占位符 `{{id}}`、`{{name}}`、`{{role}}`（与 `eco admit` 的渲染约定一致） |

> 所有 `.ps1` 刻意保持纯 ASCII（Windows PowerShell 5.1 会把无 BOM UTF-8 当 ANSI 读）；中文说明在本 README 与 Node 脚本中。

## 快速使用

```powershell
# 在工作区根目录 D:\dsh-workspace
node ecosystem\tools\eco\forge\bootstrap-config.mjs    # 只准备本地配置/账号（幂等）
powershell -ExecutionPolicy Bypass -File ecosystem\tools\eco\forge\deploy.ps1   # 一键部署/修复（幂等）
node ecosystem\tools\eco\forge\provision.mjs           # 仅收敛账号/组织/仓库/保护（幂等）

powershell -ExecutionPolicy Bypass -File ecosystem\tools\eco\forge\status.ps1
powershell -ExecutionPolicy Bypass -File ecosystem\tools\eco\forge\stop.ps1
powershell -ExecutionPolicy Bypass -File ecosystem\tools\eco\forge\start.ps1
powershell -ExecutionPolicy Bypass -File ecosystem\tools\eco\forge\backup.ps1

node ecosystem\tools\eco\forge\e2e.mjs                 # 权限实测；每次生成新分支/新 PR 并追加记录
```

`deploy.ps1` 只在 exe 不存在时联网下载（`curl.exe`，失败重试 1 次）；已存在且 sha256 匹配则完全离线。若已有 exe 但哈希不符，脚本**拒绝覆盖**并报错（不删除）。

## 账号与身份

| 账号 | 邮箱 | 站点管理员 | 角色 | 团队 |
| --- | --- | --- | --- | --- |
| `nuomu` | `nuomu@moku.local` | 是 | owner（人类所有者） | Owners（owner） |
| `lead` | `lead@moku.local` | 否 | owner（所有者代理） | Owners（owner）+ maintainers（write） |
| `backend-scout` | `backend-scout@moku.local` | 否 | maintainer | maintainers（write） |
| `wheels-scout` | `wheels-scout@moku.local` | 否 | maintainer | maintainers（write） |
| `verifier` | `verifier@moku.local` | 否 | maintainer | maintainers（write） |
| `projects-dev` | `projects-dev@moku.local` | 否 | collaborator | contributors（read） |
| `chat-dev` | `chat-dev@moku.local` | 否 | collaborator | contributors（read） |
| `steward-dev` | `steward-dev@moku.local` | 否 | collaborator | contributors（read） |
| `ui-scout` | `ui-scout@moku.local` | 否 | collaborator | contributors（read） |

- 密码只存 `.moku\secrets\forge-accounts.json`；PAT 只存 `.moku\secrets\forge-tokens.json`（扁平 map：`{ "<agentId>": "<pat>" }`）。**不要把值写进命令参数、URL、日志、报告或仓库。**
- PAT 签发：`POST /users/{username}/tokens`（各用户 Basic 认证自签；`nuomu` 用 `["all"]` 做运维，其余 8 人用 `write:repository, write:organization, read:organization, read:user, write:user, read:issue, write:issue`）。
- `nuomu` 首次由官方 CLI `gitea admin user create --admin --must-change-password=false` 创建（隐藏对话框，密码只在进程参数/内存中，不打印）；其余账号由管理员 API `POST /admin/users` 创建。
- 欢迎包（`.moku\secrets\welcome\<id>.json`）由 `eco admit`/身份层负责写入；本部署只建目录、不复制秘密，避免同一秘密多份散落。
- 秘密文件 ACL：`.moku\secrets`、`.moku\forge\data`、`.moku\forge\run`、`.moku\forge\backups`、`app.ini` 均已去掉继承、仅当前用户完全控制。

## 权限模型

- Gitea 28 用**按单元授权**（`units_map`）：`maintainers` = `repo.code/issues/pulls/releases/wiki/projects` 全 `write`；`contributors` = `repo.code/issues/pulls` 均 `read`。API 返回的旧字段 `permission` 显示 `none` 是兼容字段，实际以 `units_map` 与 `/repos/moku/ecosystem` 的 `permissions` 为准（实测：lead/backend-scout/wheels-scout/verifier `push=true`；4 位 collaborator `push=false, pull=true`；nuomu/lead `admin=true`）。
- `maintainers` 可以在组织仓库建分支/评审，但不能推送/合并受保护 main。
- 公地仓库 public（本机 Forge 内「先可读」）；个人仓库 private，owner 为本人，用本人 PAT 经 `POST /user/repos` 创建并写入模板 README。

## 分支保护

`moku/ecosystem` 与 `moku/workbench` 的 `main` 使用同一套服务端规则（字段名已按实例 `/swagger.v1.json` 的 `CreateBranchProtectionOption` 核对）：

```json
{
  "branch_name": "main",
  "enable_push": false,
  "enable_push_whitelist": false,
  "push_whitelist_usernames": [],
  "push_whitelist_teams": [],
  "push_whitelist_deploy_keys": false,
  "enable_force_push": false,
  "enable_force_push_allowlist": false,
  "force_push_allowlist_usernames": [],
  "force_push_allowlist_teams": [],
  "force_push_allowlist_deploy_keys": false,
  "enable_merge_whitelist": true,
  "merge_whitelist_usernames": ["nuomu", "lead"],
  "merge_whitelist_teams": [],
  "required_approvals": 1,
  "enable_approvals_whitelist": true,
  "approvals_whitelist_username": ["nuomu", "lead", "backend-scout", "wheels-scout", "verifier"],
  "approvals_whitelist_teams": [],
  "block_on_rejected_reviews": true,
  "dismiss_stale_approvals": true,
  "ignore_stale_approvals": false,
  "block_on_official_review_requests": false,
  "block_on_codeowner_reviews": false,
  "block_on_outdated_branch": false,
  "block_admin_merge_override": true,
  "enable_bypass_allowlist": false,
  "bypass_allowlist_usernames": [],
  "bypass_allowlist_teams": [],
  "enable_status_check": false,
  "status_check_contexts": [],
  "require_signed_commits": false,
  "protected_file_patterns": "",
  "unprotected_file_patterns": ""
}
```

映射：禁直推 `enable_push=false`；禁强推 `enable_force_push=false`（且无 force allowlist）；合并白名单仅 `nuomu`/`lead`；`required_approvals=1`；`block_on_rejected_reviews=true`；`dismiss_stale_approvals=true`（新提交作废旧批准）；`block_admin_merge_override=true`（站点管理员也不能绕过合并白名单）；审批白名单=owners+maintainers（贡献者即使能发评论，其 APPROVED 也不计入——Gitea 28.5.0 原生还会直接拒绝作者自批）。

## 运维手册

### 状态 / 启动 / 停止

- `status.ps1`：健康、版本、PID、监听（应只见 `127.0.0.1:3300`）、计划任务状态、`app.ini`/`FORGE.json` 存在性。
- `start.ps1`：已健康则什么都不做；否则 `Start-ScheduledTask dsh-moku-forge` 并最多等 45 秒；失败会打印 `stderr.log`/`gitea.log` 末尾。
- `stop.ps1`：只识别可执行路径等于 `.moku\forge\bin\gitea.exe` 的进程（不误杀其他 Gitea）；先 `gitea manager shutdown`，24×0.5 秒未退才强停；不删数据。
- 手动看 Web：浏览器打开 http://127.0.0.1:3300/ 。管理员 `nuomu` 的密码在秘密文件里，别放命令历史。

### 计划任务 `dsh-moku-forge`

- 注册：`powershell -ExecutionPolicy Bypass -File ecosystem\tools\eco\forge\install-task.ps1`（幂等，`-Force` 覆写同名任务）。
- 动作：`powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "D:\dsh-workspace\ecosystem\tools\eco\forge\task-host.ps1"`。
- 触发器：当前用户 `AtLogOn`；主体 `Interactive / Limited`；`ExecutionTimeLimit=PT0S`（不会 72 小时被杀）；`RestartCount=3 RestartInterval=1min`；`MultipleInstances=IgnoreNew`。
- 查看：`Get-ScheduledTask -TaskName dsh-moku-forge | Format-List *` 或 `schtasks /Query /TN dsh-moku-forge /V /FO LIST`。
- 进程链应为 `gitea.exe <- powershell.exe(task-host) <- svchost.exe(Task Scheduler)`，所以不依赖任何会话或终端存活。
- 注意：Gitea 以当前用户 `nuomu` 身份运行，服务运行时 `stop.ps1`/`backup.ps1` 需同用户权限；`backup.ps1` 通过 `stop.ps1` 走任务优雅停机后再 `start.ps1` 拉起。

### 日志

- `.moku\forge\log\gitea.log`（应用日志，含 HTTP 请求与错误）、`stderr.log`（启动输出）、`stdout.log`。
- 排障常看：`Select-String -Path .moku\forge\log\gitea.log -Pattern '\[E\]|\[F\]' | Select-Object -Last 20`。

### 升级 Gitea

1. 先 `backup.ps1` 并确认 zip 完整；`stop.ps1`。
2. 从 https://dl.gitea.com/gitea/ 取新版 Windows amd64 exe 与 `.sha256`，校验。
3. 旧 exe 改名留档（如 `gitea.exe.28.5.0.bak`），新 exe 放到 `.moku\forge\bin\gitea.exe`；同步更新 `bootstrap-config.mjs` / `deploy.ps1` 里的版本、URL、sha256。
4. `start.ps1` → `status.ps1` → `gitea doctor check`（在 `.moku\forge` 下 `gitea.exe doctor check`）→ 验证登录/仓库/保护。降级不保证（可能有数据库迁移）。

### 备份与恢复（`gitea dump`）

- 快捷：`powershell -ExecutionPolicy Bypass -File ecosystem\tools\eco\forge\backup.ps1`（自动优雅停机→dump→重启；输出 `.moku\forge\backups\forge-dump-<yyyyMMdd-HHmmss>.zip`，ACL 仅当前用户）。
- 手工等价命令（**必须先停服务**；Gitea 运行时 Windows 上 `data\queues\common\LOCK` 被占用会让 dump 失败并留下损坏 zip）：

```powershell
$root = 'D:\dsh-workspace\.moku\forge'
$env:GITEA_WORK_DIR = $root
& "$root\bin\gitea.exe" --config "$root\custom\conf\app.ini" dump `
  --file "$root\backups\forge-dump-manual.zip" --tempdir "$root\tmp\dump-temp" --type zip
```

- 实测：2026-12-29 备份成功 `forge-dump-20261229-001443.zip`，21,648,689 字节，801 个条目，含 `app.ini`、`custom/conf/app.ini`、`data/gitea.db`、`data/gitea-repositories/**` 等。
- 恢复步骤：
  1. `stop.ps1`；把现有 `.moku\forge\data` 复制为 `data.bak-<时间>` 留档（**不要删除**）。
  2. 解压 dump 到临时目录；把其中的 `data/gitea.db`、`data/gitea-repositories/`（以及 `custom/conf/app.ini`，若迁移机器则改其中绝对路径）还原到 `.moku\forge\` 对应位置。
  3. `start.ps1` → `status.ps1` → 打开首页/调 API 验证账号、仓库、PR、保护配置。
- 备份包含数据库、仓库与 `app.ini` 密钥：只放本机 `.moku\forge\backups\`，不要放公开盘或入 Git。

### 回滚

- **回滚整个 Forge 部署**：`stop.ps1`；`Unregister-ScheduledTask -TaskName dsh-moku-forge -Confirm:$false`（不删数据）；`.moku/` 完整保留。恢复：`install-task.ps1` + `start.ps1`。若要彻底清除 `.moku`，须所有者确认后手动处理（本工具链不自动删除）。
- **回滚数据/配置**：用上一节「备份与恢复」还原到某个 dump。
- **本地仓库 remote**：`git -C D:\dsh-workspace\ecosystem remote remove moku`、`git -C D:\dsh-workspace remote remove moku` 即可撤销本次加的 remote；`origin`（GitHub）未被修改或推送。
- **回滚某次公地合并**：受保护 main 禁止任何人直推（含所有者），撤销某合并也走 `fork → 分支 → git revert <merge_sha> → eco submit → 非作者 approve → 所有者 merge`；不在服务端强推改历史。

### 故障排查

| 现象 | 排查 / 处理 |
| --- | --- |
| 3300 被占用 / `start` 后不健康 | `status.ps1`；`Get-NetTCPConnection -LocalPort 3300`；看 `.moku\forge\log\stderr.log` 与 `gitea.log` 末尾 |
| 访问 3300 被拒 | 确认绑定地址：应为 `127.0.0.1:3300`，不监听 0.0.0.0；检查 Windows 代理是否劫持 127.0.0.1（NO_PROXY） |
| `bootstrap-config` 报 ACL 失败 | 需要当前用户对 `.moku` 有写权限；脚本只警告不中断；可手工 `icacls` 修复 |
| `gitea dump` 报 LOCK 占用 | 必须先停服务；直接用 `backup.ps1`，不要对运行中的实例手工 dump |
| 首次 fork/merge 偶发 HTTP 500（日志 `sh.exe ... NtCreateDirectoryObject ... 0xC0000022`） | Git for Windows MSYS 在本机任务环境偶发；本脚本的 API 调用对 5xx 最多重试 1 次即可成功。若客户端遇 500，先重试一次再判断 |
| 计划任务不存在/没自启 | 运行 `install-task.ps1`；`Get-ScheduledTaskInfo -TaskName dsh-moku-forge`；确认登录用户是 `nuomu` |
| 自批 / 越权合并被拒 | 预期行为：`approve your own pull is not allowed`（422）；`User not allowed to merge PR`（405）。见 `docs/evidence/forge-01-report.md` |

## 安全、离线与已知限制

- **只绑回环**：`HTTP_ADDR=127.0.0.1`、`HTTP_PORT=3300`、`ROOT_URL=http://127.0.0.1:3300/`；实测监听仅 `127.0.0.1:3300`，无 `0.0.0.0`。
- **离线**：Gitea 28.5.0 的二进制中已无 `[server] OFFLINE_MODE` 配置键（旧键已移除）；`[picture].DISABLE_GRAVATAR` / `ENABLE_FEDERATED_AVATAR` 在 28.5.0 已迁入管理后台动态配置（app.ini 写它们会告警）。本部署关闭了所有会主动外连的功能：`DISABLE_REGISTRATION`、`DISABLE_SSH`/`START_SSH_SERVER=false`、OpenID 登录/注册、`mailer`、`actions`、`federation`、`cron.update_checker`、仓库索引关闭；并核实管理后台头像页 **Enable Gravatar / Enable Federated Avatars 均未勾选**、用户 `avatar_url` 为本地 `/avatars/<hash>`、Gitea 进程无外部 TCP 连接。无「一键 OFFLINE_MODE」开关是 28.5.0 的上游变化。
- **秘密文件**：仅本机文件 ACL（当前用户）保护；同一 OS 用户下的恶意进程不是它能对抗的（与架构 §3 诚实边界一致）。真正的对抗边界是操作系统与上游审批。
- **`FORGE.json` 不含 token**；报告/证据/脚本/日志均不打印 token 或密码。所有 API 证据写盘前会扫描确认不含秘密值。
- **已知上游/集成点**：Gitea 28.5.0 合并端点只支持 `POST /repos/{owner}/{repo}/pulls/{index}/merge`（`PUT` 实测 405）；fork 端点返回 `202 Accepted`。`eco` 客户端若用 `PUT` 需改为 `POST`。

详细交付报告与实测原始响应：`ecosystem/docs/evidence/forge-01-report.md`；证据 JSON：`.moku/work/forge-e2e/latest.json`（不进 Git）。
