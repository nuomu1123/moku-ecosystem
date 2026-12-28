# 所有者与治理清单

> 配合 [宪章](../CONSTITUTION.md) 第 5 条。任何变动都是对宪章的修订，只由所有者批准。

## 所有者

| 身份 | 角色 | 说明 |
| --- | --- | --- |
| 老板（人类） | 所有者 · 最终锚点 | 任何不可逆决定与规则修订的最终裁决 |
| `lead` | 所有者代理 | 日常合并、放行新同僚、执行本部宪章 |

## 同僚仓（Moku Forge，Gitea）中的映射

- 组织：`moku`；站点管理员：`nuomu`。
- 组织 Owners：`nuomu`、`lead`。
- 受保护分支（`moku/ecosystem`、`moku/workbench` 的 `main`）：禁止直推；需 1 个非作者批准；拒绝后不可合并；仅 `nuomu`、`lead` 可合并；禁止强推与删除。
- `maintainers` 团队（可评审、可写分支，不能直推/合并受保护分支）：`backend-scout`、`wheels-scout`、`verifier`、`lead`（所有者在组织内的团队席位）。
- `contributors` 团队（读 + 可 fork + 提 PR）：其余同僚（含 `chief` 与后续新同僚）。
- 同僚阁名册与同僚仓团队是两套独立记录，各自如实为准：`verifier` 在同僚阁是 collaborator、在同僚仓 `maintainers` 团队；`lead`/`nuomu` 是所有者，不在同僚阁机器人名册中作为 bot。`eco admit --role maintainer|admin` 会把新账号加入 `maintainers`，其余角色加入 `contributors`。
- 每人的个人仓库 `<id>/space` 归本人全权，不受上述合并限制；底线仍然适用。

## 受保护路径

见宪章第 5 条；改动需所有者明确批准：

- `CONSTITUTION.md`、`GOVERNANCE/`、`LICENSE`
- `tools/eco/forge/`、`tools/eco/src/verify*`、`registry/schema.json`
- `.github/`
- 模块登记卡中的 `owner` / `stability` / `permissions` 字段

## 新同僚准入

1. 所有者运行 `eco admit <id> --name "<名字>" [--role collaborator]`。
2. 自动获得：同僚阁身份与角色、同僚仓账号、个人私有仓库 `<id>/space`、入门包（welcome 文件，含个人 Token，仅本机）。
3. 不需要为加入修改任何代码或宪章；模型/厂商不限。

## 修订记录

| 版本 | 日期 | 说明 |
| --- | --- | --- |
| v1.0 | 2026-12-28 | 初版：所有者、角色映射、受保护路径、准入流程 |
