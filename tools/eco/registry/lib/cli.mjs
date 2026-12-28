/**
 * cli.mjs — build / validate 的公共 CLI 外壳（薄；核心逻辑在 registry.mjs）。
 * 退出码：0 通过；1 校验/构建失败或参数错误。
 * --json 时 stdout 只输出 {ok, errors, warnings, count}，人读信息一律不混进 stdout。
 */
import path from "node:path";
import { defaultRepoRoot, parseCliArgs, UsageError } from "./args.mjs";
import { buildRegistry, validateRegistry } from "./registry.mjs";

const USAGE = {
  build: [
    "用法：node tools/eco/registry/build.mjs [--root <ecosystem 仓库根>] [--workspace <工作区根>] [--allow-missing] [--json]",
    "",
    "  读取 <root>/registry/modules/*.json，校验通过后生成 <root>/registry/index.json 与 <root>/MAP.md。",
    "  校验不通过时不写入任何文件；同样的输入总是得到逐字节相同的输出（无时间戳）。",
    "",
    "  --root <dir>       ecosystem 仓库根；默认：本脚本所在仓库根（tools/eco/registry/ 的上三级）",
    "  --workspace <dir>  工作区根（workspace-path 的解析基准）；默认向上寻找同时含 warehouse/ 与 tools/whd/ 的祖先，或读环境变量 ECO_WORKSPACE",
    "  --allow-missing    并行建设中缺失的本地路径降级为警告（CI 无工作区时也用它）；默认严格失败",
    "  --json             输出 {ok, errors, warnings, count}",
  ].join("\n"),
  validate: [
    "用法：node tools/eco/registry/validate.mjs [--root <ecosystem 仓库根>] [--workspace <工作区根>] [--allow-missing] [--json]",
    "",
    "  校验登记卡的 JSON 可解析、schema、id 唯一与文件名一致、related 引用存在、本地路径存在、无秘密，",
    "  并检查 registry/index.json 与 MAP.md 是否与 build 输出一致。",
    "",
    "  --root <dir>       ecosystem 仓库根；默认：本脚本所在仓库根（tools/eco/registry/ 的上三级）",
    "  --workspace <dir>  工作区根（workspace-path 的解析基准）；默认向上寻找同时含 warehouse/ 与 tools/whd/ 的祖先，或读环境变量 ECO_WORKSPACE",
    "  --allow-missing    并行建设中缺失的本地路径降级为警告（CI 无工作区时也用它）；默认严格失败",
    "  --json             输出 {ok, errors, warnings, count}",
    "",
    "  退出码：0 通过；1 有错误。",
  ].join("\n"),
};

/**
 * @param {"build"|"validate"} mode
 * @param {string[]} argv
 * @param {{scriptUrl: string, stdout?: NodeJS.WritableStream, stderr?: NodeJS.WritableStream, env?: NodeJS.ProcessEnv}} io
 * @returns {number} 退出码
 */
export function runCli(mode, argv, { scriptUrl, stdout = process.stdout, stderr = process.stderr, env = process.env }) {
  let args;
  try {
    args = parseCliArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`eco-registry: ${error.message}\n${USAGE[mode]}\n`);
      return 1;
    }
    throw error;
  }
  if (args.help) {
    stdout.write(`${USAGE[mode]}\n`);
    return 0;
  }

  const root = args.root ? path.resolve(args.root) : defaultRepoRoot(scriptUrl);
  const workspaceRoot = args.workspace || env.ECO_WORKSPACE || null;

  let result;
  try {
    result =
      mode === "build"
        ? buildRegistry({ root, workspaceRoot, allowMissing: args.allowMissing })
        : validateRegistry({ root, workspaceRoot, allowMissing: args.allowMissing, checkFreshness: true });
  } catch (error) {
    stderr.write(`eco-registry: 内部错误：${error && error.stack ? error.stack : String(error)}\n`);
    return 1;
  }

  const publicResult = {
    ok: result.ok,
    errors: result.errors,
    warnings: result.warnings,
    count: result.count,
  };

  if (args.json) {
    stdout.write(`${JSON.stringify(publicResult, null, 2)}\n`);
    return result.ok ? 0 : 1;
  }

  for (const warning of result.warnings) {
    stdout.write(`! [${warning.code}] ${warning.file}: ${warning.message}\n`);
  }
  if (result.ok) {
    if (mode === "build") {
      stdout.write(
        `✓ 已生成 registry/index.json 与 MAP.md：${result.count} 张登记卡，${result.warnings.length} 个警告\n`,
      );
    } else {
      stdout.write(
        `✓ 登记表校验通过：${result.count} 张登记卡，0 个错误，${result.warnings.length} 个警告\n`,
      );
    }
    return 0;
  }
  for (const error of result.errors) {
    stdout.write(`✗ [${error.code}] ${error.file}: ${error.message}\n`);
  }
  if (mode === "build") {
    stdout.write(
      `✗ 构建失败：${result.count} 张登记卡，${result.errors.length} 个错误，${result.warnings.length} 个警告（未写入任何生成物）\n`,
    );
  } else {
    stdout.write(
      `✗ 登记表校验失败：${result.count} 张登记卡，${result.errors.length} 个错误，${result.warnings.length} 个警告\n`,
    );
  }
  return 1;
}
