import { parseFlags, CliError } from '../util.mjs';
import { resolveIdentity, requireForgeToken } from '../identity.mjs';
import { ForgeClient } from '../forge.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.pr;

const DEFAULT_REPO = 'moku/ecosystem';

export function parseRepoFlag(raw) {
  const s = String(raw || DEFAULT_REPO).trim().replace(/\.git$/i, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length !== 2) throw new CliError(`--repo 写法应为 owner/repo，收到：${JSON.stringify(raw)}`);
  return { owner: parts[0], repo: parts[1], slug: `${parts[0]}/${parts[1]}` };
}

export async function runPr(args, ctx) {
  const { cfg } = ctx;
  const sub = args[0];
  if (!sub || sub === '--help' || sub === '-h') {
    ctx.print(help);
    return 0;
  }
  const rest = args.slice(1);
  const id = resolveIdentity(cfg, ctx.as);
  const token = requireForgeToken(cfg, id);
  const auth = { kind: 'bearer', token };
  const forge = new ForgeClient(cfg);

  if (sub === 'list') {
    const { flags, positionals } = parseFlags(rest, { flags: { repo: 'string', state: 'string' } });
    if (positionals.length) throw new CliError('pr list 不接受位置参数');
    const target = parseRepoFlag(flags.repo);
    const state = flags.state || 'open';
    if (!['open', 'closed', 'all'].includes(state)) throw new CliError('--state 只能是 open | closed | all');
    const pulls = await forge.listPulls(target.owner, target.repo, { auth, state });
    const out = pulls.map((p) => ({
      number: p.number, title: p.title, state: p.state, author: p.author,
      head: p.head.label || p.head.ref, base: p.base.ref, mergeable: p.mergeable,
      merged: p.merged, url: p.html_url || `${cfg.forgeUrl}/${target.slug}/pulls/${p.number}`,
      updated_at: p.updated_at,
    }));
    if (ctx.json) {
      ctx.printJson({ ok: true, repo: target.slug, state, pulls: out });
      return 0;
    }
    if (!out.length) {
      ctx.print(`${target.slug}：没有 ${state} 状态的 PR`);
      return 0;
    }
    ctx.print(`${target.slug} 的 PR（${state}，共 ${out.length}）：`);
    for (const p of out) {
      const flagsTxt = `${p.merged ? 'merged' : p.state}${p.mergeable === true ? ', mergeable' : ''}`;
      ctx.print(`#${p.number} [${flagsTxt}] ${p.title} — @${p.author || '?'}（${p.head} → ${p.base}）`);
      ctx.print(`    ${p.url}`);
    }
    return 0;
  }

  if (sub === 'show') {
    const { flags, positionals } = parseFlags(rest, { flags: { repo: 'string' } });
    if (positionals.length !== 1 || !/^\d+$/.test(positionals[0])) throw new CliError('用法：eco pr show <n> [--repo owner/repo]');
    const target = parseRepoFlag(flags.repo);
    const number = Number(positionals[0]);
    const pr = await forge.getPull(target.owner, target.repo, number, auth);
    if (!pr) throw new CliError(`找不到 PR #${number}`);
    const [commits, reviews] = await Promise.all([
      forge.getPullCommits(target.owner, target.repo, number, auth),
      forge.getPullReviews(target.owner, target.repo, number, auth),
    ]);
    const commitOut = commits.map((c) => ({
      sha: c.sha || c.commit?.id || '',
      message: (c.commit?.message || c.message || '').split(/\r?\n/)[0],
      author: c.commit?.author?.name || c.author?.login || c.committer?.login || '',
      created: c.created || c.commit?.author?.date || '',
    }));
    const reviewOut = reviews.map((r) => ({
      id: r.id, user: r.user?.login || r.user?.username || '', state: r.state,
      body: r.body || '', commit_id: r.commit_id || '', submitted_at: r.submitted_at || '',
      stale: Boolean(r.stale),
    }));
    const out = {
      number: pr.number, title: pr.title, state: pr.state, merged: pr.merged || pr.hasMerged,
      mergeable: pr.mergeable, author: pr.author, body: pr.body,
      head: { ref: pr.head.ref, sha: pr.head.sha, label: pr.head.label },
      base: { ref: pr.base.ref, sha: pr.base.sha },
      url: pr.html_url || `${cfg.forgeUrl}/${target.slug}/pulls/${number}`,
      commits: commitOut, reviews: reviewOut,
    };
    if (ctx.json) {
      ctx.printJson({ ok: true, repo: target.slug, pull: out });
      return 0;
    }
    ctx.print(`PR #${out.number}：${out.title}`);
    ctx.print(`状态：${out.merged ? 'merged' : out.state} · 可合并：${out.mergeable === true ? '是' : (out.mergeable === false ? '否' : '未知')}`);
    ctx.print(`作者：${out.author} · 分支：${out.head.label || out.head.ref} → ${out.base.ref}`);
    ctx.print(`链接：${out.url}`);
    ctx.print('正文：');
    ctx.print(out.body ? out.body : '（空）');
    ctx.print(`提交（${out.commits.length}）：`);
    for (const c of out.commits) ctx.print(`  - ${String(c.sha).slice(0, 10)} ${c.message}（${c.author}）`);
    if (!out.commits.length) ctx.print('  （无）');
    ctx.print(`评审（${out.reviews.length}）：`);
    for (const r of out.reviews) {
      ctx.print(`  - @${r.user || '?'} ${r.state}${r.commit_id ? ` @${String(r.commit_id).slice(0, 10)}` : ''}${r.body ? `：${r.body}` : ''}`);
    }
    if (!out.reviews.length) ctx.print('  （无）');
    return 0;
  }

  throw new CliError(`未知 pr 子命令：${sub}（可用：list | show）`);
}

export { COMMAND_HELP };
