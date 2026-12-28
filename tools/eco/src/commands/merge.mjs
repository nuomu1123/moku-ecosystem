import { parseFlags, CliError } from '../util.mjs';
import { resolveIdentity, requireForgeToken, isOwner } from '../identity.mjs';
import { ForgeClient } from '../forge.mjs';
import { parseRepoFlag } from './pr.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.merge;

function normState(s) {
  const st = String(s || '').toUpperCase();
  if (st === 'APPROVE' || st === 'APPROVED') return 'APPROVED';
  if (st === 'REQUEST_CHANGES' || st === 'REQUESTED_CHANGES') return 'REQUEST_CHANGES';
  return st;
}

/**
 * 合并前的纯校验（便于测试）。任何拿不准的项都会拒绝。
 * @returns {{ok:boolean, reasons:string[], headSha:string, approvals:string[], blockers:string[]}}
 */
export function evaluateMerge({ pr, reviews = [], commits = [], identity, owners = ['lead', 'nuomu'] }) {
  const reasons = [];
  const id = String(identity || '').toLowerCase();
  const author = String(pr?.author || '').toLowerCase();
  const headSha = pr?.head?.sha || commits?.[commits.length - 1]?.sha || commits?.[commits.length - 1]?.commit?.id || '';
  const approvals = [];
  const blockers = [];

  if (!owners.map((x) => x.toLowerCase()).includes(id)) {
    reasons.push(`只有所有者（${owners.join(' / ')}）可以合并；当前身份：${identity || '无'}`);
  }
  if (!author) reasons.push('无法确定 PR 作者，拒绝合并');
  // 所有者可以合并自己提交的 PR，但下方仍强制要求至少一名非作者对最新提交的批准：
  // 自批始终被禁止，所以不存在"自己批准自己"的路径。Gitea 服务端同样拒绝自批、只允许白名单合并。
  if (pr?.state !== 'open') reasons.push(`PR 状态不是 open（当前：${pr?.state || '未知'}）`);
  if (pr?.merged || pr?.hasMerged) reasons.push('PR 已经合并');
  if (pr?.mergeable !== true) {
    reasons.push(pr?.mergeable === false
      ? '服务端判定当前不可合并（mergeable=false，可能有冲突或分支保护未满足）'
      : '服务端未明确返回可合并（mergeable !== true），拿不准时拒绝');
  }
  if (!headSha) reasons.push('无法确定 PR 最新提交（head.sha 缺失且提交列表为空）');

  // 按评审者取最新一条非 COMMENT 评审
  const latest = new Map();
  for (const r of reviews) {
    const st = normState(r.state);
    if (st === 'COMMENT' || st === 'PENDING' || st === 'REQUEST_REVIEW' || st === '') continue;
    const login = String(r.user?.login || r.user?.username || '').toLowerCase();
    if (!login) continue;
    const prev = latest.get(login);
    const time = String(r.submitted_at || r.created_at || '');
    const idNum = Number(r.id || 0);
    if (!prev
      || time > prev.time
      || (time === prev.time && idNum >= prev.idNum)) {
      latest.set(login, { state: st, commit_id: r.commit_id || '', login, time, idNum });
    }
  }
  for (const [login, r] of latest) {
    if (r.state === 'APPROVED') {
      if (login !== author) approvals.push({ login, commit_id: r.commit_id });
    } else if (r.state === 'REQUEST_CHANGES') {
      // 作者自己的 REQUEST_CHANGES 无意义，忽略；其余一律阻塞
      if (login !== author) blockers.push(login);
    }
  }
  const approvalsOnHead = approvals.filter((a) => a.commit_id && headSha && a.commit_id === headSha);
  if (!approvals.length) {
    reasons.push('还没有非作者的 APPROVED 评审（至少需要 1 个）');
  } else if (!approvalsOnHead.length) {
    const missingCommit = approvals.every((a) => !a.commit_id);
    reasons.push(missingCommit
      ? '评审缺少 commit_id，无法确认批准是否覆盖最新提交（拿不准，拒绝）'
      : '最新提交尚未获得批准（已有批准对应旧提交）');
  }
  if (blockers.length) {
    reasons.push(`存在未解决的 REQUEST_CHANGES：@${blockers.join('、@')}`);
  }
  return {
    ok: reasons.length === 0,
    reasons,
    headSha,
    approvals: approvalsOnHead.map((a) => a.login),
    blockers,
  };
}

export async function run(args, ctx) {
  const { cfg } = ctx;
  const { flags, positionals } = parseFlags(args, {
    flags: { repo: 'string', 'delete-branch': 'boolean', squash: 'boolean' },
  });
  if (positionals.length !== 1 || !/^\d+$/.test(positionals[0])) {
    throw new CliError('用法：eco --as lead merge <n> [--repo owner/repo] [--delete-branch] [--squash]');
  }
  const id = resolveIdentity(cfg, ctx.as);
  if (!isOwner(id)) {
    throw new CliError(`只有所有者（lead / nuomu）可以合并 PR；当前身份：${id}。已拒绝，未调用合并 API。`, { code: 'forbidden' });
  }
  const number = Number(positionals[0]);
  const target = parseRepoFlag(flags.repo);
  const token = requireForgeToken(cfg, id);
  const auth = { kind: 'bearer', token };
  const forge = new ForgeClient(cfg);

  const [pr, commits, reviews] = await Promise.all([
    forge.getPull(target.owner, target.repo, number, auth),
    forge.getPullCommits(target.owner, target.repo, number, auth),
    forge.getPullReviews(target.owner, target.repo, number, auth),
  ]);
  if (!pr) throw new CliError(`找不到 PR #${number}（${target.slug}）`);

  const verdict = evaluateMerge({ pr, reviews, commits, identity: id });
  if (!verdict.ok) {
    throw new CliError(
      `合并前校验未通过，已拒绝合并 PR #${number}（未调用合并 API）：\n- ${verdict.reasons.join('\n- ')}`,
      { code: 'merge_precheck_failed' },
    );
  }

  const Do = flags.squash ? 'squash' : 'merge';
  const deleteBranch = Boolean(flags['delete-branch']);
  const mergeResult = await forge.mergePull(target.owner, target.repo, number, auth, {
    Do,
    deleteBranch,
    headCommitId: verdict.headSha,
  });

  const out = {
    ok: true,
    merged: true,
    repo: target.slug,
    number,
    method: Do,
    delete_branch: deleteBranch,
    head: verdict.headSha,
    approved_by: verdict.approvals,
    url: pr.html_url || `${cfg.forgeUrl}/${target.slug}/pulls/${number}`,
    server: mergeResult ?? null,
  };
  if (ctx.json) {
    ctx.printJson(out);
    return 0;
  }
  ctx.print(`已合并 PR #${number}（${target.slug}）：${pr.title}`);
  ctx.print(`方式：${Do === 'squash' ? 'squash' : 'merge commit'} · 提交：${String(verdict.headSha).slice(0, 10)} · 批准人：${verdict.approvals.map((a) => `@${a}`).join('、')}`);
  if (deleteBranch) ctx.print('已请求合并后删除源分支');
  ctx.print(`链接：${out.url}`);
  return 0;
}
