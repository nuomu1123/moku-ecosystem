import fs from 'node:fs';
import path from 'node:path';
import { parseFlags, CliError } from '../util.mjs';
import { workDirFor, forgeCloneUrl } from '../config.mjs';
import { resolveIdentity, requireForgeToken } from '../identity.mjs';
import { ForgeClient } from '../forge.mjs';
import { runGit, isGitRepo, remotes, sanitizeRemoteUrl, parseRepoUrl } from '../git.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.repo;

export function parseSlug(slug, label = '仓库') {
  const s = String(slug || '').trim().replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length !== 2) throw new CliError(`${label} 写法应为 owner/repo，收到：${JSON.stringify(slug)}`);
  const [owner, repo] = parts;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new CliError(`${label} 含有非法字符：${JSON.stringify(slug)}`);
  }
  return { owner, repo, slug: `${owner}/${repo}` };
}

export function normalizeRepo(r) {
  return {
    name: r.name,
    full_name: r.full_name || r.fullName,
    private: Boolean(r.private),
    fork: Boolean(r.fork),
    clone_url: sanitizeRemoteUrl(r.clone_url || ''),
    html_url: r.html_url || '',
    default_branch: r.default_branch || 'main',
    updated_at: r.updated_at || '',
  };
}

export async function runRepo(args, ctx) {
  const { cfg } = ctx;
  const sub = args[0];
  if (!sub || sub === '--help' || sub === '-h') {
    ctx.print(help);
    return 0;
  }
  const id = resolveIdentity(cfg, ctx.as);
  const token = requireForgeToken(cfg, id);
  const auth = { kind: 'bearer', token };
  const forge = new ForgeClient(cfg);
  const rest = args.slice(1);

  if (sub === 'list') {
    const { positionals } = parseFlags(rest, { flags: {} });
    if (positionals.length) throw new CliError(`repo list 不接受位置参数：${positionals.join(' ')}`);
    const raw = await forge.listMyRepos(auth);
    const repos = raw.map(normalizeRepo);
    if (ctx.json) {
      ctx.printJson({ ok: true, identity: id, repos });
      return 0;
    }
    if (!repos.length) ctx.print('（还没有仓库；用 eco repo create <name> 创建一个）');
    else {
      ctx.print(`${id} 的个人仓库（${repos.length}）：`);
      for (const r of repos) {
        ctx.print(`- ${r.full_name}${r.private ? '（私有）' : '（公开）'}${r.fork ? '（fork）' : ''}  ${r.html_url}`);
      }
    }
    return 0;
  }

  if (sub === 'create') {
    const { flags, positionals } = parseFlags(rest, {
      flags: { private: 'boolean', description: 'string' },
    });
    if (positionals.length !== 1) throw new CliError('用法：eco repo create <name> [--private] [--description <说明>]');
    const name = positionals[0];
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) {
      throw new CliError(`仓库名不合法：${JSON.stringify(name)}（字母数字开头，可含 . _ -）`);
    }
    const repo = await forge.createRepo(auth, {
      name,
      private: Boolean(flags.private),
      description: flags.description || '',
      auto_init: true,
      default_branch: 'main',
    });
    const out = normalizeRepo({ ...repo, full_name: repo.full_name || `${id}/${name}` });
    if (ctx.json) {
      ctx.printJson({ ok: true, repo: out });
      return 0;
    }
    ctx.print(`已创建仓库：${out.full_name}（${out.private ? '私有' : '公开'}）`);
    ctx.print(`地址：${out.html_url}`);
    return 0;
  }

  if (sub === 'clone') {
    const { flags, positionals } = parseFlags(rest, { flags: { dir: 'string' } });
    if (positionals.length !== 1) throw new CliError('用法：eco repo clone <owner/repo> [--dir <目录>]');
    return cloneRepo(flags, positionals, ctx, { id, token, auth, forge });
  }

  throw new CliError(`未知 repo 子命令：${sub}（可用：list | create | clone）`);
}

