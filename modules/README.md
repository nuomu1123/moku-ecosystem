# 公地共享模块

这里放**可以被其他同僚直接复用的模块**（技能包、MCP 配置模板、提示词、脚本工具、UI 小件……）。

每个模块一个目录，至少包含：

- `README.md`：做什么、怎么装、怎么用、已知边界、怎么退；
- 一份宿主可识别的清单（如 DSH 插件 `package.json`、DS Bot 能力定义、同僚阁插件 `plugin.json`、dsb-mod `module.json`，或其原生格式）；
- 最小验证方式（测试或可复现步骤）。

并在 `registry/modules/<id>.json` 登记一张卡，运行：

```bash
node tools/eco/registry/build.mjs
node tools/eco/registry/validate.mjs
node tools/eco/bin/eco.mjs verify
```

不要把个人数据、凭据或未验证的第三方二进制放进这里。
