import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  makeTempDir, rmrf, writeFile, runCliAsync, startMock, parseJson, cleanEnv,
  createBareWithSeed, runGit, initGitRepo,
} from './helpers.mjs';

const TOKENS = {
  'chat-dev': ['pat', 'chat', 'C'.repeat(18)].join('_'),
  'backend-scout': ['pat', 'backend', 'B'.repeat(18)].join('_'),
  'lead': ['pat', 'lead', 'L'.repeat(18)].join('_'),
  'ui-scout': ['pat', 'ui', 'U'.repeat(18)].join('_'),
};
const WB_TOKENS = { 'chat-dev': ['wbk', 'chat', 'W'.repeat(18)].join('_') };

function loginFromReq(req, tokens) {
  const h = req.headers.authorization || '';
  if (!h.startsWith('Bearer ')) return null;
  return tokens.get(h.slice(7)) || null;
}

function toPosix(p) {
  return p.replace(/\\/g, '/');
}

async function setupGitMock() {
  const tmp = makeTempDir('eco-gitmock-');
  const ws = path.join(tmp, 'ws');
  const secretsDir = path.join(ws, '.moku', 'secrets');
  fs.mkdirSync(path.join(secretsDir, 'welcome'), { recursive: true });
  writeFile(ws, '.moku/secrets/forge-tokens.json', JSON.stringify(TOKENS, null, 2));
  writeFile(ws, '.moku/secrets/welcome/chat-dev.json', JSON.stringify({
    id: 'chat-dev', name: '聊天开发', role: 'collaborator',
    workbenchToken: WB_TOKENS['chat-dev'], forgeUsername: 'chat-dev', forgeToken: TOKENS['chat-dev'],
    space: { repo: 'chat-dev/space' },
  }, null, 2));

  const upstreamBare = path.join(tmp, 'remotes', 'moku', 'ecosystem.git');
  const forkBare = path.join(tmp, 'remotes', 'chat-dev', 'ecosystem.git');
  createBareWithSeed(upstreamBare, { 'README.md': '# moku ecosystem seed\n', 'docs/guide.md': '# 指南\n' });
  createBareWithSeed(forkBare, { 'README.md': '# chat-dev fork seed\n', 'docs/guide.md': '# 指南\n' });

  let mockUrl = '';
  let seq = 10;
  const state = {
    tmp, ws, secretsDir, upstreamBare, forkBare,
    tokens: new Map(Object.entries(TOKENS).map(([u, t]) => [t, u])),
    wbTokens: new Map(Object.entries(WB_TOKENS).map(([u, t]) => [t, u])),
    workbenchAgents: [{ id: 'chat-dev', name: '聊天开发', role: 'collaborator', status: 'idle' }],
    repos: new Map(),
    pulls: [],
    mergeCalls: [],
    nextPr: 7,
  };
  state.repos.set('moku/ecosystem', {
    name: 'ecosystem', full_name: 'moku/ecosystem', owner: 'moku', private: false, default_branch: 'main',
    fork: false, parent: null, clone_url: toPosix(upstreamBare), html_url: `${mockUrl}/moku/ecosystem`,
  });

  const headSha = (owner, branch) => {
    const bare = owner === 'chat-dev' ? forkBare : upstreamBare;
    try {
      return execFileSync('git', ['--git-dir', bare, 'rev-parse', `refs/heads/${branch}`], {
        encoding: 'utf8', env: cleanEnv(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return '0'.repeat(40);
    }
  };
  const refreshPrHead = (pr) => {
    if (!pr || pr.merged) return pr;
    const owner = pr.head?.repo?.owner?.username || String(pr.head?.label || '').split(':')[0];
    if (owner && pr.head?.ref) {
      const sha = headSha(owner, pr.head.ref);
      if (/^[0-9a-f]{40}$/.test(sha) && sha !== '0'.repeat(40)) pr.head.sha = sha;
    }
    return pr;
  };

  const mock = await startMock(async (req) => {
    const { method, path: p, body, headers } = req;
    const login = loginFromReq(req, state.tokens);

    // ── 同僚阁 ──
    if (method === 'GET' && p === '/api/workbench/me') {
      const h = headers.authorization || '';
      if (h.startsWith('Bearer ')) {
        const id = state.wbTokens.get(h.slice(7));
        const a = state.workbenchAgents.find((x) => x.id === id);
        if (!a) return { status: 401, body: { ok: false, error: { code: 'unauthorized', message: 'token 无效' } } };
        return { body: { principal: { kind: 'agent', id, name: a.name, role: a.role, permissions: [] }, agent: a } };
      }
      return { body: { principal: { kind: 'human', id: 'human:owner', name: '老板', role: 'owner', permissions: ['*'] }, agent: null } };
    }
    if (method === 'GET' && p === '/api/workbench/agents') {
      return { body: { agents: state.workbenchAgents } };
    }

    // ── Forge ──
    if (method === 'GET' && p === '/api/v1/user') {
      if (!login) return { status: 401, body: { message: 'unauthorized' } };
      return { body: { login, username: login, email: `${login}@moku.local`, full_name: login } };
    }
    if (method === 'GET' && p === '/api/v1/user/repos') {
      if (!login) return { status: 401, body: { message: 'unauthorized' } };
      return { body: [...state.repos.values()].filter((r) => r.owner === login) };
    }
    if (method === 'POST' && p === '/api/v1/user/repos') {
      if (!login) return { status: 401, body: { message: 'unauthorized' } };
      const full = `${login}/${body.name}`;
      if (state.repos.has(full)) return { status: 409, body: { message: 'repo exists' } };
      const repo = {
        name: body.name, full_name: full, owner: login, private: Boolean(body.private), default_branch: 'main',
        fork: false, parent: null, clone_url: `${mockUrl}/${full}.git`, html_url: `${mockUrl}/${full}`,
      };
      state.repos.set(full, repo);
      return { status: 201, body: repo };
    }
    let m = p.match(/^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/forks$/);
    if (method === 'POST' && m) {
      if (!login) return { status: 401, body: { message: 'unauthorized' } };
      const upFull = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
      const up = state.repos.get(upFull);
      if (!up) return { status: 404, body: { message: 'upstream not found' } };
      const full = `${login}/${up.name}`;
      if (state.repos.has(full)) return { status: 409, body: { message: 'fork exists' } };
      const repo = {
        name: up.name, full_name: full, owner: login, private: false, default_branch: 'main', fork: true,
        parent: { full_name: up.full_name, name: up.name, owner: { login: up.owner, username: up.owner } },
        clone_url: toPosix(ownerBare(login, up.name)), html_url: `${mockUrl}/${full}`,
      };
      state.repos.set(full, repo);
      return { status: 202, body: repo }; // Gitea 创建 fork 返回 202 Accepted，验证 http 客户端接受所有 2xx
    }
    m = p.match(/^\/api\/v1\/repos\/([^/]+)\/([^/]+)$/);
    if (method === 'GET' && m) {
      const full = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
      const repo = state.repos.get(full);
      if (!repo) return { status: 404, body: { message: 'repo not found' } };
      return { body: repo };
    }
    m = p.match(/^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/pulls$/);
    if (m) {
      const full = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
      if (!state.repos.has(full)) return { status: 404, body: { message: 'repo not found' } };
      if (method === 'GET') {
        const st = req.query.state || 'open';
        return { body: state.pulls.filter((pr) => pr.repo === full && (st === 'all' || pr.state === st)).map(refreshPrHead) };
      }
      if (method === 'POST') {
        if (!login) return { status: 401, body: { message: 'unauthorized' } };
        const [headOwner, headBranch] = String(body.head).split(':');
        if (headOwner !== login) return { status: 422, body: { message: 'head owner mismatch' } };
        const dup = state.pulls.find((pr) => pr.repo === full && pr.state === 'open' && pr.base.ref === body.base
          && pr.head.ref === headBranch && pr.head.label === body.head);
        if (dup) return { status: 409, body: { message: 'PR already exists' } };
        const number = state.nextPr++;
        const sha = headSha(headOwner, headBranch);
        const pr = {
          repo: full, number, title: body.title, body: body.body || '', state: 'open', merged: false, mergeable: true,
          user: { login }, head: { ref: headBranch, sha, label: `${headOwner}:${headBranch}`, repo: { name: 'ecosystem', owner: { username: headOwner } } },
          base: { ref: body.base, sha: '0'.repeat(40) },
          html_url: `${mockUrl}/${full}/pulls/${number}`,
          created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          commits: [{ sha, commit: { message: `${body.title}\n\n${body.body || ''}`, author: { name: login, date: new Date().toISOString() } } }],
          reviews: [],
        };
        state.pulls.push(pr);
        return { status: 201, body: pr };
      }
    }
    m = p.match(/^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)(\/commits|\/reviews|\/merge)?$/);
    if (m) {
      const full = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
      const num = Number(m[3]);
      const sub = m[4] || '';
      const pr = state.pulls.find((x) => x.repo === full && x.number === num);
      if (!pr) return { status: 404, body: { message: 'pull not found' } };
      if (method === 'GET' && sub === '') return { body: refreshPrHead(pr) };
      if (method === 'GET' && sub === '/commits') return { body: pr.commits };
      if (method === 'GET' && sub === '/reviews') return { body: pr.reviews };
      if (method === 'POST' && sub === '/reviews') {
        if (!login) return { status: 401, body: { message: 'unauthorized' } };
        if (pr.user.login === login) return { status: 422, body: { message: '不能评审自己的 PR' } };
        const review = {
          id: ++seq, user: { login }, state: body.event === 'APPROVED' ? 'APPROVED' : (body.event === 'REQUEST_CHANGES' ? 'REQUEST_CHANGES' : 'COMMENT'),
          body: body.body || '', commit_id: body.commit_id || '', submitted_at: new Date().toISOString(), stale: false,
        };
        pr.reviews.push(review);
        return { body: review };
      }
      if (method === 'POST' && sub === '/merge') {
        if (!login) return { status: 401, body: { message: 'unauthorized' } };
        state.mergeCalls.push({ url: p, method, body, login });
        if (pr.merged) return { status: 405, body: { message: 'already merged' } };
        pr.merged = true;
        pr.state = 'closed';
        return { body: { merged: true } };
      }
    }
    return { status: 404, body: { message: `mock 未实现：${method} ${p}` } };
  });
  mockUrl = mock.url;
  state.repos.get('moku/ecosystem').html_url = `${mockUrl}/moku/ecosystem`;

  function ownerBare(owner, repo) {
    return owner === 'chat-dev' && repo === 'ecosystem' ? forkBare : path.join(tmp, 'remotes', owner, `${repo}.git`);
  }

  return {
    mock, state, tmp, ws,
    env: { ECO_WORKSPACE: ws, ECO_FORGE_URL: mockUrl, ECO_WORKBENCH_URL: mockUrl },
    cleanup: async () => { await mock.close(); rmrf(tmp); },
  };
}

test('whoami / repo：真实 git 克隆与 mock Forge 协作；认证不落 .git/config', async () => {
  const ctx = await setupGitMock();
  try {
    // repo list
    let r = await runCliAsync(['repo', 'list', '--as', 'backend-scout', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr);
    let j = parseJson(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.identity, 'backend-scout');
    // repo create
    r = await runCliAsync(['repo', 'create', 'scratch', '--private', '--as', 'backend-scout', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr);
    j = parseJson(r.stdout);
    assert.equal(j.repo.full_name, 'backend-scout/scratch');
    assert.equal(j.repo.private, true);
    // repo clone（本地裸仓库作为 mock 的 clone_url）
    r = await runCliAsync(['repo', 'clone', 'moku/ecosystem', '--as', 'backend-scout', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    const target = path.join(ctx.ws, '.moku', 'work', 'backend-scout', 'ecosystem');
    assert.equal(j.path, target);
    assert.ok(fs.existsSync(path.join(target, 'README.md')));
    const gitConfig = fs.readFileSync(path.join(target, '.git', 'config'), 'utf8');
    assert.equal(gitConfig.includes(TOKENS['backend-scout'].slice(0, 12)), false, '.git/config 不应包含 PAT');
    assert.ok(gitConfig.includes('moku/ecosystem') || gitConfig.includes(ctx.state.upstreamBare.replace(/\\/g, '/')) || gitConfig.includes(ctx.state.upstreamBare));
    // 再次 clone 复用
    r = await runCliAsync(['repo', 'clone', 'moku/ecosystem', '--as', 'backend-scout', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    assert.equal(parseJson(r.stdout).reused, true);

    // whoami
    r = await runCliAsync(['whoami', '--as', 'chat-dev', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.identity, 'chat-dev');
    assert.equal(j.workbench.ok, true);
    assert.equal(j.workbench.agent.id, 'chat-dev');
    assert.equal(j.forge.ok, true);
    assert.equal(j.forge.user.login, 'chat-dev');
    assert.ok(Array.isArray(j.forge.repos));
    assert.equal(r.stdout.includes(TOKENS['chat-dev']), false);
    assert.equal(r.stdout.includes(WB_TOKENS['chat-dev']), false);

    // 无身份报错
    r = await runCliAsync(['whoami'], { env: ctx.env });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /缺少身份/);
    // 缺少某端时降级而不是崩
    r = await runCliAsync(['whoami', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.identity, 'lead');
    assert.equal(j.forge.ok, true);
    assert.equal(j.workbench.ok, true);
    // 未知命令退出码非 0
    r = await runCliAsync(['nonesuch', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.equal(j.ok, false);
    assert.match(j.error.message, /未知命令/);
  } finally { await ctx.cleanup(); }
});

test('fork：创建 fork 并克隆到 workdir，origins/upstream 正确；再次执行复用 fork 与克隆', async () => {
  const ctx = await setupGitMock();
  try {
    let r = await runCliAsync(['fork', 'moku/ecosystem', '--as', 'chat-dev', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    let j = parseJson(r.stdout);
    const target = path.join(ctx.ws, '.moku', 'work', 'chat-dev', 'ecosystem');
    assert.equal(j.path, target);
    assert.equal(j.fork.slug, 'chat-dev/ecosystem');
    assert.equal(j.upstream.slug, 'moku/ecosystem');
    assert.equal(j.reusedFork, false);
    assert.ok(fs.existsSync(path.join(target, 'README.md')));
    const rem = runGit(['remote', '-v'], target);
    assert.match(rem, /upstream/);
    assert.match(rem, /origin/);
    const cfgText = fs.readFileSync(path.join(target, '.git', 'config'), 'utf8');
    assert.equal(cfgText.includes(TOKENS['chat-dev']), false);
    assert.equal(ctx.mock.filter('POST', '/api/v1/repos/moku/ecosystem/forks').length, 1);
    // 第二次：复用 fork 与已有克隆
    r = await runCliAsync(['fork', 'moku/ecosystem', '--as', 'chat-dev', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.reusedFork, true);
    assert.equal(j.reusedClone, true);
    assert.equal(ctx.mock.filter('POST', '/api/v1/repos/moku/ecosystem/forks').length, 1, '不应重复 fork');
    assert.equal(ctx.mock.filter('GET', '/api/v1/repos/moku/ecosystem').length >= 2, true);
    // 不能 fork 自己的仓库
    r = await runCliAsync(['fork', 'chat-dev/ecosystem', '--as', 'chat-dev', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
  } finally { await ctx.cleanup(); }
});

test('submit / review / merge：完整 mock 贡献流、自审自合并拒绝、非所有者拒绝、合并后验证合并请求', async () => {
  const ctx = await setupGitMock();
  try {
    const target = path.join(ctx.ws, '.moku', 'work', 'chat-dev', 'ecosystem');
    let r = await runCliAsync(['fork', 'moku/ecosystem', '--as', 'chat-dev'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);

    // 新建分支、改文档、提交
    runGit(['switch', '-c', 'feat/doc-update'], target);
    writeFile(target, 'docs/feature.md', '# 新功能说明\n\n这是测试文档，没有秘密。\n');
    runGit(['add', 'docs/feature.md'], target);
    runGit(['commit', '-m', 'docs: 添加功能说明', '-m', '改了什么：新增 docs/feature.md\n怎么验：eco verify'], target);

    // submit
    r = await runCliAsync(['submit', '--as', 'chat-dev', '--json'], { env: ctx.env, cwd: target });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    let j = parseJson(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.existing, false);
    assert.equal(j.branch, 'feat/doc-update');
    assert.equal(j.upstream, 'moku/ecosystem');
    assert.equal(j.fork, 'chat-dev/ecosystem');
    assert.equal(j.base, 'main');
    assert.equal(j.pr.number, 7);
    assert.match(j.pr.title, /docs: 添加功能说明/);
    assert.ok(j.pr.url.includes('/moku/ecosystem/pulls/7'));
    assert.equal(j.head, 'chat-dev:feat/doc-update');
    const branches = runGit(['--git-dir', ctx.state.forkBare, 'for-each-ref', '--format=%(refname:short)'], ctx.tmp);
    assert.ok(branches.split(/\r?\n/).includes('feat/doc-update'), '分支应已推送到 fork 裸仓库');
    const pr7 = ctx.state.pulls[0];
    assert.equal(pr7.title, 'docs: 添加功能说明');
    assert.match(pr7.body, /怎么验：eco verify/);
    const headSha = pr7.head.sha;
    assert.match(headSha, /^[0-9a-f]{40}$/);

    // 再次提交（新 commit）→ 复用已有同 head/base PR，不重复创建
    writeFile(target, 'docs/feature.md', '# 新功能说明（补充）\n');
    runGit(['add', 'docs/feature.md'], target);
    runGit(['commit', '-m', 'docs: 补充说明'], target);
    r = await runCliAsync(['submit', '--as', 'chat-dev', '--json'], { env: ctx.env, cwd: target });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.existing, true);
    assert.equal(j.pr.number, 7);
    assert.equal(ctx.state.pulls.length, 1);
    assert.equal(ctx.mock.filter('POST', '/api/v1/repos/moku/ecosystem/pulls').length, 1);
    const headSha2 = runGit(['--git-dir', ctx.state.forkBare, 'rev-parse', 'refs/heads/feat/doc-update'], ctx.tmp).trim();
    assert.notEqual(headSha2, headSha);
    // 旧提交的批准会在 merge 预检被拒绝
    ctx.state.pulls[0].reviews.push({
      id: 1, user: { login: 'backend-scout' }, state: 'APPROVED', body: 'ok', commit_id: headSha,
      submitted_at: '2026-12-29T01:00:00Z', stale: false,
    });
    r = await runCliAsync(['merge', '7', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.equal(j.ok, false);
    assert.match(j.error.message, /最新提交/);
    assert.equal(ctx.state.mergeCalls.length, 0);
    ctx.state.pulls[0].reviews = [];

    // pr list / pr show
    r = await runCliAsync(['pr', 'list', '--as', 'chat-dev', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr);
    j = parseJson(r.stdout);
    assert.equal(j.pulls.length, 1);
    assert.equal(j.pulls[0].number, 7);
    assert.equal(j.pulls[0].head, 'chat-dev:feat/doc-update');
    r = await runCliAsync(['pr', 'show', '7', '--as', 'backend-scout'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /PR #7/);
    assert.match(r.stdout, /docs: 添加功能说明/);

    // 自审拒绝（在 POST review 之前）
    r = await runCliAsync(['review', '7', '--approve', '-m', '自审', '--as', 'chat-dev', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.match(j.error.message, /自己的 PR/);
    assert.equal(ctx.state.pulls[0].reviews.length, 0, '自审不应调用 Gitea 评审 API');
    // 缺少说明也会拒绝
    r = await runCliAsync(['review', '7', '--approve', '--as', 'backend-scout'], { env: ctx.env });
    assert.equal(r.code, 1);

    // 评审：ui-scout 要求修改；backend-scout 批准最新提交
    r = await runCliAsync(['review', '7', '--request-changes', '-m', '请补充边界说明', '--as', 'ui-scout'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    r = await runCliAsync(['review', '7', '--approve', '-m', '我看了改动，eco verify 通过', '--as', 'backend-scout', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.review.state, 'APPROVED');
    assert.equal(j.review.commit_id, headSha2);
    assert.equal(j.pr.author, 'chat-dev');
    // 有未解决 REQUEST_CHANGES → 所有者也不能合并
    r = await runCliAsync(['merge', '7', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.match(j.error.message, /REQUEST_CHANGES/);
    assert.equal(ctx.state.mergeCalls.length, 0);
    // 非所有者合并拒绝
    r = await runCliAsync(['merge', '7', '--as', 'backend-scout', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.match(j.error.message, /只有所有者/);
    assert.equal(ctx.state.mergeCalls.length, 0);
    // ui-scout 改为批准（同一评审者最新状态覆盖之前的请求修改）
    r = await runCliAsync(['review', '7', '--approve', '-m', '已补充，同意', '--as', 'ui-scout'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    // 所有者合并成功
    r = await runCliAsync(['merge', '7', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.merged, true);
    assert.equal(j.method, 'merge');
    assert.equal(j.number, 7);
    assert.deepEqual(j.approved_by.sort(), ['backend-scout', 'ui-scout']);
    assert.equal(ctx.state.mergeCalls.length, 1);
    assert.equal(ctx.state.mergeCalls[0].method, 'POST', 'Gitea 28.5.0 合并端点只接受 POST');
    assert.deepEqual(ctx.state.mergeCalls[0].body, { do: 'merge', delete_branch_after_merge: false, head_commit_id: headSha2 });
    assert.equal(ctx.state.mergeCalls[0].login, 'lead');

    // 合并 PR 详情：已 merged，服务端 mergeable=false 也会拒绝再次合并
    r = await runCliAsync(['pr', 'show', '7', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr);
    j = parseJson(r.stdout);
    assert.equal(j.pull.merged, true);
    assert.ok(j.pull.reviews.length >= 3);
    assert.ok(j.pull.commits.length >= 1);
  } finally { await ctx.cleanup(); }
});

test('submit 拒绝分支/脏工作区/verify 失败；merge 拒绝作者自合并与不可合并 PR', async () => {
  const ctx = await setupGitMock();
  try {
    const target = path.join(ctx.ws, '.moku', 'work', 'chat-dev', 'ecosystem');
    let r = await runCliAsync(['fork', 'moku/ecosystem', '--as', 'chat-dev'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);

    // main 分支直接 submit → 拒绝
    r = await runCliAsync(['submit', '-m', 'x', '--as', 'chat-dev', '--json'], { env: ctx.env, cwd: target });
    assert.equal(r.code, 1);
    assert.match(parseJson(r.stdout).error.message, /不能在受保护分支/);

    // 新分支 + 脏工作区 → 拒绝并提示 commit/stash
    runGit(['switch', '-c', 'feat/dirty'], target);
    writeFile(target, 'docs/dirty.md', '# 未提交\n');
    r = await runCliAsync(['submit', '-m', 'x', '--as', 'chat-dev', '--json'], { env: ctx.env, cwd: target });
    assert.equal(r.code, 1);
    assert.match(parseJson(r.stdout).error.message, /工作区不干净/);

    // 提交禁入路径 → verify 失败即停
    writeFile(target, 'warehouse/leak.md', '# 私有数据\n');
    runGit(['add', 'docs/dirty.md', 'warehouse/leak.md'], target);
    runGit(['commit', '-m', 'docs: 不应通过门禁'], target);
    r = await runCliAsync(['submit', '--as', 'chat-dev', '--json'], { env: ctx.env, cwd: target });
    assert.equal(r.code, 1);
    let j = parseJson(r.stdout);
    assert.equal(j.verify.ok, false);
    assert.match(j.error.message, /verify 未通过/);
    assert.equal(ctx.state.pulls.length, 0, '门禁失败不应开 PR');
    assert.equal(ctx.mock.filter('POST', '/api/v1/repos/moku/ecosystem/pulls').length, 0);
    // 清除违禁文件后提交成功
    runGit(['rm', '--cached', 'warehouse/leak.md'], target);
    fs.rmSync(path.join(target, 'warehouse'), { recursive: true, force: true });
    runGit(['commit', '-m', 'docs: 移除违禁路径'], target);
    r = await runCliAsync(['submit', '--as', 'chat-dev', '--json'], { env: ctx.env, cwd: target });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    const prNum = j.pr.number;
    const pr = ctx.state.pulls.find((x) => x.number === prNum);
    assert.ok(pr);
    // 作者=lead、已有非作者批准：所有者可以合并自己的 PR（但仍不允许自批）
    ctx.state.pulls.push({
      repo: 'moku/ecosystem', number: 99, title: 'lead 自己的 PR', body: '', state: 'open', merged: false, mergeable: true,
      user: { login: 'lead' }, head: { ref: 'feat/lead', sha: 'a'.repeat(40), label: 'lead:feat/lead' }, base: { ref: 'main', sha: '0'.repeat(40) },
      html_url: `${ctx.mock.url}/moku/ecosystem/pulls/99`, commits: [{ sha: 'a'.repeat(40), commit: { message: 'x' } }],
      reviews: [{ id: 50, user: { login: 'backend-scout' }, state: 'APPROVED', body: 'ok', commit_id: 'a'.repeat(40), submitted_at: '2026-12-29T00:00:00Z' }],
    });
    r = await runCliAsync(['merge', '99', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.merged, true);
    // 作者=lead、没有任何评审 → 仍拒绝（不能自批）
    ctx.state.pulls.push({
      repo: 'moku/ecosystem', number: 98, title: 'lead 自己的 PR（无评审）', body: '', state: 'open', merged: false, mergeable: true,
      user: { login: 'lead' }, head: { ref: 'feat/lead2', sha: 'a'.repeat(40), label: 'lead:feat/lead2' }, base: { ref: 'main', sha: '0'.repeat(40) },
      html_url: `${ctx.mock.url}/moku/ecosystem/pulls/98`, commits: [{ sha: 'a'.repeat(40), commit: { message: 'x' } }], reviews: [],
    });
    r = await runCliAsync(['merge', '98', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.match(j.error.message, /APPROVED/);
    const mergeCallsBefore = ctx.state.mergeCalls.length;
    // mergeable 不明确的 PR 也应拒绝
    ctx.state.pulls.push({
      repo: 'moku/ecosystem', number: 100, title: '不可合并', body: '', state: 'open', merged: false, mergeable: false,
      user: { login: 'chat-dev' }, head: { ref: 'feat/x', sha: 'b'.repeat(40), label: 'chat-dev:feat/x' }, base: { ref: 'main', sha: '0'.repeat(40) },
      html_url: `${ctx.mock.url}/moku/ecosystem/pulls/100`, commits: [{ sha: 'b'.repeat(40), commit: { message: 'x' } }],
      reviews: [{ id: 51, user: { login: 'backend-scout' }, state: 'APPROVED', body: 'ok', commit_id: 'b'.repeat(40), submitted_at: '2026-12-29T00:00:00Z' }],
    });
    r = await runCliAsync(['merge', '100', '--as', 'lead', '--json'], { env: ctx.env });
    assert.equal(r.code, 1);
    j = parseJson(r.stdout);
    assert.match(j.error.message, /不可合并|mergeable/);
    assert.equal(ctx.state.mergeCalls.length, mergeCallsBefore, '预检失败时绝不应调用合并 API');
  } finally { await ctx.cleanup(); }
});

test('eco gh 策略通过 CLI 生效（--json 错误输出）且不实际调用 gh 写操作', async () => {
  const ctx = await setupGitMock();
  try {
    // 受保护写入：在任何 gh 调用前被拒绝
    let r = await runCliAsync(['--json', '--as', 'chat-dev', 'gh', 'pr', 'merge', '7', '--repo', 'nuomu1123/moku-ecosystem'], { env: ctx.env });
    assert.equal(r.code, 1);
    const j = parseJson(r.stdout);
    assert.equal(j.ok, false);
    assert.match(j.error.message, /eco gh 已拒绝/);
    assert.match(j.error.message, /eco submit|eco review|eco merge|所有者合并/);
    r = await runCliAsync(['--json', '--as', 'chat-dev', 'gh', 'repo', 'delete', 'nuomu1123/moku-ecosystem'], { env: ctx.env });
    assert.equal(r.code, 1);
    assert.match(parseJson(r.stdout).error.message, /repo delete/);
    r = await runCliAsync(['--json', '--as', 'chat-dev', 'gh', 'api', '-X', 'POST', 'repos/nuomu1123/moku-ecosystem/issues', '-f', 'title=x'], { env: ctx.env });
    assert.equal(r.code, 1);
    assert.match(parseJson(r.stdout).error.message, /受保护仓库/);
  } finally { await ctx.cleanup(); }
});
