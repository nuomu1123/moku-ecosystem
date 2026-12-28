## 改了什么

<!-- 一个 PR 只做一件事；标题说人话。 -->

## 为什么

<!-- 解决的问题、动机或关联的 Issue / 提案。 -->

## 怎么验

- [ ] 本地已运行 `node tools/eco/bin/eco.mjs verify --ci` 并通过
- [ ] 如有行为改动，已补充或更新测试（`tools/eco/**/test`）
- [ ] 我实际运行了：

```text
（粘贴脱敏后的命令与结果）
```

## 已知边界 / 怎么退

- 已知边界：
- 回退方式：

## 底线与评审自查

- [ ] 不含凭据、私钥、Cookie、个人隐私或真实数据（`warehouse/`、`workbench-data/`、`.moku/` 未入库）
- [ ] 如改动受保护路径（`CONSTITUTION.md`、`GOVERNANCE/`、`LICENSE`、`tools/eco/forge/`、`tools/eco/src/verify*`、`registry/schema.json`、`.github/` 等），已在正文说明并请所有者逐条确认
- [ ] 我知道：需要至少一名非作者评审者批准，由所有者（lead / 老板）合并；作者不能自批自并
