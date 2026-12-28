import path from 'node:path';
import { parseFlags, CliError } from '../util.mjs';
import { runVerify } from '../verify/index.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.verify;

export async function run(args, ctx) {
  const { flags, positionals } = parseFlags(args, {
    flags: {
      path: 'string',
      ci: 'boolean',
      'skip-tests': 'boolean',
      'skip-registry': 'boolean',
    },
  });
  if (positionals.length) throw new CliError(`verify 不接受位置参数：${positionals.join(' ')}（用 --path <目录>）`);
  const root = path.resolve(flags.path || process.cwd());
  const result = runVerify({
    root,
    ci: Boolean(flags.ci),
    skipTests: Boolean(flags['skip-tests']),
    skipRegistry: Boolean(flags['skip-registry']),
  });
  if (ctx.json) {
    ctx.printJson(result);
  } else {
    const modeLabel = result.mode === 'git' ? 'git 文件清单' : '目录遍历';
    if (flags.ci) {
      ctx.print(`[eco verify] root=${root} mode=${result.mode} ownerApprovalRequired=${result.ownerApprovalRequired}`);
      for (const c of result.checks) {
        ctx.print(`${c.ok ? 'PASS' : 'FAIL'} ${c.id} — ${c.summary}`);
      }
      ctx.print(`[eco verify] ${result.ok ? 'OK' : 'FAILED'}`);
    } else {
      ctx.print(`eco verify — ${root}（${modeLabel}）`);
      for (const c of result.checks) {
        ctx.print(`${c.ok ? '✓' : '✗'} ${c.id} — ${c.summary}`);
        const details = Array.isArray(c.details) ? c.details : [];
        if (!c.ok || c.id === 'protected-paths') {
          for (const line of details.slice(0, 40)) ctx.print(`    ${line}`);
          if (details.length > 40) ctx.print(`    … 还有 ${details.length - 40} 条`);
        }
      }
      if (result.ownerApprovalRequired) {
        const hits = result.checks.find((c) => c.id === 'protected-paths')?.details || [];
        ctx.print(`⚠ 受保护路径需所有者批准（ownerApprovalRequired=true）：${hits.map((x) => String(x).split(' — ')[0]).join(', ')}`);
      }
      ctx.print(result.ok ? '结果：通过' : `结果：失败（${result.errors.length} 项未通过）`);
    }
  }
  return result.ok ? 0 : 1;
}
