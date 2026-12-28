#!/usr/bin/env node
/**
 * build.mjs — 由 registry/modules/*.json 生成 registry/index.json 与 MAP.md。
 * 用法：node tools/eco/registry/build.mjs [--root <repoRoot>] [--workspace <dir>] [--allow-missing] [--json]
 */
import { runCli } from "./lib/cli.mjs";

process.exitCode = runCli("build", process.argv.slice(2), { scriptUrl: import.meta.url });
