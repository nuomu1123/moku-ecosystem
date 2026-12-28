import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ECO_BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'eco.mjs');
export const ECO_SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');

export function makeTempDir(prefix = 'eco-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function rmrf(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

export function writeFile(dir, rel, content) {
  const abs = path.join(dir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
  return abs;
}

/** 构造一个干净的子进程环境（去掉宿主上可能存在的 ECO_ 与 WHD_ 前缀凭据变量）。 */
export function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(ECO_|WHD_|GH_TOKEN$|GITHUB_TOKEN$|GH_REPO$|GH_ENTERPRISE_TOKEN$)/i.test(k)) continue;
    env[k] = v;
  }
  return { ...env, NO_COLOR: '1', ...extra };
}

export function runCli(args, { env = {}, cwd, timeoutMs = 180000 } = {}) {
  const r = spawnSync(process.execPath, [ECO_BIN, ...args], {
    cwd: cwd || process.cwd(),
    env: cleanEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  return { code: r.status ?? (r.error ? 1 : 0), stdout: r.stdout || '', stderr: r.stderr || '', error: r.error || null };
}

/** 异步版 runCli：当测试进程里还跑着 mock HTTP 服务器时必须用它（spawnSync 会阻塞事件循环）。 */
export function runCliAsync(args, { env = {}, cwd, timeoutMs = 180000 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [ECO_BIN, ...args], {
      cwd: cwd || process.cwd(),
      env: cleanEnv(env),
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* ignore */ } }, timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr, error: timedOut ? new Error('CLI 超时') : null });
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: 1, stdout, stderr, error: e });
    });
  });
}

export function runGit(args, cwd, extraEnv = {}) {
  const r = spawnSync('git', args, {
    cwd,
    env: cleanEnv({
      GIT_TERMINAL_PROMPT: '0',
      GIT_AUTHOR_NAME: 'eco-test',
      GIT_AUTHOR_EMAIL: 'eco-test@example.invalid',
      GIT_COMMITTER_NAME: 'eco-test',
      GIT_COMMITTER_EMAIL: 'eco-test@example.invalid',
      ...extraEnv,
    }),
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败：${r.stderr || r.stdout || r.error?.message}`);
  }
  return r.stdout || '';
}

export function initGitRepo(dir, { branch = 'main', files = {} } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  runGit(['init', '-b', branch], dir);
  runGit(['config', 'user.name', 'eco-test'], dir);
  runGit(['config', 'user.email', 'eco-test@example.invalid'], dir);
  for (const [rel, content] of Object.entries(files)) writeFile(dir, rel, content);
  if (Object.keys(files).length) {
    runGit(['add', '-A'], dir);
    runGit(['commit', '-m', 'init'], dir);
  }
  return dir;
}

export function createBareWithSeed(barePath, seedFiles = { 'README.md': '# seed\n' }) {
  const tmp = makeTempDir('eco-seed-');
  initGitRepo(tmp, { files: seedFiles });
  fs.mkdirSync(path.dirname(barePath), { recursive: true });
  runGit(['init', '--bare', '-b', 'main', barePath], path.dirname(barePath));
  runGit(['push', barePath, 'HEAD:refs/heads/main'], tmp);
  rmrf(tmp);
  return barePath;
}

/**
 * 启动 mock HTTP 服务器。handler(req, body, ctx) → {status?, body?} 或直接对象。
 * 请求体自动 JSON 解析；记录所有请求。
 */
export async function startMock(handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    let body = null;
    if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
    const url = new URL(req.url, 'http://127.0.0.1');
    const entry = {
      method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams),
      headers: req.headers, body, raw,
    };
    requests.push(entry);
    let out;
    try {
      out = await handler(entry, { requests, url });
    } catch (e) {
      out = { status: 500, body: { message: String(e.message || e) } };
    }
    if (!out) out = { status: 404, body: { message: `mock 未实现：${req.method} ${url.pathname}` } };
    const status = out.status || 200;
    const payload = out.body === undefined ? null : out.body;
    const text = payload === null ? (out.text || '') : (typeof payload === 'string' ? payload : JSON.stringify(payload));
    res.writeHead(status, { 'content-type': typeof payload === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8' });
    res.end(text);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
    find: (method, pathname) => requests.find((r) => r.method === method && r.path === pathname),
    filter: (method, pathname) => requests.filter((r) => r.method === method && r.path === pathname),
  };
}

export function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export function makeFakeToken(prefix = 'wbk') {
  // 运行期拼出测试用假 token，避免测试源码本身触发秘密扫描
  return `${prefix}_${'T'.repeat(8)}${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}