async function cloneRepo(flags, positionals, ctx, { id, token, auth, forge }) {
  const { cfg } = ctx;
  const { owner, repo, slug } = parseSlug(positionals[0]);
  const workDir = workDirFor(cfg, id);
  const target = flags.dir ? path.resolve(flags.dir) : path.join(workDir, repo);

  let info = null;
  try {
    info = await forge.getRepo(owner, repo, auth);
  } catch (e) {
    if (e.status !== 404) throw e;
    throw new CliError(`找不到仓库 ${slug}（或当前身份 ${id} 无权访问）`);
  }
  const remote = sanitizeRemoteUrl(info.clone_url || forgeCloneUrl(cfg, slug));
  const reused = reuseExistingClone(target, remote, slug);
  if (reused) {
    recordClone(ctx, { ok: true, path: target, remote, repo: slug, reused: true });
    return 0;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  runGit(['clone', remote, target], {
    cwd: path.dirname(target),
    auth: { username: id, token },
    timeoutMs: 120000,
  });
  // 确保 origin 不含任何凭据
  runGit(['remote', 'set-url', 'origin', remote], { cwd: target, allowFail: true, timeoutMs: 10000 });
  recordClone(ctx, { ok: true, path: target, remote, repo: slug, reused: false });
  return 0;
}

function reuseExistingClone(target, remote, slug) {
  if (!fs.existsSync(target)) return false;
  const entries = fs.readdirSync(target);
  if (!isGitRepo(target)) {
    if (entries.length === 0) {
      fs.rmdirSync(target);
      return false;
    }
    throw new CliError(`目标目录已存在且不是 git 仓库：${target}`);
  }
  const rem = remotes(target);
  const urls = Object.values(rem).flatMap((r) => [r.url, r.pushUrl]).map(sanitizeRemoteUrl);
  const parseSlugOfUrl = urls.map(parseRepoUrl).filter(Boolean);
  if (!parseSlugOfUrl.some((u) => u.slug.toLowerCase() === slug.toLowerCase())) {
    throw new CliError(`目标目录已是其他仓库的克隆：${target}`);
  }
  return true;
}

function recordClone(ctx, data) {
  if (ctx.json) {
    ctx.printJson(data);
    return;
  }
  ctx.print(`${data.reused ? '复用已有克隆' : '已克隆'}：${data.repo}`);
  ctx.print(`目录：${data.path}`);
  ctx.print(`origin：${data.remote}`);
}

// ── fork ──────────────────────────────────────────────────────────────────

export async function runClone(args, ctx) {
  // eco clone <owner/repo> 等价于 eco repo clone
  return runRepo(['clone', ...args], ctx);
}

export async function runFork(args, ctx) {
  const { cfg } = ctx;
  const { flags, positionals } = parseFlags(args, { flags: { dir: 'string' } });
  if (positionals.length !== 1) throw new CliError('用法：eco fork <owner/repo> [--dir <目录>]');
  const upstreamSlug = parseSlug(positionals[0]);
  const id = resolveIdentity(cfg, ctx.as);
  if (upstreamSlug.owner === id) throw new CliError(`不能 fork 自己的仓库 ${upstreamSlug.slug}`);
  const token = requireForgeToken(cfg, id);
  const auth = { kind: 'bearer', token };
  const forge = new ForgeClient(cfg);

  // 上游信息
  let upstreamInfo = null;
  try {
    upstreamInfo = await forge.getRepo(upstreamSlug.owner, upstreamSlug.repo, auth);
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  const upstreamClone = sanitizeRemoteUrl(upstreamInfo?.clone_url || forgeCloneUrl(cfg, upstreamSlug.slug));

  // 已存在 fork？
  let fork = null;
  let reusedFork = false;
  try {
    const existing = await forge.getRepo(id, upstreamSlug.repo, auth);
    if (existing) {
      if (existing.fork === false && !existing.parent) {
        throw new CliError(`你名下已有同名仓库 ${id}/${upstreamSlug.repo}，但它不是 ${upstreamSlug.slug} 的 fork；请先改名。`);
      }
      fork = existing;
      reusedFork = true;
    }
  } catch (e) {
    if (e.status !== 404) throw e;
  }
  if (!fork) {
    try {
      fork = await forge.forkRepo(upstreamSlug.owner, upstreamSlug.repo, auth);
    } catch (e) {
      if (e.status === 409) {
        fork = await forge.getRepo(id, upstreamSlug.repo, auth);
        reusedFork = true;
      } else throw e;
    }
  }
  const forkSlug = fork.full_name || `${id}/${upstreamSlug.repo}`;
  const forkClone = sanitizeRemoteUrl(fork.clone_url || forgeCloneUrl(cfg, forkSlug));
  const forkWeb = fork.html_url || `${cfg.forgeUrl}/${forkSlug}`;
  const workDir = workDirFor(cfg, id);
  const target = flags.dir ? path.resolve(flags.dir) : path.join(workDir, upstreamSlug.repo);

  let reusedClone = false;
  if (fs.existsSync(target)) {
    if (!isGitRepo(target)) {
      const entries = fs.readdirSync(target);
      if (entries.length) throw new CliError(`目标目录已存在且不是 git 仓库：${target}`);
      fs.rmdirSync(target);
    } else {
      const rem = remotes(target);
      const urls = Object.values(rem).flatMap((r) => [r.url, r.pushUrl]).map(sanitizeRemoteUrl);
      const parsed = urls.map(parseRepoUrl).filter(Boolean);
      if (!parsed.some((u) => u.slug.toLowerCase() === forkSlug.toLowerCase())) {
        throw new CliError(`目标目录已是其他仓库的克隆：${target}（不是 ${forkSlug}）`);
      }
      reusedClone = true;
    }
  }
  if (!reusedClone) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    runGit(['clone', forkClone, target], {
      cwd: path.dirname(target),
      auth: { username: id, token },
      timeoutMs: 120000,
    });
    runGit(['remote', 'set-url', 'origin', sanitizeRemoteUrl(forkClone)], { cwd: target, allowFail: true, timeoutMs: 10000 });
  }
  // upstream remote（已存在则确保 URL 正确）
  const rem = remotes(target);
  if (!rem.upstream) {
    runGit(['remote', 'add', 'upstream', upstreamClone], { cwd: target, allowFail: true, timeoutMs: 10000 });
  }

  const data = {
    ok: true,
    identity: id,
    path: target,
    upstream: { slug: upstreamSlug.slug, clone_url: upstreamClone },
    fork: { slug: forkSlug, clone_url: sanitizeRemoteUrl(forkClone), web_url: forkWeb },
    reusedFork,
    reusedClone,
  };
  if (ctx.json) {
    ctx.printJson(data);
    return 0;
  }
  ctx.print(`${reusedClone ? '复用已有克隆' : '已克隆'}：${target}`);
  ctx.print(`fork：${forkSlug}（${reusedFork ? '复用已存在的 fork' : '新建 fork'}）→ ${forkWeb}`);
  ctx.print(`upstream：${upstreamSlug.slug}（remote upstream 已配置）`);
  return 0;
}
