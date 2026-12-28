import path from 'node:path';
import { parseFlags, CliError } from '../util.mjs';
import { resolveIdentity, requireForgeToken } from '../identity.mjs';
import { ForgeClient, prHeadMatches } from '../forge.mjs';
import {
  runGit, isGitRepo, currentBranch, statusShort, remotes, lastCommit,
  parseRepoUrl, sanitizeRemoteUrl,
} from '../git.mjs';
import { forgeCloneUrl } from '../config.mjs';
import { runVerify } from '../verify/index.mjs';
import { parseSlug } from './repo.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.submit;

function errMsg(e) {
  return e?.message || String(e);
}

export async function run(args, ctx) {
  const { cfg } = ctx;
  const { flags, positionals } = parseFlags(args, {
    flags: {
      message: 'string', body: 'string', base: 'string',
      upstream: 'string', repo: 'string', 'allow-dirty': 'boolean',
    },
    aliases: { '-m': 'message' },
  });
  if (positionals.length) throw new CliError(`submit 不接受位置参数：${positionals.join(' ')}`);
  const id = resolveIdentity(cfg, ctx.as);
  const token = requireForgeToken(cfg, id);
  const auth = { kind: 'bearer', token };
  const forge = new ForgeClient(cfg);
  const cwd = process.cwd();

  if (!isGitRepo(cwd)) throw new CliError(`当前目录不是 git 仓库：${cwd}（请先进入 fork 后的工作目录）`);
  const branch = currentBranch(cwd);
  if (!branch) throw new CliError('无法读取当前分支（detached HEAD？请先切到一个分支）');
  if (branch === 'main' || branch === 'master') {
    throw new CliError(`不能在受保护分支 ${branch} 上提交 PR：请先 git switch -c feat/<短名> 并提交改动`);
  }
  const dirty = statusShort(cwd);
  if (dirty.length && !flags['allow-dirty']) {
    throw new CliError(
      `工作区不干净（${dirty.length} 项未提交）：请先 git add <文件> && git commit，或 git stash；`
      + '如确实要忽略工作区改动，可显式加 --allow-dirty（不推荐）。',
    );
  }
  if (dirty.length && flags['allow-dirty'] && !ctx.json) {
    ctx.print(`⚠ --allow-dirty：工作区有 ${dirty.length} 项未提交改动；提交/推送的仍是已提交内容，verify 会检查工作树当前文件。`);
  }

  // 门禁（失败即停）
  if (!ctx.json) ctx.print('运行 eco verify …');
  const verdict = runVerify({ root: cwd, ci: false });
  if (!verdict.ok) {
    const failed = verdict.checks.filter((c) => !c.ok);
    const lines = failed.map((c) => `${c.id}: ${c.summary}`).join('\n');
    const err = new CliError(`verify 未通过，提交已停止：\n${lines}`, { code: 'verify_failed' });
    err.verify = verdict;
    throw err;
  }
  if (!ctx.json) {
    ctx.print(`verify 通过（保护路径标记：${verdict.ownerApprovalRequired ? '是，合并需所有者复核' : '无'}）`);
  }

  // 远程与上游识别
  const rem = remotes(cwd);
  const originUrl = rem.origin?.pushUrl || rem.origin?.url || rem.origin?.pushUrl || '';
  const originSlug = parseRepoUrl(originUrl);
  let upstreamSlug = flags.upstream || flags.repo || null;
  let forkRepo = null;
  let forkSlug = null;

  if (upstreamSlug) upstreamSlug = parseSlug(upstreamSlug, '--upstream').slug;

  if (!upstreamSlug) {
    if (!originSlug) {
      throw new CliError(`无法从 origin 解析仓库归属（${originUrl ? sanitizeRemoteUrl(originUrl) : '没有 origin remote'}）；请用 --upstream owner/repo 指定上游`);
    }
    if (originSlug.owner === cfg.org) {
      upstreamSlug = originSlug.slug;
    } else if (originSlug.owner === id) {
      let info;
      try {
        info = await forge.getRepo(id, originSlug.repo, auth);
      } catch (e) {
        if (e.status === 404) throw new CliError(`Forge 上找不到 ${originSlug.slug}；无法确定上游，请用 --upstream owner/repo`);
        throw e;
      }
      forkRepo = info;
      const parent = info?.parent?.full_name || (info?.parent?.owner && info?.parent?.name ? `${info.parent.owner.login || info.parent.owner.username}/${info.parent.name}` : null);
      if (!parent) {
        throw new CliError(`${originSlug.slug} 不是 fork，无法自动确定上游；请用 --upstream owner/repo 指定（例如 --upstream moku/ecosystem）`);
      }
      upstreamSlug = parent;
    } else {
      throw new CliError(`origin 指向 ${originSlug.slug}，既不是 ${cfg.org}/* 也不是当前身份 ${id}/*；请用 --upstream owner/repo 明确上游`);
    }
  }

  const up = parseSlug(upstreamSlug, '上游仓库');
  if (originSlug && originSlug.owner === id) {
    // origin 是本人仓库，直接视为 fork
    if (!forkRepo) {
      try { forkRepo = await forge.getRepo(id, originSlug.repo, auth); } catch { /* 下面兜底处理 */ }
    }
    forkSlug = originSlug.slug;
    if (up.repo !== originSlug.repo) {
      // origin 名称与上游不同：以 <id>/<upstream.repo> 为 fork 目标
      forkSlug = `${id}/${up.repo}`;
      forkRepo = null;
    }
  } else {
    forkSlug = `${id}/${up.repo}`;
  }

  // 确保 fork 存在
  if (!forkRepo) {
    try {
      forkRepo = await forge.getRepo(id, up.repo, auth);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
  }
  if (!forkRepo) {
    if (!ctx.json) ctx.print(`创建 fork：${id}/${up.repo} ← ${up.slug}`);
    try {
      forkRepo = await forge.forkRepo(up.owner, up.repo, auth);
    } catch (e) {
      if (e.status === 409) {
        forkRepo = await forge.getRepo(id, up.repo, auth);
      } else throw e;
    }
  }
  if (!forkRepo) throw new CliError(`无法确保 fork ${id}/${up.repo} 存在（Gitea 未返回仓库对象）`);
  const forkFull = forkRepo.full_name || `${id}/${up.repo}`;
  const pushTarget = sanitizeRemoteUrl(
    forkRepo.clone_url
    || (originSlug && originSlug.owner === id && originSlug.repo === up.repo ? originUrl : forgeCloneUrl(cfg, forkFull)),
  );

  // 推分支到 fork（认证只在 env）
  if (!ctx.json) ctx.print(`推送分支 ${branch} → ${forkFull} …`);
  runGit(['push', pushTarget, `HEAD:refs/heads/${branch}`], {
    cwd,
    auth: { username: id, token },
    timeoutMs: 120000,
  });

  // 开 PR（已有同 head/base 则复用）
  const base = flags.base || 'main';
  const last = lastCommit(cwd);
  const title = (flags.message !== undefined ? flags.message : last.subject) || '';
  if (!title || !title.trim()) throw new CliError('无法确定 PR 标题：请用 -m <标题> 指定');
  const body = flags.body !== undefined ? flags.body : last.body;
  const headLabel = `${id}:${branch}`;

  let pr = null;
  let existingPr = false;
  try {
    const open = await forge.listPulls(up.owner, up.repo, { auth, state: 'open' });
    pr = open.find((p) => prHeadMatches(p, id, branch) && (!p.base?.ref || p.base.ref === base)) || null;
    if (pr) existingPr = true;
  } catch { /* 列表失败不阻塞创建，创建时还会判重 */ }

  if (!pr) {
    try {
      pr = await forge.createPull(up.owner, up.repo, auth, { head: headLabel, base, title: title.trim(), body: body || '' });
    } catch (e) {
      if (e.status === 409 || e.status === 422) {
        const open = await forge.listPulls(up.owner, up.repo, { auth, state: 'open' });
        pr = open.find((p) => prHeadMatches(p, id, branch) && (!p.base?.ref || p.base.ref === base)) || null;
        if (pr) existingPr = true;
      }
      if (!pr) throw e;
    }
  }
  if (!pr) throw new CliError('Gitea 未返回 PR 信息');
  const url = pr.html_url || `${cfg.forgeUrl}/${up.slug}/pulls/${pr.number}`;
  const data = {
    ok: true,
    existing: existingPr,
    branch,
    upstream: up.slug,
    fork: forkFull,
    base,
    head: headLabel,
    pr: { number: pr.number, title: pr.title || title.trim(), url, state: pr.state || 'open', author: pr.author || id },
    verify: { ok: true, ownerApprovalRequired: verdict.ownerApprovalRequired, checks: verdict.checks.map((c) => ({ id: c.id, ok: c.ok })) },
  };
  if (ctx.json) {
    ctx.printJson(data);
    return 0;
  }
  ctx.print(`${existingPr ? '已存在同 head/base 的 PR（复用，未重复创建）' : '已创建 PR'}：#${pr.number}`);
  ctx.print(`标题：${pr.title || title.trim()}`);
  ctx.print(`链接：${url}`);
  ctx.print(`分支：${id}:${branch} → ${up.slug}:${base}`);
  if (verdict.ownerApprovalRequired) ctx.print('⚠ 本次改动命中受保护路径，合并需所有者逐条确认。');
  return 0;
}
