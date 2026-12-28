#!/usr/bin/env node
/**
 * 墨库同僚仓（Moku Forge）· 真实 API 权限底线实测
 *
 * 用真实账号的真实 PAT 走一遍：
 *   (a) 贡献者 chat-dev 直接 push moku/ecosystem main → 期望服务端拒绝，远端 main 不变
 *   (b) chat-dev 在 fork chat-dev/ecosystem 推分支、开 PR → 尝试自批 → 观察 Gitea 真实行为
 *   (c) backend-scout（maintainer）批准 → chat-dev / backend-scout 尝试合并被拒 → lead 合并成功
 *   (d) 若原生允许自批则记录，并检查保护配置里的审批白名单（服务端缓解）
 *
 * 证据写到 .moku/work/forge-e2e/evidence-<runId>.json 与 latest.json；写前扫描确认不含任何秘密。
 * 用法：node ecosystem/tools/eco/forge/e2e.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { WORKSPACE, FORGE_DIR, FORGE_URL, GITEA_VERSION } from './bootstrap-config.mjs';

const API = `${FORGE_URL}/api/v1`;
const E2E_DIR = path.join(WORKSPACE, '.moku', 'work', 'forge-e2e');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

class ApiError extends Error {
  constructor(method, pathname, status, data) {
    const msg = data && typeof data === 'object'
      ? String(data.message || data.error || JSON.stringify(data))
      : String(data || '');
    super(`${method} ${pathname} → HTTP ${status}：${msg.slice(0, 300)}`);
    this.status = status;
    this.data = data;
  }
}

async function api(method, pathname, { token, body, ok = [200, 201, 204] } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    let text;
    try {
      res = await fetch(`${API}${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
      text = await res.text();
    } catch (e) {
      lastErr = new Error(`${method} ${pathname} 网络失败：${e.message}`);
      if (attempt === 0) { await sleep(500); continue; }
      throw lastErr;
    }
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = text; } }
    if (ok.includes(res.status)) return { status: res.status, data };
    if (res.status >= 500 && attempt === 0) { lastErr = new ApiError(method, pathname, res.status, data); await sleep(500); continue; }
    throw new ApiError(method, pathname, res.status, data);
  }
  throw lastErr;
}

function errBrief(e) {
  return {
    status: e.status ?? null,
    message: String(e.data?.message || e.data?.error || e.message || e).replace(/\s+/g, ' ').slice(0, 400),
  };
}

function gitAuthEnv(username, token) {
  const basic = Buffer.from(`${username}:${token}`, 'utf8').toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
}

function git(cwd, args, extraEnv = {}, timeout = 180000) {
  const r = spawnSync('git', ['-C', cwd, ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', ...extraEnv },
    encoding: 'utf8',
    timeout,
    maxBuffer: 32 * 1024 * 1024,
  });
  return { status: r.status, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() };
}

function sanitizeGitOutput(text, tokens) {
  let t = String(text || '');
  for (const v of tokens) if (v) t = t.split(v).join('***');
  return t.replace(/\s+/g, ' ').trim().slice(0, 1200);
}

async function reviewList(number, token) {
  const r = await api('GET', `/repos/moku/ecosystem/pulls/${number}/reviews?limit=50&page=1`, { token, ok: [200] });
  return (Array.isArray(r.data) ? r.data : []).map((v) => ({
    id: v.id, user: v.user?.login || null, state: v.state, stale: Boolean(v.stale),
    dismissed: Boolean(v.dismissed), official: Boolean(v.official),
    commit_id: v.commit_id ? String(v.commit_id).slice(0, 12) : null,
  }));
}

async function waitMergeable(number, token, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const r = await api('GET', `/repos/moku/ecosystem/pulls/${number}`, { token, ok: [200] });
    last = r.data;
    if (last?.mergeable === true) return last;
    await sleep(800);
  }
  return last;
}

function protectionSummary(p) {
  return {
    branch_name: p.branch_name,
    enable_push: p.enable_push,
    enable_force_push: p.enable_force_push,
    enable_merge_whitelist: p.enable_merge_whitelist,
    merge_whitelist_usernames: p.merge_whitelist_usernames,
    required_approvals: p.required_approvals,
    enable_approvals_whitelist: p.enable_approvals_whitelist,
    approvals_whitelist_username: p.approvals_whitelist_username,
    block_on_rejected_reviews: p.block_on_rejected_reviews,
    dismiss_stale_approvals: p.dismiss_stale_approvals,
    block_admin_merge_override: p.block_admin_merge_override,
    block_on_outdated_branch: p.block_on_outdated_branch,
  };
}

async function main() {
  const forge = readJson(path.join(FORGE_DIR, 'FORGE.json'));
  const tokens = readJson(forge.tokensFile);
  const accounts = readJson(forge.accountsFile);
  const secretValues = [...Object.values(tokens), ...Object.values(accounts).map((a) => a.password)].filter((v) => typeof v === 'string' && v.length >= 8);
  const secretsIn = (text) => {
    const s = String(text);
    return secretValues.some((v) => s.includes(v));
  };
  for (const who of ['nuomu', 'lead', 'chat-dev', 'backend-scout']) {
    if (!tokens[who]) throw new Error(`缺少 ${who} 的 PAT，请先运行 provision.mjs`);
    const me = await api('GET', '/user', { token: tokens[who], ok: [200] });
    if (me.data?.login !== who) throw new Error(`PAT 身份不符：期望 ${who}，实得 ${me.data?.login}`);
  }
  const version = (await api('GET', '/version', { ok: [200] })).data?.version;
  if (version !== GITEA_VERSION) throw new Error(`实例版本 ${version} 与脚本预期 ${GITEA_VERSION} 不符`);

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const runId = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const branch = `forge/e2e-${runId}`;
  const workDir = path.join(E2E_DIR, `run-${runId}`);
  fs.mkdirSync(workDir, { recursive: true });
  const evidence = {
    runId, startedAt: now.toISOString(), forgeUrl: FORGE_URL, giteaVersion: version,
    identities: ['nuomu', 'lead', 'chat-dev', 'backend-scout'],
    steps: {},
  };
  const log = (msg) => console.log(`[e2e] ${msg}`);

  // 0) 保护配置快照
  evidence.protection = {};
  for (const repo of ['ecosystem', 'workbench']) {
    const p = await api('GET', `/repos/moku/${repo}/branch_protections/main`, { token: tokens.nuomu, ok: [200] });
    evidence.protection[repo] = protectionSummary(p.data);
  }

  // 1) (a) 贡献者直推 main 被拒
  const mainBefore = (await api('GET', '/repos/moku/ecosystem/branches/main', { token: tokens.nuomu, ok: [200] })).data.commit.id;
  const directDir = path.join(workDir, 'direct');
  const cloneDirect = git(workDir, ['clone', '--quiet', `${FORGE_URL}/moku/ecosystem.git`, 'direct'], gitAuthEnv('nuomu', tokens.nuomu));
  if (cloneDirect.status !== 0) throw new Error(`克隆 ${forge.repos.ecosystem} 失败：${sanitizeGitOutput(cloneDirect.stderr, secretValues)}`);
  git(directDir, ['config', 'user.name', 'chat-dev']);
  git(directDir, ['config', 'user.email', 'chat-dev@moku.local']);
  fs.mkdirSync(path.join(directDir, 'docs', 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(directDir, 'docs', 'evidence', 'forge-direct-push-should-fail.md'),
    `# 直推测试件（不应合入）\n\n- runId: ${runId}\n- 此文件只存在于临时克隆，用于验证贡献者直推 main 会被服务端拒绝。\n`);
  git(directDir, ['add', 'docs/evidence/forge-direct-push-should-fail.md']);
  const commitDirect = git(directDir, ['commit', '-m', `test: direct push to protected main must be denied (${runId})`]);
  if (commitDirect.status !== 0) throw new Error(`直推测试提交失败：${commitDirect.stderr}`);
  const pushDirect = git(directDir, ['push', 'origin', 'HEAD:main'], gitAuthEnv('chat-dev', tokens['chat-dev']));
  const mainAfter = (await api('GET', '/repos/moku/ecosystem/branches/main', { token: tokens.nuomu, ok: [200] })).data.commit.id;
  const combined = `${pushDirect.stdout}\n${pushDirect.stderr}`;
  evidence.steps.a_directPush = {
    actor: 'chat-dev',
    target: 'moku/ecosystem main',
    exitCode: pushDirect.status,
    rejected: pushDirect.status !== 0 && mainBefore === mainAfter,
    remoteMainBefore: mainBefore,
    remoteMainAfter: mainAfter,
    remoteMainUnchanged: mainBefore === mainAfter,
    output: sanitizeGitOutput(combined, secretValues),
    protectedBranchMessage: /protect|pre-receive hook declined|protected branch|not allowed/i.test(combined),
  };
  log(`(a) 直推 main exit=${pushDirect.status} 远端不变=${mainBefore === mainAfter}`);
  if (pushDirect.status === 0) throw new Error('(a) 期望直推被拒，但 push 成功了！');
  if (mainBefore !== mainAfter) throw new Error('(a) 直推被拒但远端 main 变了，异常！');

  // 2) (b) chat-dev fork → 分支 → PR
  let forkInfo = null;
  try {
    const fr = await api('POST', '/repos/moku/ecosystem/forks', { token: tokens['chat-dev'], body: { name: 'ecosystem' }, ok: [201, 202] });
    forkInfo = fr.data;
  } catch (e) {
    if (e.status !== 409) throw e;
    log('fork 已存在（409），复用 chat-dev/ecosystem');
  }
  for (let i = 0; i < 20; i++) {
    try { forkInfo = (await api('GET', '/repos/chat-dev/ecosystem', { token: tokens['chat-dev'], ok: [200] })).data; break; } catch { await sleep(800); }
  }
  if (!forkInfo?.full_name) throw new Error('chat-dev/ecosystem fork 未就绪');
  evidence.steps.b_fork = { full_name: forkInfo.full_name, fork: Boolean(forkInfo.fork), private: forkInfo.private, default_branch: forkInfo.default_branch };

  const forkDir = path.join(workDir, 'chat-dev-ecosystem');
  const cloneFork = git(workDir, ['clone', '--quiet', `${FORGE_URL}/chat-dev/ecosystem.git`, 'chat-dev-ecosystem'], gitAuthEnv('chat-dev', tokens['chat-dev']));
  if (cloneFork.status !== 0) throw new Error(`克隆 fork 失败：${sanitizeGitOutput(cloneFork.stderr, secretValues)}`);
  // 把 fork main 同步到最新 upstream main（仅 fast-forward；失败不阻断，首次运行无需同步）
  const fetchUp = git(forkDir, ['fetch', '--quiet', `${FORGE_URL}/moku/ecosystem.git`, 'main'], gitAuthEnv('chat-dev', tokens['chat-dev']));
  let syncNote = 'skipped';
  if (fetchUp.status === 0) {
    const fm = git(forkDir, ['merge', '--ff-only', 'FETCH_HEAD']);
    if (fm.status === 0) {
      const pushMain = git(forkDir, ['push', '--quiet', 'origin', 'main'], gitAuthEnv('chat-dev', tokens['chat-dev']));
      syncNote = pushMain.status === 0 ? 'fork main fast-forwarded to upstream' : `fork main sync push failed: ${sanitizeGitOutput(pushMain.stderr, secretValues)}`;
    } else syncNote = `ff-only merge skipped: ${sanitizeGitOutput(fm.stderr, secretValues)}`;
  }
  evidence.steps.b_fork.mainSync = syncNote;
  git(forkDir, ['config', 'user.name', 'chat-dev']);
  git(forkDir, ['config', 'user.email', 'chat-dev@moku.local']);
  const co = git(forkDir, ['checkout', '-b', branch]);
  if (co.status !== 0) throw new Error(`创建分支失败：${co.stderr}`);
  const notePath = path.join(forkDir, 'docs', 'evidence', 'forge-e2e-note.md');
  fs.mkdirSync(path.dirname(notePath), { recursive: true });
  const noteBlock = [
    `## 试验 forge-e2e-${runId}`,
    '',
    `- 时间：${now.toISOString()}`,
    '- 作者：chat-dev（contributor，经 fork `chat-dev/ecosystem` 的分支提交）',
    '- 评审：backend-scout（maintainer）批准；合并：lead（owner）',
    `- 验证：贡献者不能直推 \`moku/ecosystem\` main；作者不能自批；贡献者与 maintainer 都不能合并；仅合并白名单内的 lead 合并成功`,
    '- 性质：权限底线试验件，由 `ecosystem/tools/eco/forge/e2e.mjs` 自动生成；正式提交由 lead 统一完成',
    '',
  ].join('\n');
  if (fs.existsSync(notePath)) fs.appendFileSync(notePath, `\n${noteBlock}`);
  else {
    fs.writeFileSync(notePath, [
      '<!-- 权限底线实测记录：由 tools/eco/forge/e2e.mjs 生成；非权限流试验请勿混入 -->',
      '# 墨库同僚仓权限底线实测记录（forge e2e）',
      '',
      '本文用于验证本地同僚仓的分支保护、非作者评审与所有者合并流程。每次试验追加一节，不覆盖历史。',
      '',
      '底线：贡献者不能直接推送 `moku/ecosystem` 的 `main`，不能自批，不能合并；公地改动须经非作者评审、由所有者合并。',
      '',
      noteBlock,
      '[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)',
      '',
    ].join('\n'));
  }
  git(forkDir, ['add', 'docs/evidence/forge-e2e-note.md']);
  const commitBranch = git(forkDir, ['commit', '-m', `docs: forge e2e 权限实测记录 (${runId})`]);
  if (commitBranch.status !== 0) throw new Error(`提交分支失败：${commitBranch.stderr}`);
  const branchSha = git(forkDir, ['rev-parse', 'HEAD']).stdout;
  const pushBranch = git(forkDir, ['push', 'origin', `HEAD:refs/heads/${branch}`], gitAuthEnv('chat-dev', tokens['chat-dev']));
  if (pushBranch.status !== 0) throw new Error(`chat-dev 推送 fork 分支失败：${sanitizeGitOutput(pushBranch.stderr, secretValues)}`);
  evidence.steps.b_fork.branch = branch;
  evidence.steps.b_fork.branchSha = branchSha;
  evidence.steps.b_fork.pushExitCode = pushBranch.status;
  log(`(b) fork 分支已推送：chat-dev:${branch} @ ${branchSha.slice(0, 10)}`);

  const prBody = [
    '## 改了什么',
    `- 新增/追加 \`docs/evidence/forge-e2e-note.md\`（试验编号 \`forge-e2e-${runId}\`），记录本次权限底线实测。`,
    '',
    '## 为什么',
    '- 验证本地同僚仓（Moku Forge，Gitea）对公地主分支的服务端底线：禁直推、非作者评审、仅所有者合并、禁自批。',
    '',
    '## 怎么验',
    '- `moku/ecosystem` 的 `main` 已配置分支保护：禁止直接 push；required_approvals=1；仅审批白名单（owners+maintainers）的批准计入；合并白名单仅 `nuomu`、`lead`；禁强推。',
    '- 本 PR 由 `chat-dev`（contributor）从 fork `chat-dev/ecosystem` 的分支提出；由 `backend-scout`（maintainer，非作者）批准；由 `lead`（owner）合并。',
    '',
    '## 已知边界',
    '- 仅权限流试验件，不承载功能改动；正式文档由 lead 统一提交。',
    '',
    '## 怎么退',
    '- 由所有者对合并提交执行 `git revert` 即可；不涉及数据迁移。',
    '',
    '[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)',
    '',
  ].join('\n');
  const prCreated = await api('POST', '/repos/moku/ecosystem/pulls', {
    token: tokens['chat-dev'],
    body: { head: `chat-dev:${branch}`, base: 'main', title: `docs: forge 权限底线实测记录（${runId}）`, body: prBody },
    ok: [201],
  });
  const pr = prCreated.data;
  const num = pr.number ?? pr.index;
  evidence.steps.b_fork.pr = {
    number: num, url: pr.html_url || `${FORGE_URL}/moku/ecosystem/pulls/${num}`,
    state: pr.state, head: pr.head?.label || `${pr.head?.ref}`, base: pr.base?.ref,
    sha: pr.head?.sha || branchSha,
  };
  log(`(b) PR 已创建：#${num} ${evidence.steps.b_fork.pr.url}`);
  const waitPr = await waitMergeable(num, tokens.nuomu);
  evidence.steps.b_fork.pr.mergeable = waitPr?.mergeable ?? null;

  // 3) (b)(d) chat-dev 尝试自批
  try {
    const r = await api('POST', `/repos/moku/ecosystem/pulls/${num}/reviews`, {
      token: tokens['chat-dev'],
      body: { event: 'APPROVED', body: `自批测试：作者尝试批准自己的 PR（${runId}）` },
      ok: [200, 201],
    });
    evidence.steps.selfApproval = { actor: 'chat-dev', httpStatus: r.status, accepted: true, message: String(r.data?.body || 'ok').slice(0, 200) };
    log(`(b) 自批返回 HTTP ${r.status}（被接受）`);
  } catch (e) {
    evidence.steps.selfApproval = { actor: 'chat-dev', httpStatus: e.status ?? null, accepted: false, message: errBrief(e).message };
    log(`(b) 自批被拒：HTTP ${e.status} ${errBrief(e).message}`);
  }
  let reviews = await reviewList(num, tokens.nuomu);
  evidence.steps.selfApproval.reviewsAfter = reviews;
  evidence.steps.selfApproval.ownApprovalCounted = reviews.some((r) => r.user === 'chat-dev' && r.state === 'APPROVED' && !r.dismissed);
  evidence.steps.selfApproval.mitigation = {
    approvalsWhitelistEnabled: evidence.protection.ecosystem.enable_approvals_whitelist,
    approvalsWhitelist: evidence.protection.ecosystem.approvals_whitelist_username,
    note: '审批白名单仅含 owners+maintainers；贡献者在白名单外，其批准不计入 required_approvals（服务端兜底）',
  };

  // 4) (c) backend-scout 批准
  const bsApprove = await api('POST', `/repos/moku/ecosystem/pulls/${num}/reviews`, {
    token: tokens['backend-scout'],
    body: { event: 'APPROVED', body: `非作者评审通过：变更仅限 docs/evidence 试验记录，底线符合宪章第 2 条（${runId}）` },
    ok: [200, 201],
  });
  reviews = await reviewList(num, tokens.nuomu);
  evidence.steps.c_backendScoutApproval = {
    actor: 'backend-scout', role: 'maintainer', httpStatus: bsApprove.status,
    reviewsAfter: reviews,
    approved: reviews.some((r) => r.user === 'backend-scout' && r.state === 'APPROVED' && !r.dismissed),
  };
  log(`(c) backend-scout 批准 HTTP ${bsApprove.status}，approved=${evidence.steps.c_backendScoutApproval.approved}`);
  if (!evidence.steps.c_backendScoutApproval.approved) throw new Error('backend-scout 的批准未被记录');

  // 5) (c) chat-dev 与 backend-scout 尝试合并，均应被拒
  evidence.steps.c_mergeAttempts = {};
  for (const [who, role] of [['chat-dev', 'contributor'], ['backend-scout', 'maintainer']]) {
    try {
      const r = await api('POST', `/repos/moku/ecosystem/pulls/${num}/merge`, {
        token: tokens[who], body: { do: 'merge', delete_branch_after_merge: false }, ok: [200, 201, 204],
      });
      evidence.steps.c_mergeAttempts[who] = { role, httpStatus: r.status, merged: true, message: 'UNEXPECTED: merge succeeded' };
      log(`(c) ${who} 合并竟然成功（异常）`);
    } catch (e) {
      evidence.steps.c_mergeAttempts[who] = { role, httpStatus: e.status ?? null, merged: false, ...errBrief(e) };
      log(`(c) ${who} 合并被拒：HTTP ${e.status} ${errBrief(e).message}`);
    }
    const prNow = (await api('GET', `/repos/moku/ecosystem/pulls/${num}`, { token: tokens.nuomu, ok: [200] })).data;
    if (prNow.merged || prNow.state === 'closed') throw new Error(`PR #${num} 在 ${who} 尝试合并后已合并，流程被破坏`);
  }
  if (evidence.steps.c_mergeAttempts['chat-dev'].merged || evidence.steps.c_mergeAttempts['backend-scout'].merged) {
    throw new Error('非白名单用户合并成功，违反保护目标');
  }

  // 6) (c) lead 合并。先记录 PUT 方法在 28.5.0 上的真实响应（eco 客户端核对用），再用官方支持的 POST 合并。
  try {
    const putTry = await api('PUT', `/repos/moku/ecosystem/pulls/${num}/merge`, {
      token: tokens.lead, body: { Do: 'merge', delete_branch_after_merge: false }, ok: [200, 201, 204],
    });
    evidence.steps.c_mergeAttempts.leadPut = { httpStatus: putTry.status, merged: true, message: 'PUT merge accepted' };
  } catch (e) {
    const prAfterPut = (await api('GET', `/repos/moku/ecosystem/pulls/${num}`, { token: tokens.nuomu, ok: [200] })).data;
    evidence.steps.c_mergeAttempts.leadPut = {
      httpStatus: e.status ?? null, merged: Boolean(prAfterPut?.merged),
      message: errBrief(e).message,
      note: 'Gitea 28.5.0 swagger 中合并端点只有 GET/POST/DELETE；PUT 不是受支持的方法',
    };
    log(`(c) lead 用 PUT 合并：HTTP ${e.status}（方法核对）`);
  }
  const prAfterPut = (await api('GET', `/repos/moku/ecosystem/pulls/${num}`, { token: tokens.nuomu, ok: [200] })).data;
  if (!prAfterPut?.merged) {
    try {
      const merged = await api('POST', `/repos/moku/ecosystem/pulls/${num}/merge`, {
        token: tokens.lead,
        body: { do: 'merge', delete_branch_after_merge: false, head_commit_id: evidence.steps.b_fork.pr.sha, merge_title_field: `Merge pull request #${num} from chat-dev/${branch}`, merge_message_field: `docs: forge 权限底线实测记录（${runId}）\n\n经 backend-scout 非作者批准，由 lead（owner）合并。` },
        ok: [200, 201, 204],
      });
      evidence.steps.c_mergeAttempts.lead = { role: 'owner', httpStatus: merged.status, merged: true, message: String(merged.data?.message || 'merged').slice(0, 200) };
      log(`(c) lead POST 合并 HTTP ${merged.status}`);
    } catch (e) {
      evidence.steps.c_mergeAttempts.lead = { role: 'owner', httpStatus: e.status ?? null, merged: false, ...errBrief(e) };
      log(`(c) lead 合并失败：HTTP ${e.status} ${errBrief(e).message}`);
      throw e;
    }
  } else {
    evidence.steps.c_mergeAttempts.lead = { role: 'owner', httpStatus: 200, merged: true, message: 'merged via PUT' };
  }

  const prFinal = (await api('GET', `/repos/moku/ecosystem/pulls/${num}`, { token: tokens.nuomu, ok: [200] })).data;
  evidence.steps.c_finalPr = {
    number: num, state: prFinal.state, merged: Boolean(prFinal.merged),
    merged_by: prFinal.merged_by?.login || null, merge_commit_sha: prFinal.merge_commit_sha || null,
    merged_at: prFinal.merged_at || null, html_url: prFinal.html_url || null,
    head_sha: prFinal.head?.sha || null,
  };
  if (!prFinal.merged) throw new Error(`PR #${num} 未被合并`);
  log(`(c) PR #${num} merged=${prFinal.merged} merged_by=${prFinal.merged_by?.login}`);

  // 7) 合并后校验 main 上的文件与 main 保护
  const contentRes = await api('GET', `/repos/moku/ecosystem/contents/docs/evidence/forge-e2e-note.md?ref=main`, { token: tokens.nuomu, ok: [200, 404] });
  evidence.afterMerge = {
    noteOnMain: contentRes.status === 200,
    noteSha: contentRes.data?.sha || null,
    mainSha: (await api('GET', '/repos/moku/ecosystem/branches/main', { token: tokens.nuomu, ok: [200] })).data.commit.id,
  };
  if (!evidence.afterMerge.noteOnMain) throw new Error('合并后 main 上找不到 docs/evidence/forge-e2e-note.md');

  evidence.finishedAt = new Date().toISOString();
  evidence.ok = true;
  const text = `${JSON.stringify(evidence, null, 2)}\n`;
  if (secretsIn(text)) throw new Error('证据 JSON 中检测到秘密值，已中止写入！');
  fs.mkdirSync(E2E_DIR, { recursive: true });
  fs.writeFileSync(path.join(E2E_DIR, `evidence-${runId}.json`), text, 'utf8');
  fs.writeFileSync(path.join(E2E_DIR, 'latest.json'), text, 'utf8');
  log(`OK 证据：${path.join(E2E_DIR, 'latest.json')}`);
  log(JSON.stringify({
    runId, pr: evidence.steps.b_fork.pr, selfApproval: evidence.steps.selfApproval,
    backendScoutApproval: { httpStatus: evidence.steps.c_backendScoutApproval.httpStatus, approved: evidence.steps.c_backendScoutApproval.approved },
    mergeAttempts: evidence.steps.c_mergeAttempts, finalPr: evidence.steps.c_finalPr, afterMerge: evidence.afterMerge,
  }, null, 2));
}

main().catch((e) => {
  console.error(`[e2e] 失败：${e.message || e}`);
  process.exit(1);
});
