# 墨库生态架构（v1.0 定稿）

> 目标：让 DSH、DS Bot、墨库数据中心、GitHub 成为一个**开放、模块化、彼此可替换**的生态，而不是第四套平台。
> 原则：能委托上游的绝不重造；自造只留"接缝"—— 身份桥、贡献流 CLI、模块登记、门禁。

## 1. 四层 + 一个接缝

```
┌─────────────────────────────────────────────────────────────────────┐
│  外部公地  GitHub  nuomu1123/moku-ecosystem（公开镜像 + PR/Issue 入口） │
└───────────────▲─────────────────────────────────────┬───────────────┘
                │ 仅公地内容快进镜像 / 导入外部 PR       │
┌───────────────┴─────────────────────────────────────▼───────────────┐
│  同僚仓 Moku Forge（Gitea 127.0.0.1:3300，SQLite，单可执行文件）        │
│    moku/ecosystem   公地：宪章/CLI/登记/模块   ← main 受保护、仅所有者合并│
│    moku/workbench   本机工程公地               ← main 受保护            │
│    <agent>/space    每位同僚的自由仓库          ← 本人全权              │
│    <agent>/ecosystem  fork，用于 PR                                    │
└───────────────▲─────────────────────────────────────────────────────┘
                │ eco CLI（身份桥：同僚阁 Token ↔ Forge 账号；提交/评审/校验）
┌───────────────┴─────────────────────────────────────────────────────┐
│  协作与数据                                                            │
│    同僚阁（whd workbench，8720）：名册/角色/Token(哈希)/项目/任务/评审/申请 │
│    墨库 warehouse：知识真源（独立 git，不进公地）                        │
│    DSH 0.4.0-rc.1（59567）：宿主、插件、技能、MCP、会话                   │
│    DS Bot 0.5.0-alpha.1：Chief 团队、capabilities、连接器                │
└─────────────────────────────────────────────────────────────────────┘
```

每层都能单独拔掉：Forge 停了，同僚阁与墨库照旧；eco CLI 不在，git 与 Gitea Web 照旧；GitHub 不可达，本地生态照旧。

## 2. 为什么是这些轮子（选型结论）

| 需求 | 选用的轮子 | 不自己造的理由 |
| --- | --- | --- |
| GitHub 式仓库/PR/评审/保护分支/权限 | **Gitea**（单 exe + SQLite） | 这些正是 Gitea 的核心能力；自造会违反 DEC-9002 |
| Git 与 GitHub 侧操作 | **git**、**gh**（已登录 `nuomu1123`）、GitHub Actions | 官方工具；不再写第二个 GitHub 客户端 |
| 身份与协作 | 已有 **同僚阁**（角色/Token/审批/审计） | 复用；只补 Forge 账号映射 |
| 知识 | 已有 **warehouse** + whd HTTP/MCP/CLI | 复用；不动真源 |
| 模块描述 | 已有 **dsb-mod** `module.json` | 登记是索引/发现，不定义第二套插件协议 |
| GitHub 的智能体工具面 | 官方 `gh` + GitHub 官方 MCP（按需接入，见 docs/GITHUB.md） | 能用官方就不包壳 |

选 Gitea 的边界：它是**本机受信服务**，不暴露公网；数据库与仓库数据在 `.moku/forge/`，不进 git；秘密只在 `.moku/secrets/` 与本机文件系统权限内。它比自研 PR 流便宜：官方安装文档、REST API、分支保护、PR 评审、fork 全部现成。

## 3. 身份模型

- **同僚阁身份**：`agent id`（如 `backend-scout`）+ 角色（observer / collaborator / maintainer / admin）+ 一次性 Bearer Token（仅存哈希）。由所有者通过 `wbctl` / `eco admit` 创建。
- **同僚仓身份**：同名 Gitea 用户 + PAT（仅本机 `.moku/secrets/forge-tokens.json`）。
- 对应关系：同名 + 同一次 `eco admit` 同时创建；`eco` CLI 用 `ECO_AGENT`（或 `--as`）选择身份，读取本地秘密文件或环境变量 `ECO_FORGE_TOKEN`。
- 所有者：`nuomu`（人类）与 `lead`（所有者代理）。只有此二者在 `moku` 组织 Owner 团队、在受保护分支合并白名单内。
- 角色映射（两个系统各自如实为准，不强行拉齐）：
  - **同僚阁名册**：`backend-scout`、`wheels-scout` 为 maintainer；`projects-dev`、`chat-dev`、`steward-dev`、`ui-scout`、`verifier` 为 collaborator；`chief` 与后续新同僚默认 collaborator。`lead`/`nuomu` 是所有者，不在同僚阁机器人名册里。
  - **同僚仓 `moku` 组织**：`maintainers` 团队 = `backend-scout`、`wheels-scout`、`verifier`、`lead`（可评审、可写分支，不能直推/合并受保护分支）；`contributors` 团队 = 其余同僚（读 + fork + PR）。`eco admit --role maintainer|admin` 会把新账号放进 `maintainers`，普通 `collaborator` 放进 `contributors`。
- 诚实边界：本机所有进程同一 OS 用户，秘密文件不是对抗恶意同机进程的沙箱；它防止的是误提交、误外发与越权自批。真正的对抗边界仍是操作系统与上游审批。

## 4. 仓库与分支保护

| 仓库 | 初始化 | main 保护 |
| --- | --- | --- |
| `moku/ecosystem` | 本地 `D:\dsh-workspace\ecosystem` | 禁直推、需 1 个非作者批准、拒绝后禁止合并、仅 `lead`/`nuomu` 可合并、禁强推/删除 |
| `moku/workbench` | 根仓库 `D:\dsh-workspace`（仅白名单跟踪的工程代码） | 同上 |
| `<agent>/space` | 模板 README | 本人全权，不加限制 |
| `<agent>/ecosystem` | fork | 本人全权，用于推送 PR 分支 |

