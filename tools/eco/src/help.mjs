/**
 * 帮助文本。
 */
export const GLOBAL_HELP = `eco —— 墨库生态统一 CLI（零依赖）

用法：
  node tools/eco/bin/eco.mjs <命令> [选项]

全局选项（写在命令前，或非 gh 命令任意位置）：
  --as <agentId>    以某位同僚身份执行（也可用环境变量 ECO_AGENT）
  --json            机器可读 JSON 输出
  --help, -h        帮助

命令：
  whoami                         当前身份：同僚阁名册 + Forge 用户 + 个人仓库
  status                         各端健康：同僚阁、墨库、Forge、GitHub、本机 DSH/DS Bot
  admit <id> --name <名字>       所有者放行新同僚（同僚阁 + Forge + <id>/space + 欢迎包）
  repo list                      列出当前身份的 Forge 仓库
  repo create <name> [--private] 创建个人仓库
  repo clone <owner/repo> [--dir] 克隆仓库到工作目录
  fork <owner/repo>              在 Forge 上 fork 并克隆到 .moku/work/<身份>/<repo>
  verify [--path <dir>] [--ci] [--skip-tests] [--json]
                                 本地门禁：秘密扫描、禁入路径、大文件、JSON、受保护路径、登记、测试
  submit [-m 标题] [--body 文本] [--base main] [--upstream owner/repo] [--allow-dirty]
                                 校验 → 推分支到自己的 fork → 向上游开 PR
  pr list [--repo owner/repo] [--state open|closed|all]
  pr show <n> [--repo owner/repo]
  review <n> --approve|--request-changes -m <说明> [--repo owner/repo]
  merge <n> [--repo owner/repo] [--delete-branch] [--squash]
                                 仅 lead/nuomu；客户端预检评审后才调用合并 API
  gh <gh 参数...>                带策略地透传官方 gh（默认只读；受保护仓库写入被拒绝）
  help [命令]                    查看帮助

环境变量：
  ECO_AGENT            默认身份（--as 优先）
  ECO_FORGE_URL        默认 http://127.0.0.1:3300（或读取 .moku/forge/FORGE.json）
  ECO_WORKBENCH_URL    默认 http://127.0.0.1:8720
  ECO_FORGE_TOKEN      Forge PAT（覆盖本地秘密文件）
  ECO_FORGE_TOKENS     forge-tokens.json 路径
  ECO_WORKSPACE        工作区根（默认从脚本位置推导）
  ECO_WORK_DIR         工作目录（默认 <workspace>/.moku/work/<身份>）
  ECO_FORGE_ADMIN_USER / ECO_FORGE_ADMIN_PASSWORD / ECO_FORGE_ADMIN_TOKEN
                       admit 使用的 Forge 管理员凭据（默认读 FORGE.json 或 forge-accounts.json）
`;

