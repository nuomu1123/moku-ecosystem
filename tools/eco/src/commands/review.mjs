import { parseFlags, CliError } from '../util.mjs';
import { resolveIdentity, requireForgeToken } from '../identity.mjs';
import { ForgeClient } from '../forge.mjs';
import { parseRepoFlag } from './pr.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.review;

export async function run(args, ctx) {
  const { cfg } = ctx;
  const { flags, positionals } = parseFlags(args, {
    flags: {
      repo: 'string', approve: 'boolean', 'request-changes': 'boolean', message: 'string',
    },
    aliases: { '-m': 'message' },
  });
  if (positionals.length !== 1 || !/^\d+$/.test(positionals[0])) {
    throw new CliError('用法：eco review <n> --approve|--request-changes -m <说明> [--repo owner/repo]');
  }
  if (Boolean(flags.approve) === Boolean(flags['request-changes'])) {
    throw new CliError('必须且只能指定 --approve 或 --request-changes 之一');
  }
  const message = (flags.message ?? '').trim();
  if (!message) throw new CliError('评审必须用 -m <说明> 写明你看了什么、跑了什么（不可为空）');
  const number = Number(positionals[0]);
  const target = parseRepoFlag(flags.repo);
  const id = resolveIdentity(cfg, ctx.as);
  const token = requireForgeToken(cfg, id);
  const auth = { kind: 'bearer', token };
  const forge = new ForgeClient(cfg);

  const pr = await forge.getPull(target.owner, target.repo, number, auth);
  if (!pr) throw new CliError(`找不到 PR #${number}（${target.slug}）`);
  if (pr.author === id) {
    throw new CliError(`拒绝评审自己的 PR #${number}：作者是 ${id}。请找一位非作者同僚来评审。`, { code: 'self_review_forbidden' });
  }
  // 双保险：token 实际对应的 Forge 用户也不能是作者
  let me = null;
  try { me = await forge.getUserByToken(auth); } catch { /* 不阻塞主流程；身份名已校验 */ }
  const forgeLogin = me?.login || me?.username || null;
  if (forgeLogin && pr.author === forgeLogin) {
    throw new CliError(`拒绝评审自己的 PR #${number}：PR 作者与当前 Forge 令牌用户同为 ${forgeLogin}。`, { code: 'self_review_forbidden' });
  }
  if (!pr.head?.sha) {
    // 尽量补齐最新提交 sha 以便批准绑定
    try {
      const commits = await forge.getPullCommits(target.owner, target.repo, number, auth);
      const last = commits[commits.length - 1];
      pr.head.sha = last?.sha || last?.commit?.id || '';
    } catch { /* 无 sha 也可以提交评审，但 merge 时会被严格拒绝 */ }
  }
  // Gitea swagger 的 CreatePullReviewOptions.event 枚举：APPROVED / REQUEST_CHANGES / COMMENT / ...
  const event = flags.approve ? 'APPROVED' : 'REQUEST_CHANGES';
  const payload = { event, body: message };
  if (flags.approve && pr.head?.sha) payload.commit_id = pr.head.sha;
  const review = await forge.createReview(target.owner, target.repo, number, auth, payload);
  const out = {
    ok: true,
    repo: target.slug,
    pr: { number, author: pr.author, head: pr.head.sha || '', title: pr.title },
    review: {
      id: review?.id ?? null,
      state: review?.state || (flags.approve ? 'APPROVED' : 'REQUEST_CHANGES'),
      user: review?.user?.login || review?.user?.username || id,
      commit_id: review?.commit_id || payload.commit_id || '',
      body: review?.body || message,
    },
  };
  if (ctx.json) {
    ctx.printJson(out);
    return 0;
  }
  ctx.print(`已${flags.approve ? '批准' : '要求修改'} PR #${number}（${target.slug}）：${pr.title}`);
  ctx.print(`评审：${out.review.state} · 绑定提交：${out.review.commit_id ? String(out.review.commit_id).slice(0, 10) : '（未提供）'} · 评审人：${out.review.user}`);
  ctx.print(`说明：${message}`);
  return 0;
}
