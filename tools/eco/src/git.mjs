/**
 * git 子进程封装：
 *   - 认证只在单次命令的环境变量里（GIT_CONFIG_* → http.extraHeader），不写 .git/config、不进 argv；
 *   - GIT_TERMINAL_PROMPT=0，避免交互卡死；
 *   - 输出统一脱敏。
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { CliError, redactSecrets, registerSecret } from './util.mjs';

export function sanitizeRemoteUrl(url) {
  const s = String(url || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return s.replace(/\/\/[^/@]+@/, '//');
  }
}

export function isHttpUrl(url) {
  return /^https?:\/\//i.test(String(url || ''));
}

/** 仅在认证凭据只用于 http(s) 远程时构造 env 覆盖。 */
export function authEnv(username, token) {
  if (!token) return {};
  registerSecret(token);
  const basic = Buffer.from(`${username || 'oauth2'}:${token}`, 'utf8').toString('base64');
  registerSecret(basic);
  return {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
    GIT_CONFIG_KEY_1: 'credential.helper',
    GIT_CONFIG_VALUE_1: '',
  };
}

export function runGit(args, { cwd, env = {}, auth = null, timeoutMs = 90000, allowFail = false } = {}) {
  const fullEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: 'echo',
    ...env,
  };
  if (auth && (auth.token || auth.password)) {
    Object.assign(fullEnv, authEnv(auth.username, auth.token || auth.password));
  } else if (!('GIT_CONFIG_COUNT' in fullEnv)) {
    // 不加认证头，并禁用凭据助手，避免从系统 keychain 意外带出凭据/卡住
    fullEnv.GIT_CONFIG_COUNT = '1';
    fullEnv.GIT_CONFIG_KEY_0 = 'credential.helper';
    fullEnv.GIT_CONFIG_VALUE_0 = '';
  }
  const res = spawnSync('git', args, {
    cwd,
    env: fullEnv,
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  const out = {
    status: res.status ?? (res.error ? 1 : 0),
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    error: res.error || null,
    timedOut: res.error?.code === 'ETIMEDOUT',
  };
  if (res.error) {
    out.stderr += (out.stderr ? '\n' : '') + `无法执行 git：${res.error.message}`;
  }
  out.stderr = redactSecrets(out.stderr);
  out.stdout = redactSecrets(out.stdout);
  if (!allowFail && out.status !== 0) {
    const detail = (out.stderr || out.stdout || '').trim().split(/\r?\n/).slice(-6).join('\n');
    throw new CliError(`git ${args[0]} 失败（退出码 ${out.status}）${detail ? `：\n${detail}` : ''}`);
  }
  return out;
}

export function isGitRepo(dir) {
  try {
    if (!fs.existsSync(dir)) return false;
    const r = runGit(['rev-parse', '--is-inside-work-tree'], { cwd: dir, allowFail: true, timeoutMs: 10000 });
    return r.status === 0 && r.stdout.trim() === 'true';
  } catch {
    return false;
  }
}

export function currentBranch(cwd) {
  const r = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, allowFail: true, timeoutMs: 10000 });
  if (r.status !== 0) return '';
  return r.stdout.trim();
}

export function statusShort(cwd) {
  const r = runGit(['status', '--porcelain'], { cwd, allowFail: true, timeoutMs: 10000 });
  if (r.status !== 0) return [];
  return r.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
}

export function remotes(cwd) {
  const r = runGit(['remote', '-v'], { cwd, allowFail: true, timeoutMs: 10000 });
  const map = {};
  if (r.status !== 0) return map;
  for (const line of r.stdout.split(/\r?\n/)) {
    const m = line.trim().match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)$/);
    if (!m) continue;
    if (!map[m[1]]) map[m[1]] = { name: m[1], url: m[2], pushUrl: m[2] };
    if (m[3] === 'push') map[m[1]].pushUrl = m[2];
  }
  return map;
}

export function gitRemotes(cwd) {
  return Object.values(remotes(cwd));
}

export function lastCommit(cwd) {
  const fmt = runGit(['log', '-1', '--format=%s%n%n%b'], { cwd, allowFail: true, timeoutMs: 10000 });
  if (fmt.status !== 0) return { subject: '', body: '', sha: '' };
  const text = fmt.stdout.replace(/\r\n/g, '\n').trimEnd();
  const idx = text.indexOf('\n');
  const subject = idx >= 0 ? text.slice(0, idx).trim() : text.trim();
  const body = idx >= 0 ? text.slice(idx + 1).trim() : '';
  const sha = runGit(['rev-parse', 'HEAD'], { cwd, allowFail: true, timeoutMs: 10000 }).stdout.trim();
  return { subject, body, sha };
}

/**
 * 解析仓库地址（https / ssh / file / 本地裸仓库）→ { owner, repo, slug }。
 */
export function parseRepoUrl(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  let pathname = '';
  try {
    if (/^[a-z+]+:\/\//i.test(s)) {
      const u = new URL(s);
      pathname = u.pathname;
    } else {
      const m = s.match(/^[^@\s]+@[^:\s]+:(.+)$/); // git@host:owner/repo.git
      if (m) pathname = m[1];
      else pathname = s;
    }
  } catch {
    return null;
  }
  pathname = pathname.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const repo = parts[parts.length - 1];
  const owner = parts[parts.length - 2];
  return { owner, repo, slug: `${owner}/${repo}` };
}

export function ensureEmptyOrCloneableDir(dir) {
  if (!fs.existsSync(dir)) return { exists: false, empty: true };
  const entries = fs.readdirSync(dir).filter((n) => n !== '.' && n !== '..');
  return { exists: true, empty: entries.length === 0, entries };
}

export function gitDirOf(cwd) {
  return path.resolve(cwd);
}
