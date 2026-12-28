#!/usr/bin/env node
/**
 * validate.mjs — 校验模块登记表及其生成物。
 * 用法：node tools/eco/registry/validate.mjs [--root <repoRoot>] [--workspace <dir>] [--allow-missing] [--json]
 * 退出码：0 通过；1 有错误。
 */
import { runCli } from "./lib/cli.mjs";

process.exitCode = runCli("validate", process.argv.slice(2), { scriptUrl: import.meta.url });
