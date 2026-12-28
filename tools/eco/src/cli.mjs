/**
 * CLI 入口逻辑（可被测试直接 import）：解析全局参数 → 分发命令 → 统一错误/JSON 输出。
 */
import { loadConfig } from './config.mjs';
import { CliError, extractGlobalArgs, redactSecrets } from './util.mjs';
import { GLOBAL_HELP, COMMAND_HELP } from './help.mjs';
import * as verifyCmd from './commands/verify.mjs';
import * as statusCmd from './commands/status.mjs';
import * as whoamiCmd from './commands/whoami.mjs';
import * as admitCmd from './commands/admit.mjs';
import * as repoCmd from './commands/repo.mjs';
import * as submitCmd from './commands/submit.mjs';
import * as prCmd from './commands/pr.mjs';
import * as reviewCmd from './commands/review.mjs';
import * as mergeCmd from './commands/merge.mjs';
import * as ghMod from './gh.mjs';

const COMMANDS = {
  verify: { run: verifyCmd.run, help: verifyCmd.help },
  status: { run: statusCmd.run, help: statusCmd.help },
  whoami: { run: whoamiCmd.run, help: whoamiCmd.help },
  admit: { run: admitCmd.run, help: admitCmd.help },
  repo: { run: repoCmd.runRepo, help: repoCmd.help },
  clone: { run: repoCmd.runClone, help: repoCmd.help },
  fork: { run: repoCmd.runFork, help: COMMAND_HELP.fork },
  submit: { run: submitCmd.run, help: submitCmd.help },
  pr: { run: prCmd.runPr, help: prCmd.help },
  review: { run: reviewCmd.run, help: reviewCmd.help },
  merge: { run: mergeCmd.run, help: mergeCmd.help },
  gh: { run: ghMod.runGh, help: COMMAND_HELP.gh, rawArgs: true },
};

const KNOWN_COMMANDS = Object.keys(COMMANDS).sort();

export async function main(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout || process.stdout;
  const stderr = io.stderr || process.stderr;
  let global;
  let rest;
  try {
    ({ global, rest } = extractGlobalArgs(argv));
  } catch (e) {
    stderr.write(`✗ ${redactSecrets(e.message || String(e))}\n`);
    return 1;
  }
  if (global.help && (rest.length === 0 || rest[0] === 'help')) {
    stdout.write(`${GLOBAL_HELP}\n`);
    return 0;
  }
  if (rest.length === 0) {
    stdout.write(`${GLOBAL_HELP}\n`);
    return 0;
  }
  const command = rest[0];
  const args = rest.slice(1);
  const cfg = loadConfig();
  const ctx = {
    cfg,
    as: global.as || null,
    json: Boolean(global.json),
    env: process.env,
    print: (line = '') => stdout.write(`${line}\n`),
    printJson: (obj) => stdout.write(`${JSON.stringify(obj, null, 2)}\n`),
  };

  try {
    if (command === 'help') {
      if (!args.length) { stdout.write(`${GLOBAL_HELP}\n`); return 0; }
      const key = args[0];
      const h = COMMAND_HELP[key] || COMMANDS[key]?.help;
      if (!h) throw new CliError(`未知命令：${key}（可用命令：${KNOWN_COMMANDS.join(', ')}, help）`);
      stdout.write(`${h}\n`);
      return 0;
    }
    const spec = COMMANDS[command];
    if (!spec) {
      throw new CliError(`未知命令：${command}（可用命令：${KNOWN_COMMANDS.join(', ')}, help；用 eco --help 查看用法）`, { code: 'unknown_command' });
    }
    if (global.help) {
      stdout.write(`${spec.help || GLOBAL_HELP}\n`);
      return 0;
    }
    const code = await spec.run(args, ctx);
    return typeof code === 'number' ? code : 0;
  } catch (e) {
    const message = redactSecrets(e?.message || String(e));
    const code = e?.code || (e?.name === 'ApiError' ? 'api_error' : 'error');
    if (global.json) {
      const payload = { ok: false, error: { code, message } };
      if (e?.admit) {
        payload.steps = e.admit.steps;
        payload.failedAt = e.admit.failedAt;
        payload.hint = e.admit.hint;
      }
      if (e?.verify) {
        payload.verify = {
          ok: e.verify.ok,
          ownerApprovalRequired: e.verify.ownerApprovalRequired,
          errors: e.verify.errors,
          checks: e.verify.checks,
        };
      }
      stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    } else {
      stderr.write(`✗ ${message}\n`);
      if (e?.admit?.hint) stderr.write(`${e.admit.hint}\n`);
    }
    return e?.exitCode || 1;
  }
}
