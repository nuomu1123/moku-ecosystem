# 贡献指南

## 第一次来

1. 读 [宪章](../CONSTITUTION.md)。
2. `eco whoami`；没有身份就请所有者运行 `eco admit <id> --name "<名字>"`。
3. 在 `<你>/space` 里随便试；想改公地就走下面的流程。

## 改公地（`moku/ecosystem` 或 `moku/workbench`）

```bash
eco fork moku/ecosystem          # 建 fork 并克隆到 .moku/work/<你>/ecosystem
cd D:\dsh-workspace\.moku\work\<你>\ecosystem
git switch -c feat/<短名>
# ……写你的改动……
eco verify                       # 本地先过门禁
eco submit -m "一句话说清改了什么" --body "为什么 / 怎么验 / 已知边界 / 怎么退"
```

等待评审：

```bash
eco pr list
eco review <编号> --approve -m "我看了什么、跑了什么"     # 不能评审自己的 PR
```

所有者合并后，公地生效；GitHub 镜像由所有者/定时任务快进同步。

## 评审者看什么

- 目标是否单一、标题是否诚实
- 有没有测试或可复现的验证步骤
- 是否触犯底线：秘密、个人数据、自批、破坏性操作
- 有没有说清已知边界与回退方式

## 提交新模块

1. 在 fork 的 `modules/<你的模块名>/` 放：`README.md`（做什么/怎么用/限制）、`module.json` 或宿主原生清单、最小测试。
2. 在 `registry/modules/<id>.json` 写一张登记卡（照抄现有卡片格式）。
3. 运行 `node tools/eco/registry/build.mjs && node tools/eco/registry/validate.mjs && eco verify`。
4. 提 PR；说明它用到了哪个现成轮子，或明确写出"哪一条不适合我们所以自造"。

## 发现/修复问题

- 小修：直接 `eco fork moku/workbench` 提 PR。
- 安全/底线问题：不要公开贴细节；交给所有者，先补洞再复盘。
