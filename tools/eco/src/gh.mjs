/**
 * eco gh：官方 gh CLI 的策略包装。
 *   - 策略判断是纯函数（evaluateGhPolicy），可单测；
 *   - 只读查询默认允许；写操作必须能确认属于当前 gh 登录账号自己的仓库，且不是受保护仓库；
 *   - 不重造 GitHub API 客户端，执行时原样透传 gh。
 */
import { spawnSync } from 'node:child_process';
import { CliError, redactSecrets } from './util.mjs';
import { resolveIdentity } from './identity.mjs';
import { parseRepoUrl, gitRemotes } from './git.mjs';
import { COMMAND_HELP } from './help.mjs';

export const help = COMMAND_HELP.gh;

export const PROTECTED_GH_REPOS = ['nuomu1123/moku-ecosystem'];

export function isProtectedGhRepo(slug) {
  const s = String(slug || '').trim().toLowerCase();
  if (!s) return false;
  if (PROTECTED_GH_REPOS.includes(s)) return true;
  return s.startsWith('moku/');
}

const READ_ACTIONS = {
  pr: ['list', 'view', 'diff', 'checks', 'status'],
  repo: ['view', 'list'],
  issue: ['list', 'view', 'status'],
  release: ['list', 'view'],
  run: ['list', 'view'],
  workflow: ['list', 'view'],
  auth: ['status'],
  secret: ['list'],
  variable: ['list'],
  label: ['list'],
  milestone: ['list'],
  cache: ['list'],
  extension: ['list'],
  gist: ['list', 'view'],
  ruleset: ['list', 'view'],
  'ssh-key': ['list'],
  'gpg-key': ['list'],
  org: ['list'],
  project: ['list', 'view'],
  config: ['list', 'get'],
};

const VALUE_FLAGS = new Set([
  '--repo', '-R', '--hostname', '--method', '-X', '--jq', '-q', '--template',
  '--title', '-t', '--body', '-b', '--body-file', '--field', '-f', '--raw-field',
  '-F', '--input', '--base', '-B', '--head', '-H', '--state', '-s', '--label', '-l',
  '--assignee', '-a', '--milestone', '-m', '--limit', '-L', '--search', '--author',
  '--reviewer', '--sort', '--json', '--format', '--visibility', '--description', '-d',
  '--homepage', '--default-branch', '--remote', '--source', '--push', '--team',
  '--add-label', '--remove-label', '--project', '--color', '--name', '--filename',
  '--dir', '--pattern', '--workflow', '--ref', '--event', '--notes', '--tags',
  '--release-notes', '--target', '--manifest', '--output', '--path', '--language',
  '--owner', '--org', '--topic', '--match', '--branch', '--filter', '--status',
]);

/** 把 gh 参数粗粒度解析成位置参数与选项；足够识别命令/动作/仓库归属。 */
export function tokenizeGhArgs(args) {
  const pos = [];
  const opts = {};
  let i = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === '--') { pos.push(...args.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq >= 0) {
        opts[a.slice(2, eq)] = a.slice(eq + 1);
        i += 1;
        continue;
      }
      if (VALUE_FLAGS.has(a)) {
        opts[a.slice(2)] = args[i + 1] ?? '';
        i += 2;
        continue;
      }
      opts[a.slice(2)] = true;
      i += 1;
      continue;
    }
    if (a.startsWith('-') && a.length > 1) {
      if (VALUE_FLAGS.has(a)) {
        opts[a.slice(1)] = args[i + 1] ?? '';
        i += 2;
        continue;
      }
      if (a.length > 2) {
        const eq = a.indexOf('=');
        const head2 = a.slice(0, 2);
        if (eq > 0 && VALUE_FLAGS.has(a.slice(0, eq))) {
          opts[a.slice(1, eq)] = a.slice(eq + 1);
          i += 1;
          continue;
        }
        if (VALUE_FLAGS.has(head2)) {
          opts[head2.slice(1)] = a.slice(2);
          i += 1;
          continue;
        }
      }
      opts[a.replace(/^-+/, '')] = true;
      i += 1;
      continue;
    }
    pos.push(a);
    i += 1;
  }
  return { pos, opts };
}

