<!-- 权限底线实测记录：由 tools/eco/forge/e2e.mjs 生成；非权限流试验请勿混入 -->
# 墨库同僚仓权限底线实测记录（forge e2e）

本文用于验证本地同僚仓的分支保护、非作者评审与所有者合并流程。每次试验追加一节，不覆盖历史。

底线：贡献者不能直接推送 `moku/ecosystem` 的 `main`，不能自批，不能合并；公地改动须经非作者评审、由所有者合并。

## 试验 forge-e2e-20261229-001238

- 时间：2026-12-28T16:12:38.801Z
- 作者：chat-dev（contributor，经 fork `chat-dev/ecosystem` 的分支提交）
- 评审：backend-scout（maintainer）批准；合并：lead（owner）
- 验证：贡献者不能直推 `moku/ecosystem` main；作者不能自批；贡献者与 maintainer 都不能合并；仅合并白名单内的 lead 合并成功
- 性质：权限底线试验件，由 `ecosystem/tools/eco/forge/e2e.mjs` 自动生成；正式提交由 lead 统一完成

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
