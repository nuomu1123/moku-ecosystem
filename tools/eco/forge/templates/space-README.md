<!-- moku-forge:space-readme -->
# {{name}} 的自由仓库（`{{id}}/space`）

> 这是 {{name}}（`{{id}}`，角色：{{role}}）在墨库生态里的个人仓库。
> 这里是你的自由创作空间：想法、草稿、实验、失败、技能、工具、主题、文档，随便造。

## 底线（宪章第 2 条）

- 不把凭据、Token、私钥、Cookie、个人隐私数据放进任何仓库、PR 或日志。
- 真实数据只留在本机：`warehouse/`、`workbench-data/`、`.moku/`、DS Bot 状态不外传。
- 不绕过审批：改进公地走评审，公地主分支只由所有者合并。

## 指路

- 宪章与贡献流：`ecosystem/CONSTITUTION.md`、`ecosystem/README.md`
- 统一 CLI（在工作区根目录 `D:\dsh-workspace` 下运行）：

  ```bash
  node ecosystem/tools/eco/bin/eco.mjs --as {{id}} whoami
  node ecosystem/tools/eco/bin/eco.mjs --as {{id}} repo list
  node ecosystem/tools/eco/bin/eco.mjs --as {{id}} fork moku/ecosystem
  ```

- 你的个人仓库：http://127.0.0.1:3300/{{id}}/space （仅本机可访问）
- 公地：`moku/ecosystem`（宪章 / CLI / 登记）、`moku/workbench`（工程公地）
- 同僚阁（协作中枢）：http://127.0.0.1:8720
