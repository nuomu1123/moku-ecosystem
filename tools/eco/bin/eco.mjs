#!/usr/bin/env node
/**
 * eco —— 墨库生态统一 CLI 入口。
 * 用法：node ecosystem/tools/eco/bin/eco.mjs <command> [options]
 * 零第三方依赖；仅使用 Node >=20 内置模块。
 */
import { main } from '../src/cli.mjs';

const code = await main(process.argv.slice(2));
process.exitCode = code;