function pickRepoFromFlags(opts, envRepo) {
  const raw = typeof opts.repo === 'string' ? opts.repo
    : typeof opts.R === 'string' ? opts.R
      : (envRepo || '');
  if (!raw) return null;
  const m = String(raw).trim().match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

function repoFromApiEndpoint(endpoint) {
  const e = String(endpoint || '').replace(/^\/+/, '');
  const m = e.match(/^repos\/([^/]+)\/([^/?#]+)/i);
  if (!m) return null;
  return `${m[1]}/${m[2].replace(/\.git$/i, '')}`;
}

function deny(reason, extra = {}) {
  return { decision: 'deny', allowed: false, reason, ...extra };
}

function allow(reason, extra = {}) {
  return { decision: 'allow', allowed: true, reason, ...extra };
}

/**
 * @param {string[]} args  gh 之后的原始参数
 * @param {{identity?:string|null, login?:string|null, cwdRepo?:string|null, envRepo?:string|null}} context
 */
export function evaluateGhPolicy(args, context = {}) {
  const argv = Array.isArray(args) ? args.map(String) : [];
  const identity = context.identity || null;
  const login = context.login || null;
  const envRepo = context.envRepo || null;
  if (!argv.length || argv[0] === '--help' || argv[0] === '-h' || argv[0] === '--version' || argv[0] === 'version' || argv[0] === 'help') {
    return allow('帮助/版本查询', { command: '', mutation: false });
  }
  if (argv.includes('--help') || argv.includes('-h')) return allow('帮助查询', { command: '', mutation: false });
  const { pos, opts } = tokenizeGhArgs(argv);
  const group = pos[0] || '';
  const action = pos[1] || '';
  const cmd = `${group}${action ? ` ${action}` : ''}`.trim();
  const flagRepo = pickRepoFromFlags(opts, envRepo);
  const targetRepo = flagRepo || context.cwdRepo || null;
  const ownRepo = (slug) => Boolean(slug && login && slug.split('/')[0].toLowerCase() === String(login).toLowerCase() && !isProtectedGhRepo(slug));

  // ── gh api ───────────────────────────────────────────────────────────────
  if (group === 'api') {
    const methodExplicit = typeof opts.method === 'string' ? opts.method : (typeof opts.X === 'string' ? opts.X : null);
    const hasFields = ['field', 'f', 'raw-field', 'F', 'input'].some((k) => k in opts);
    const method = String(methodExplicit || (hasFields ? 'POST' : 'GET')).toUpperCase();
    const endpoint = pos[1] || '';
    if ((method === 'GET' || method === 'HEAD') && !hasFields) {
      return allow(`api 只读请求（${method} ${endpoint || '?'}）`, { command: 'api', mutation: false, method, targetRepo: repoFromApiEndpoint(endpoint) });
    }
    const apiRepo = repoFromApiEndpoint(endpoint);
    if (apiRepo && isProtectedGhRepo(apiRepo)) {
      return deny(`拒绝通过 gh api 修改受保护仓库 ${apiRepo}（${method}）：请走 eco fork → eco submit → 非作者评审 → 所有者合并（eco merge）。`, { command: 'api', mutation: true, method, targetRepo: apiRepo, code: 'protected_repo' });
    }
    if (!identity) {
      return deny('拒绝 gh api 写请求：写操作需要身份（eco --as <id> gh ...）并确认目标仓库属于你本人名下。', { command: 'api', mutation: true, method, code: 'identity_required' });
    }
    if (!apiRepo) {
      return deny(`拒绝 gh api 写请求（${method} ${endpoint || '?'}）：无法从端点确定仓库归属，拿不准时拒绝。请走 eco 命令或仅用只读 GET。`, { command: 'api', mutation: true, method, code: 'owner_unknown' });
    }
    if (!login) {
      return deny(`无法确定当前 gh 登录账号，拒绝修改 ${apiRepo}。`, { command: 'api', mutation: true, method, targetRepo: apiRepo, code: 'login_unknown' });
    }
    if (!ownRepo(apiRepo)) {
      return deny(`拒绝 gh api 修改 ${apiRepo}：只能写当前登录账号 ${login} 名下、且非受保护的仓库；受保护仓库（${PROTECTED_GH_REPOS.join(', ')}、moku/*）请走 eco submit / 所有者合并。`, { command: 'api', mutation: true, method, targetRepo: apiRepo, code: 'foreign_repo' });
    }
    return allow(`允许修改自己的 GitHub 仓库 ${apiRepo}（${method}）`, { command: 'api', mutation: true, method, targetRepo: apiRepo });
  }

  // ── 只读命令 ─────────────────────────────────────────────────────────────
  if (group === 'search') return allow('只读搜索', { command: cmd, mutation: false });
  if (group === 'auth' && action === 'status') return allow('auth status 只读', { command: cmd, mutation: false });
  if (READ_ACTIONS[group] && READ_ACTIONS[group].includes(action)) {
    return allow(`只读命令 ${cmd}`, { command: cmd, mutation: false, targetRepo });
  }

  // ── repo delete：永不放行 ─────────────────────────────────────────────────
  if (group === 'repo' && action === 'delete') {
    return deny('拒绝 gh repo delete：删除仓库不可由 eco gh 透传，请老板在 GitHub 网页或经所有者明确确认后处理。', { command: cmd, mutation: true, targetRepo });
  }
  if (group === 'repo' && action === 'fork') {
    return deny('拒绝 gh repo fork：创建仓库归属无法在本地可靠确认；请在 GitHub 网页操作，或在本地 Forge 使用 eco fork。', { command: cmd, mutation: true, targetRepo });
  }
  if (group === 'auth') {
    return deny(`拒绝 gh auth ${action}：登录/登出/刷新/读取 token 等凭据配置变更不在 eco gh 透传范围；请老板本人操作。`, { command: cmd, mutation: true, code: 'credential_change' });
  }

  // ── 其他（写操作）─────────────────────────────────────────────────────────
  const mutation = true;
  if (group === 'pr' && action === 'merge') {
    if (targetRepo && isProtectedGhRepo(targetRepo)) {
      return deny(`拒绝 gh pr merge 修改受保护仓库 ${targetRepo}：请走 eco 评审流程（eco review / eco merge，仅所有者 lead/nuomu 可合并）。`, { command: cmd, mutation, targetRepo, code: 'protected_repo' });
    }
    if (!targetRepo) {
      return deny('拒绝 gh pr merge：无法确认目标仓库归属，且受保护仓库（nuomu1123/moku-ecosystem、moku/*）禁止直接合并；请走 eco review / eco merge（所有者合并）。', { command: cmd, mutation, code: 'protected_or_unknown' });
    }
  } else if (targetRepo && isProtectedGhRepo(targetRepo)) {
    return deny(`拒绝 ${cmd} 修改受保护仓库 ${targetRepo}：请走 eco fork → eco submit → 非作者评审 → 所有者合并；gh 仅允许只读查询。`, { command: cmd, mutation, targetRepo, code: 'protected_repo' });
  }

  if (!identity) {
    return deny(`拒绝写操作 ${cmd}：需要 eco 身份（--as <id>）并确认目标仓库属于你本人。只读查询不需要身份。`, { command: cmd, mutation, targetRepo, code: 'identity_required' });
  }
  if (!targetRepo) {
    return deny(`拒绝写操作 ${cmd}：无法确定目标仓库归属（请显式加 --repo owner/repo 或设置 GH_REPO）；拿不准时拒绝。`, { command: cmd, mutation, code: 'owner_unknown' });
  }
  const resolved = flagRepo || null;
  if (!resolved && context.cwdRepo && !flagRepo && group !== 'pr') {
    // 对非 pr 写操作，保守要求显式 --repo；pr 命令允许从当前仓库推断
    return deny(`拒绝写操作 ${cmd}：请显式用 --repo owner/repo 指定目标仓库，eco gh 无法仅凭当前目录确认所有权。`, { command: cmd, mutation, targetRepo, code: 'owner_unknown' });
  }
  if (!login) {
    return deny(`无法确定当前 gh 登录账号，拒绝写操作 ${cmd}（目标 ${targetRepo}）。`, { command: cmd, mutation, targetRepo, code: 'login_unknown' });
  }
  if (!ownRepo(targetRepo)) {
    return deny(`拒绝写操作 ${cmd}：目标 ${targetRepo} 不属于当前登录账号 ${login}，或属于受保护仓库（nuomu1123/moku-ecosystem、moku/*）。请走 eco submit / 所有者合并。`, { command: cmd, mutation, targetRepo, code: 'foreign_repo' });
  }
  return allow(`允许写自己的 GitHub 仓库 ${targetRepo}（${cmd}）`, { command: cmd, mutation, targetRepo });
}

function ghBinary() {
  return process.platform === 'win32' ? 'gh.exe' : 'gh';
}

function runGhCapture(args, timeoutMs = 10000) {
  let r = spawnSync(ghBinary(), args, {
    encoding: 'utf8', timeout: timeoutMs, windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1' },
  });
  if (r.error && r.error.code === 'ENOENT' && process.platform === 'win32') {
    r = spawnSync('gh', args, {
      encoding: 'utf8', timeout: timeoutMs, windowsHide: true,
      env: { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1' },
    });
  }
  return r;
}

function detectLogin() {
  const r = runGhCapture(['auth', 'status'], 10000);
  if (r.error) return null;
  const text = `${r.stdout || ''}\n${r.stderr || ''}`;
  const m = text.match(/Logged in to \S+ account (\S+)/);
  return m ? m[1] : null;
}

function detectCwdRepo() {
  try {
    const remotes = gitRemotes(process.cwd());
    for (const r of remotes) {
      if (!/github\.com/i.test(r.url)) continue;
      const p = parseRepoUrl(r.url);
      if (p) return p.slug;
    }
  } catch { /* ignore */ }
  return null;
}

export async function runGh(args, ctx) {
  const envRepo = process.env.GH_REPO || null;
  const cwdRepo = detectCwdRepo();
  let identity = null;
  try {
    identity = resolveIdentity(ctx.cfg, ctx.as);
  } catch { identity = null; }

  let decision = evaluateGhPolicy(args, { identity, login: null, cwdRepo, envRepo });
  if (!decision.allowed && (decision.code === 'login_unknown' || decision.code === 'foreign_repo')) {
    const login = detectLogin();
    if (login) decision = evaluateGhPolicy(args, { identity, login, cwdRepo, envRepo });
  }
  if (!decision.allowed) {
    const err = new CliError(`eco gh 已拒绝：${redactSecrets(decision.reason)}`, { code: decision.code || 'gh_policy_denied' });
    err.ghDecision = decision;
    throw err;
  }

  const tryRun = (bin) => spawnSync(bin, args, { stdio: 'inherit', env: process.env, windowsHide: false });
  let res = tryRun(ghBinary());
  if (res.error && res.error.code === 'ENOENT' && process.platform === 'win32') {
    res = tryRun('gh');
  }
  if (res.error) {
    if (res.error.code === 'ENOENT') throw new CliError('未安装 gh CLI（找不到 gh.exe），无法执行 eco gh');
    throw new CliError(`执行 gh 失败：${redactSecrets(res.error.message)}`);
  }
  return res.status ?? (res.signal ? 1 : 0);
}