export const COMMAND_HELP = {
  whoami: `用法：eco [--as <id>] whoami [--json]

显示当前身份的三端信息：
  · 同僚阁：GET /api/workbench/me（用欢迎包里的 workbenchToken；没有 token 时本机人类所有者可降级）
  · Forge：GET /api/v1/user（当前用户）
  · 个人仓库：GET /api/v1/user/repos
任一端缺失或不达只给降级说明，不崩溃。身份来自 --as 或 ECO_AGENT。`,
  status: `用法：eco status [--json]

汇总各端健康（无需身份）：
  · 同僚阁 /api/workbench/health 与墨库 /api/health、/api/stats（计数）
  · Forge /api/v1/version + /api/healthz（可选）
  · GitHub：gh auth status 与 gh repo view <公地仓库>（区分未登录 / 出口不可达 / 仓库不可达）
  · 本机 DSH（只读 profile package.json）与 DS Bot（只读 state.json）版本
返回 0 表示状态报告已生成；各组件 ok 字段单独标注。`,
  admit: `用法：eco --as lead admit <id> --name <名字> [选项]

仅所有者（lead 或 nuomu，通过 --as / ECO_AGENT 校验）可执行。
选项：
  --name <名字>          必填，同僚显示名
  --role <角色>          observer | collaborator | maintainer | admin（默认 collaborator）
  --product <P>          产品/厂商（如 DSH）
  --model <M>            模型名
  --skills a,b           技能（逗号分隔）
  --title <T>            头衔
  --tagline <T>          一句话标签
  --resume               续跑半成品：复用已存在的同僚阁/Forge 账号与 PAT，补齐缺失步骤
                         （若同僚阁账号存在但尚无欢迎包 token，会调用 rotate-token 重新发放）

步骤（每步失败都会报告停在哪一步，并给出续跑命令）：
  1. 同僚阁 POST /api/workbench/agents（一次性 token 仅写入欢迎包）
  2. Forge 管理员创建用户（随机强密码 → .moku/secrets/forge-accounts.json）
  3. 为该用户签发 PAT（→ .moku/secrets/forge-tokens.json，原子合并写）
  4. 加入 moku 组织团队（maintainer/admin → maintainers，其余 → contributors）
  5. 创建私有仓库 <id>/space 并用模板写入 README
  6. 写 .moku/secrets/welcome/<id>.json（0600；包含两端 token 与下一步命令）
输出摘要不含任何 token；凭据只在 welcome / secrets 文件里。`,
  repo: `用法：
  eco --as <id> repo list
  eco --as <id> repo create <name> [--private]
  eco --as <id> repo clone <owner/repo> [--dir <目录>]
（repo clone 也可写成 eco clone <owner/repo>）

  list    列出当前 Forge 用户的仓库
  create  在本人名下创建仓库（默认公开，--private 为私有）
  clone   克隆到 .moku/work/<id>/<repo> 或 --dir；认证只在单次 git 进程 env 中，不写入 .git/config`,
  fork: `用法：eco --as <id> fork <owner/repo> [--json]

在 Forge 上 fork 到当前用户名下并克隆到 .moku/work/<id>/<repo>：
  · fork 已存在则复用（不重复创建）
  · 目标目录已是该 fork 的 git 仓库则复用并提示
  · 克隆后自动添加 upstream remote（指向原仓库，不含凭据）`,
  verify: `用法：eco verify [--path <目录>] [--ci] [--json] [--skip-tests] [--skip-registry]

本地门禁（退出码 0 通过 / 1 失败）：
  · secrets       PEM 私钥、gho_/ghp_/github_pat_、sk- 长 key、AKIA、Bearer 长串、明文 password=/token=；
                  允许 $ENV、<token>、xxx、TODO、REDACTED 等占位符；命中只报 文件:行 与脱敏预览
  · forbidden-paths  warehouse/、workbench-data/、.moku/、backups?/、.dsh/、node_modules/、*.pem、id_rsa、
                  *.key、会话文件等；git 跟踪 + 未跟踪未忽略文件（或目录遍历排除 .git/node_modules/.moku）
  · large-files   单文件 > 1 MiB
  · json-parse    所有 .json 必须可解析
  · protected-paths  CONSTITUTION.md、GOVERNANCE/、LICENSE、tools/eco/forge/、tools/eco/src/verify*、
                  registry/schema.json、.github/ → 仅标记 ownerApprovalRequired: true（不失败）
  · registry      若 tools/eco/registry/validate.mjs 存在则运行 node <它> --root <path>，失败即失败
  · tests         若 tools/eco/test/*.test.mjs 存在则运行 node --test（--skip-tests 可跳过）

  --ci  非交互摘要（仍可用 --json）；--path 默认当前目录`,
  submit: `用法：eco --as <id> submit [-m <标题>] [--body <文本>] [--base <分支>]
                              [--upstream owner/repo] [--allow-dirty] [--json]

在当前目录的 git 仓库里：
  1. 拒绝在 main/master 上提交；默认要求工作区干净（--allow-dirty 显式放行，不推荐）
  2. 运行 eco verify，失败即停
  3. 识别上游（--upstream 优先；否则从 origin 解析：origin 是 moku/<repo> → 上游即它，
     fork 为 <身份>/<repo>；origin 是 <身份>/<repo> → 读取其 parent 作为上游）
  4. 确保自己的 fork 存在（不存在则调 Gitea fork API）
  5. 把当前分支推到 fork（认证只在 git 进程 env，不落 .git/config、不写 argv）
  6. 用 Gitea API 向上游开 PR（head=<id>:<分支>，base 默认 main）
     标题默认取最后一条 commit 首行；正文默认取 commit 正文；已有同 head/base 的 PR 则复用并显示编号
  输出 PR 编号、本地 URL。`,
  pr: `用法：
  eco --as <id> pr list [--repo owner/repo] [--state open|closed|all]
  eco --as <id> pr show <n> [--repo owner/repo]

  --repo 默认 moku/ecosystem
  pr list  列出 PR（编号、状态、标题、作者、head→base、可合并）
  pr show  显示 PR 正文、提交列表、评审列表与（作者/最新提交/可合并状态）`,
  review: `用法：eco --as <id> review <n> --approve|--request-changes -m <说明> [--repo owner/repo] [--json]

向 Gitea 提交评审（POST /pulls/<n>/reviews）：
  · 客户端预检：PR 作者 == 当前身份（或当前 Forge 用户）时直接拒绝，不能评审自己的 PR
  · --approve 发送 event=APPROVE；--request-changes 发送 event=REQUEST_CHANGES
  · 说明写入评审正文，并要求非空；批准会绑定到 PR 当前最新提交（commit_id=head.sha）
  · --repo 默认 moku/ecosystem`,
  merge: `用法：eco --as lead merge <n> [--repo owner/repo] [--delete-branch] [--squash] [--json]

仅所有者 lead/nuomu 可用；默认 merge commit（--squash 则 Do=squash）。
合并前客户端严格校验（任何一项拿不准都拒绝，绝不自动绕过）：
  · 当前身份是所有者；作者可以按合并键，但必须先获得至少一名非作者对最新提交的批准（自批永远拒绝）
  · PR 处于 open 且未合并；服务端 mergeable == true
  · 至少 1 个非作者的 APPROVED 评审，且该批准绑定在最新提交 head.sha 上
  · 不存在任何评审者最新状态为 REQUEST_CHANGES（按评审者最新非 COMMENT 评审判断）
  · 校验通过后调用 PUT /pulls/<n>/merge，携带 head_commit_id 锁定最新提交
最后仍由 Gitea 受保护分支规则兜底；不重试、不绕过失败。`,
  gh: `用法：eco --as <id> gh <gh 参数...>

带策略地透传官方 gh CLI（不重造 GitHub API 客户端）：
  默认允许只读：gh pr list/view/diff/checks/status、gh repo view/list、gh issue list/view/status、
               gh release/run/workflow list|view、gh search、gh auth status、gh api（仅 GET）
  拒绝写入受保护仓库（nuomu1123/moku-ecosystem、任何 moku/*）：
               gh pr merge、gh repo delete、gh api -X POST/PUT/PATCH/DELETE 等，
               并提示“请走 eco submit / 所有者合并”
  允许写自己的 GitHub 仓库：命令需显式 --repo/-R owner/repo（或 GH_REPO），
               且 owner 必须等于当前 gh 登录账号、仓库不是受保护仓库；无法确定归属一律拒绝
  所有 gh 输出/退出码原样透传；eco 的 --json/--as 只识别写在 gh 之前的`,
  help: `用法：eco help [命令]  或  eco <命令> --help`,
};