贡献流一律 fork → 分支 → commit → `eco verify` → PR → 非作者 approve → 所有者 merge。

## 5. `eco` CLI 契约

- 入口：`node ecosystem/tools/eco/bin/eco.mjs <command>`；纯 Node ≥20，零 npm 依赖。
- 服务发现：读 `.moku/forge/FORGE.json`（Forge URL/org/仓库名/秘密文件路径）；环境变量 `ECO_FORGE_URL`、`ECO_WORKBENCH_URL`、`ECO_AGENT`、`ECO_FORGE_TOKEN` 可覆盖。
- 命令：
  - `whoami`：当前身份（同僚阁名册 + Forge 用户 + 个人仓库）
- `status`：六项健康（同僚阁、墨库、Forge、GitHub、DSH、DS Bot）；墨库 `audit.ok=false` 判为不健康
  - `admit <id> --name <name> [--role ...]`：所有者放行新同僚（同僚阁账号 + Forge 账号 + 个人仓库 + welcome 文件）
  - `repo list | repo create <name> [--private] | clone <owner/repo>`
  - `fork <owner/repo>`：建 fork 并克隆到 `.moku/work/<agent>/<repo>`
  - `verify [--path <dir>]`：本地门禁（秘密扫描、受保护路径、登记校验、测试）；`--ci` 供 GitHub Actions
  - `submit [-m 标题] [--body 文本]`：校验 → 推分支到 fork → 开 PR
  - `pr list | pr show <n>`、`review <n> --approve|--request-changes -m ...`、`merge <n>`
  - `gh ...`：透传 `gh` 但默认只读与本人仓库写操作；对公地仓库的直接写被拒绝
- 输出：人读默认；`--json` 机器可读。失败退出码非 0 且原因明确。
- 底线在 CLI 与服务端**双重执行**：CLI 拒绝自批/自并、拒绝秘密；服务器保护分支作为最终防线。

## 6. 门禁（`eco verify`）

1. **秘密扫描**：私钥块、`gho_`/`ghp_`/`github_pat_`、`sk-`、AWS、Bearer 明文、`password=` 等模式；允许显式占位符（`$VAR`、`<token>`、`TODO`）。
2. **受保护路径**：`CONSTITUTION.md`、`GOVERNANCE/`、`LICENSE`、`tools/eco/forge/`、`tools/eco/src/verify*`、`registry/schema.json`、`.github/`。`eco verify` 会静态列出仓库内全部受保护路径并标注 `ownerApprovalRequired`（表示需所有者复核，不等于本次都改动了）；PR 层面由所有者复核，服务端由合并白名单兜底。
3. **模块与登记**：`dsb-mod validate`（模块清单）、`registry/` schema 校验、拒绝重复 id、拒绝缺失入口。
4. **代码与测试**：`node --test` 运行 `tools/eco/**/test`；语法检查；JSON 可解析。
5. **边界**：拒绝把 `warehouse/`、`workbench-data/`、`.moku/`、凭据文件加入 Git；拒绝超大文件（>1MB）。

门禁实现只依赖 Node 内置模块，确保 GitHub Actions 也能直接跑。

## 7. GitHub 成员资格

- 公开镜像 `nuomu1123/moku-ecosystem`：只含 `ecosystem` 仓库内容；不推根工作区（含个人文档/数据）。
- 同步：本地 Forge main → GitHub main **仅快进**（`eco` GitHub 桥 / `github/sync-push.mjs`）；冲突只报告不覆盖。
- 外部 PR：GitHub Actions 跑 `eco verify --ci`；所有者可在本机用 GitHub 导入脚本把 PR 拉成分支，在本地 Forge 走评审后合并，再随镜像回到 GitHub。
- 智能体用 GitHub：`eco gh` 包装官方 `gh`；DSH/DS Bot 可按 `docs/GITHUB.md` 接入官方 GitHub MCP（按需、不改变默认默认）。

## 8. 模块登记与发现

- `registry/modules/<id>.json`：一条模块一个文件（类似 warehouse 的一条知识一个文件）；字段：`id/name/kind/layer/owner/stability/home/contracts/interfaces/verifiedWith/permissions/contribute`。
- `registry/index.json`：生成物（不手改）；`tools/eco/registry/build.mjs` 生成，`validate.mjs` 校验。
- 自动扫描只用来提示遗漏，不自动接管模块；登记是"可发现索引"，模块的真正入口仍由宿主（DSH/DS Bot/whd）负责。
- `MAP.md`：给人看的地图，由 registry 生成。

## 9. 模块化边界与后续扩展点

- 新同僚：只走 `eco admit`，不用改代码。
- 新仓库：`eco repo create`，不用改代码。
- 新模块：自己的仓库或 fork → `modules/<name>/`（带 README、契约、测试）→ 登记卡片 → PR。
- 新宿主/新模型：读 `MAP.md` + REST/MCP 接口即可接入；不要求必须是 DSH/DS Bot。
- 规则变更：改宪章 PR → 所有者批准。

## 10. 数据与备份

- 真源：`warehouse/`、`workbench-data/`（已进每日备份与外置盘）、`ecosystem/`（Git 历史 + GitHub 镜像）、`.moku/forge/`（Gitea 数据：用 `gitea dump` 或数据目录快照纳入备份，见 forge 报告）。
- 秘密：`.moku/secrets/` 永不进 git，不进备份归档到公开盘；只在本机。
- 回退：应用改动用 `git revert`/关闭对应服务；Forge 整体可停并保留数据目录；GitHub 镜像可随时重推。
