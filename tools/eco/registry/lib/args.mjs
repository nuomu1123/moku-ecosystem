/**
 * args.mjs — build.mjs / validate.mjs 共用的命令行参数解析与默认仓库根。
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = "UsageError";
  }
}

/**
 * @returns {{root: string|null, workspace: string|null, json: boolean, allowMissing: boolean, help: boolean}}
 */
export function parseCliArgs(argv) {
  const args = {
    root: null,
    workspace: null,
    json: false,
    allowMissing: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--json") {
      args.json = true;
    } else if (token === "--allow-missing") {
      args.allowMissing = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--root" || token === "--workspace") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new UsageError(`${token} 需要一个目录参数`);
      }
      args[token.slice(2)] = value;
      i += 1;
    } else if (token.startsWith("--root=") || token.startsWith("--workspace=")) {
      const eq = token.indexOf("=");
      const key = token.slice(2, eq);
      const value = token.slice(eq + 1);
      if (!value) throw new UsageError(`${token.slice(0, eq + 1)} 后缺少目录参数`);
      args[key] = value;
    } else {
      throw new UsageError(`未知参数：${token}`);
    }
  }
  return args;
}

/**
 * 默认的 ecosystem 仓库根：本脚本位于 <repo>/tools/eco/registry/，向上三级即仓库根。
 */
export function defaultRepoRoot(scriptUrl) {
  return path.resolve(path.dirname(fileURLToPath(scriptUrl)), "../../..");
}
