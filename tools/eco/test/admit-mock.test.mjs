import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  makeTempDir, rmrf, writeFile, runCliAsync, startMock, parseJson,
} from './helpers.mjs';

const ADMIN_PASS = ['admin', 'Pass123!'].join('-');

function createMockState() {
  let seq = 0;
  const state = {
    agents: [],
    workbenchTokens: new Map(),
    users: new Map(),
    tokens: new Map(),
    teams: [{ id: 1, name: 'maintainers', slug: 'maintainers' }, { id: 2, name: 'contributors', slug: 'contributors' }],
    teamMembers: new Map(),
    repos: new Map(),
    contents: new Map(),
    failTeams: false,
  };
  state.nextId = () => ++seq;
  state.tokenFor = (username) => {
    for (const [t, u] of state.tokens) if (u === username) return t;
    return null;
  };
  return state;
}

function authUser(req, state) {
  const h = req.headers.authorization || '';
  if (h.startsWith('Basic ')) {
    const [u, p] = Buffer.from(h.slice(6), 'base64').toString('utf8').split(':');
    if (u === 'nuomu' && p === ADMIN_PASS) return { username: 'nuomu', admin: true };
    return null;
  }
  if (h.startsWith('Bearer ')) {
    const t = h.slice(7);
    const u = state.tokens.get(t);
    if (u) return { username: u, admin: false };
  }
  return null;
}

async function startAdmitMock(state) {
  return startMock(async (req, ctx) => {
    const { method, path: p, body, headers } = req;
    // ── 同僚阁 ──
    if (method === 'GET' && p === '/api/workbench/me') {
      const h = headers.authorization || '';
      if (h.startsWith('Bearer ')) {
        const id = state.workbenchTokens.get(h.slice(7));
        const a = state.agents.find((x) => x.id === id);
        if (!a) return { status: 401, body: { ok: false, error: { code: 'unauthorized', message: '无效 token' } } };
        return { body: { principal: { kind: 'agent', id, name: a.name, role: a.role, permissions: ['*'] }, agent: a } };
      }
      return { body: { principal: { kind: 'human', id: 'human:owner', name: '老板', role: 'owner', permissions: ['*'] }, agent: null } };
    }
    if (method === 'GET' && p === '/api/workbench/agents') {
      return { body: { agents: state.agents } };
    }
    if (method === 'POST' && p === '/api/workbench/agents') {
      if (!body || !body.id || !body.name) return { status: 400, body: { ok: false, error: { code: 'bad_input', message: '缺少 id/name' } } };
      if (state.agents.some((a) => a.id === body.id)) return { status: 409, body: { ok: false, error: { code: 'agent_exists', message: '同僚 ID 已存在' } } };
      const agent = {
        id: body.id, name: body.name, role: body.role || 'collaborator', status: 'idle',
        product: body.product || '', model: body.model || '', skills: body.skills || [],
        createdAt: new Date().toISOString(),
      };
      state.agents.push(agent);
      const token = `wbk_test_${state.nextId()}${'Q'.repeat(20)}`;
      state.workbenchTokens.set(token, agent.id);
      return { body: { agent, token } };
    }
    const rotate = p.match(/^\/api\/workbench\/agents\/([^/]+)\/rotate-token$/);
    if (method === 'POST' && rotate) {
      const id = decodeURIComponent(rotate[1]);
      const a = state.agents.find((x) => x.id === id);
      if (!a) return { status: 404, body: { ok: false, error: { code: 'not_found', message: '不存在' } } };
      for (const [t, uid] of [...state.workbenchTokens]) if (uid === id) state.workbenchTokens.delete(t);
      const token = `wbk_rot_${state.nextId()}${'R'.repeat(20)}`;
      state.workbenchTokens.set(token, id);
      return { body: { agentId: id, token } };
    }

    // ── Forge ──
    if (method === 'GET' && p === '/api/v1/users/nuomu') {
      if (!state.users.has('nuomu')) return { status: 404, body: { message: 'not found' } };
      return { body: { login: 'nuomu', username: 'nuomu', email: 'nuomu@moku.local' } };
    }
    let m = p.match(/^\/api\/v1\/users\/([^/]+)$/);
    if (method === 'GET' && m) {
      const u = decodeURIComponent(m[1]);
      if (u === 'nuomu' || !state.users.has(u)) return { status: 404, body: { message: 'user does not exist' } };
      // 真实 Gitea：visibility=private 的用户对匿名请求返回 404，带管理员凭据才可见。
      if (!authUser(req, state)?.admin) return { status: 404, body: { message: 'user does not exist' } };
      const rec = state.users.get(u);
      return { body: { login: u, username: u, email: rec.email } };
    }
    if (method === 'POST' && p === '/api/v1/admin/users') {
      const actor = authUser(req, state);
      if (!actor?.admin) return { status: 401, body: { message: 'admin auth required' } };
      if (state.users.has(body.username)) return { status: 422, body: { message: 'user already exists' } };
      const rec = { username: body.username, email: body.email, password: body.password };
      state.users.set(body.username, rec);
      return { status: 201, body: { login: rec.username, username: rec.username, email: rec.email } };
    }
    m = p.match(/^\/api\/v1\/admin\/users\/([^/]+)$/);
    if (method === 'PATCH' && m) {
      const actor = authUser(req, state);
      if (!actor?.admin) return { status: 401, body: { message: 'admin auth required' } };
      const u = decodeURIComponent(m[1]);
      const rec = state.users.get(u);
      if (!rec) return { status: 404, body: { message: 'not found' } };
      if (body.password) rec.password = body.password;
      if (body.email) rec.email = body.email;
      return { body: { login: u, username: u, email: rec.email } };
    }
    m = p.match(/^\/api\/v1\/users\/([^/]+)\/tokens$/);
    if (method === 'POST' && m) {
      const actor = authUser(req, state);
      if (!actor?.admin) return { status: 401, body: { message: 'admin auth required' } };
      const u = decodeURIComponent(m[1]);
      if (!state.users.has(u)) return { status: 404, body: { message: 'not found' } };
      const token = `pat_test_${state.nextId()}${'T'.repeat(24)}`;
      state.tokens.set(token, u);
      return { status: 201, body: { id: state.nextId(), name: body?.name || 't', sha1: token } };
    }
    if (method === 'GET' && p === '/api/v1/user') {
      const actor = authUser(req, state);
      if (!actor) return { status: 401, body: { message: 'unauthorized' } };
      return { body: { login: actor.username, username: actor.username, email: `${actor.username}@moku.local` } };
    }
    if (method === 'GET' && p === '/api/v1/user/repos') {
      const actor = authUser(req, state);
      if (!actor) return { status: 401, body: { message: 'unauthorized' } };
      return { body: [...state.repos.values()].filter((r) => r.owner === actor.username) };
    }
    if (method === 'GET' && p === '/api/v1/orgs/moku/teams') {
      const actor = authUser(req, state);
      if (!actor?.admin) return { status: 401, body: { message: 'admin auth required' } };
      if (state.failTeams) return { status: 500, body: { message: 'teams 接口暂时故障' } };
      return { body: state.teams };
    }
    m = p.match(/^\/api\/v1\/teams\/(\d+)\/members\/([^/]+)$/);
    if (method === 'PUT' && m) {
      const actor = authUser(req, state);
      if (!actor?.admin) return { status: 401, body: { message: 'admin auth required' } };
      const teamId = Number(m[1]);
      const u = decodeURIComponent(m[2]);
      const set = state.teamMembers.get(teamId) || new Set();
      set.add(u);
      state.teamMembers.set(teamId, set);
      return { status: 204, body: undefined };
    }
    m = p.match(/^\/api\/v1\/repos\/([^/]+)\/([^/]+)$/);
    if (method === 'GET' && m) {
      const full = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
      const repo = state.repos.get(full);
      if (!repo) return { status: 404, body: { message: 'repo not found' } };
      return { body: repo };
    }
    if (method === 'POST' && p === '/api/v1/user/repos') {
      const actor = authUser(req, state);
      if (!actor) return { status: 401, body: { message: 'unauthorized' } };
      const full = `${actor.username}/${body.name}`;
      const plan = state.repoCreatePlan?.shift();
      if (plan === 'fail-not-created') return { status: 500, body: { message: 'NtCreateDirectoryObject 0xC0000022' } };
      if (state.repos.has(full)) return { status: 409, body: { message: 'repo exists' } };
      const repo = {
        name: body.name, full_name: full, owner: actor.username, private: Boolean(body.private),
        default_branch: 'main', fork: false, parent: null,
        clone_url: `http://127.0.0.1:3300/${full}.git`, html_url: `http://127.0.0.1:3300/${full}`,
      };
      state.repos.set(full, repo);
      state.contents.set(full, { 'README.md': `# ${body.name}\n` });
      if (plan === 'fail-but-created') return { status: 500, body: { message: 'NtCreateDirectoryObject 0xC0000022' } };
      return { status: 201, body: repo };
    }
    m = p.match(/^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/);
    if (m) {
      const full = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
      const file = decodeURIComponent(m[3]);
      const repo = state.repos.get(full);
      if (!repo) return { status: 404, body: { message: 'repo not found' } };
      const files = state.contents.get(full) || {};
      if (method === 'GET') {
        if (!(file in files)) return { status: 404, body: { message: 'file not found' } };
        return { body: { path: file, sha: `sha-${file}`, content: Buffer.from(files[file], 'utf8').toString('base64') } };
      }
      if (method === 'PUT' || method === 'POST') {
        if (method === 'PUT' && !body.sha) return { status: 422, body: { message: 'sha required' } };
        files[file] = Buffer.from(body.content, 'base64').toString('utf8');
        state.contents.set(full, files);
        return { status: method === 'POST' ? 201 : 200, body: { content: { path: file, sha: `sha-${Date.now()}` } } };
      }
    }
    return { status: 404, body: { message: `mock 未实现：${method} ${p}` } };
  });
}

function setupWorkspace() {
  const ws = makeTempDir('eco-admit-ws-');
  const secrets = path.join(ws, '.moku', 'secrets');
  fs.mkdirSync(path.join(secrets, 'welcome'), { recursive: true });
  writeFile(ws, '.moku/secrets/forge-tokens.json', JSON.stringify({ other: 'existing-token-value-not-real' }));
  writeFile(ws, '.moku/secrets/forge-accounts.json', JSON.stringify({
    nuomu: { username: 'nuomu', email: 'nuomu@moku.local', password: ['ad', 'min'].join('') + 'x9', role: 'owner', admin: true },
  }));
  return { ws, secrets };
}

test('admit：非所有者被拒绝，且不产生任何写入', async () => {
  const state = createMockState();
  const mock = await startAdmitMock(state);
  const { ws } = setupWorkspace();
  try {
    const r = await runCliAsync(['admit', 'newbie', '--name', '新人', '--as', 'backend-scout', '--json'], {
      env: { ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url, ECO_FORGE_ADMIN_USER: 'nuomu', ECO_FORGE_ADMIN_PASSWORD: ADMIN_PASS },
    });
    assert.equal(r.code, 1);
    const j = parseJson(r.stdout);
    assert.equal(j.ok, false);
    assert.match(j.error.message, /只有所有者/);
    assert.equal(mock.requests.length, 0, '非所有者应在任何网络调用前被拒绝');
    assert.equal(state.agents.length, 0);
    assert.equal(fs.existsSync(path.join(ws, '.moku/secrets/welcome/newbie.json')), false);
  } finally { await mock.close(); rmrf(ws); }
});

test('admit：缺少身份给出清晰指引；缺少管理员凭据明确报错', async () => {
  const mock = await startMock(async () => ({ status: 500, body: { message: '不应被调用' } }));
  const { ws } = setupWorkspace();
  try {
    let r = await runCliAsync(['admit', 'newbie', '--name', '新人'], {
      env: { ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url },
    });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /缺少身份/);
    assert.match(r.stderr, /--as/);
    r = await runCliAsync(['admit', 'newbie', '--name', '新人', '--as', 'lead'], {
      env: { ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url, ECO_FORGE_ACCOUNTS: path.join(ws, 'empty-accounts.json'), ECO_FORGE_TOKENS: path.join(ws, 'empty-tokens.json') },
    });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /管理员凭据/);
  } finally { await mock.close(); rmrf(ws); }
});

test('admit：完整流程创建同僚阁账号、Forge 用户/PAT/团队/space/欢迎包，输出不泄漏秘密', async () => {
  const state = createMockState();
  const mock = await startAdmitMock(state);
  const { ws, secrets } = setupWorkspace();
  try {
    const env = {
      ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url,
      ECO_FORGE_ADMIN_USER: 'nuomu', ECO_FORGE_ADMIN_PASSWORD: ADMIN_PASS,
    };
    const r = await runCliAsync(['admit', 'newbie', '--name', '新人', '--role', 'collaborator', '--skills', 'node,testing', '--product', 'DSH', '--model', 'deepseek', '--as', 'lead', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    const j = parseJson(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.admitted.id, 'newbie');
    assert.equal(j.admitted.role, 'collaborator');
    assert.equal(j.admitted.space.repo, 'newbie/space');
    assert.equal(j.admitted.forge.team, 'contributors');
    assert.equal(j.steps.length, 6);
    assert.ok(j.steps.every((s) => s.ok));

    // 欢迎包
    const welcomePath = path.join(secrets, 'welcome', 'newbie.json');
    assert.ok(fs.existsSync(welcomePath));
    const welcome = JSON.parse(fs.readFileSync(welcomePath, 'utf8'));
    const wbToken = state.workbenchTokens.keys().next().value;
    const pat = state.tokenFor('newbie');
    assert.equal(welcome.id, 'newbie');
    assert.equal(welcome.name, '新人');
    assert.equal(welcome.role, 'collaborator');
    assert.equal(welcome.workbenchToken, wbToken);
    assert.equal(welcome.forgeUsername, 'newbie');
    assert.equal(welcome.forgeToken, pat);
    assert.equal(welcome.space.repo, 'newbie/space');
    assert.ok(welcome.space.webUrl.includes('/newbie/space'));
    assert.ok(Array.isArray(welcome.nextSteps) && welcome.nextSteps.some((s) => s.includes('whoami')));
    // 账号/令牌文件合并写（保留既有条目）
    const accounts = JSON.parse(fs.readFileSync(path.join(secrets, 'forge-accounts.json'), 'utf8'));
    assert.ok(accounts.nuomu, '既有 nuomu 账号应保留');
    assert.equal(accounts.newbie.username, 'newbie');
    assert.equal(accounts.newbie.role, 'collaborator');
    assert.equal(accounts.newbie.admin, false);
    assert.equal(accounts.newbie.password, state.users.get('newbie').password);
    const tokens = JSON.parse(fs.readFileSync(path.join(secrets, 'forge-tokens.json'), 'utf8'));
    assert.equal(tokens.other, 'existing-token-value-not-real');
    assert.equal(tokens.newbie, pat);

    // 终端输出不含任何秘密
    const adminPasswordOfNewbie = state.users.get('newbie').password;
    for (const secret of [wbToken, pat, adminPasswordOfNewbie, ADMIN_PASS]) {
      assert.equal(r.stdout.includes(secret), false, 'stdout 不应包含秘密');
      assert.equal(r.stderr.includes(secret), false, 'stderr 不应包含秘密');
    }
    // 服务端调用核对
    const createAgent = mock.find('POST', '/api/workbench/agents');
    assert.equal(createAgent.body.id, 'newbie');
    assert.deepEqual(createAgent.body.skills, ['node', 'testing']);
    assert.equal(mock.find('POST', '/api/v1/admin/users').body.username, 'newbie');
    assert.equal(mock.find('POST', '/api/v1/users/newbie/tokens').headers.authorization.startsWith('Basic '), true);
    assert.equal(mock.find('PUT', '/api/v1/teams/2/members/newbie').method, 'PUT');
    assert.equal(state.teamMembers.get(2).has('newbie'), true);
    const repoCreate = mock.find('POST', '/api/v1/user/repos');
    assert.equal(repoCreate.body.name, 'space');
    assert.equal(repoCreate.body.private, true);
    const readme = state.contents.get('newbie/space')['README.md'];
    assert.ok(readme.includes('新人'));
    assert.ok(readme.includes('newbie'));
  } finally { await mock.close(); rmrf(ws); }
});

test('admit：重复执行清晰报错；--resume 对完整欢迎包幂等不轮换 token', async () => {
  const state = createMockState();
  const mock = await startAdmitMock(state);
  const { ws, secrets } = setupWorkspace();
  try {
    const env = {
      ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url,
      ECO_FORGE_ADMIN_USER: 'nuomu', ECO_FORGE_ADMIN_PASSWORD: ADMIN_PASS,
    };
    let r = await runCliAsync(['admit', 'newbie', '--name', '新人', '--role', 'maintainer', '--as', 'lead', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    const welcome1 = JSON.parse(fs.readFileSync(path.join(secrets, 'welcome', 'newbie.json'), 'utf8'));
    assert.equal(state.teamMembers.get(1).has('newbie'), true, 'maintainer 应加入 maintainers 团队');

    // 默认重复：报错，且不产生新用户/新 token
    const beforeUsers = state.users.size;
    const beforeTokens = state.tokens.size;
    r = await runCliAsync(['admit', 'newbie', '--name', '新人', '--role', 'maintainer', '--as', 'lead', '--json'], { env });
    assert.equal(r.code, 1);
    const j = parseJson(r.stdout);
    assert.equal(j.ok, false);
    assert.match(j.error.message, /已存在|已有/);
    assert.match(j.error.message, /--resume/);
    assert.equal(state.users.size, beforeUsers);
    assert.equal(state.tokens.size, beforeTokens);

    // --resume 完整欢迎包：幂等，不 rotate、不新建用户
    const rotateCountBefore = mock.filter('POST', '/api/workbench/agents/newbie/rotate-token').length;
    r = await runCliAsync(['admit', 'newbie', '--name', '新人', '--role', 'maintainer', '--as', 'lead', '--resume', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    const j2 = parseJson(r.stdout);
    assert.equal(j2.ok, true, `resume 输出异常：${JSON.stringify(r.stdout).slice(0, 600)}`);
    assert.equal(j2.steps[0].name, 'already-complete');
    assert.equal(mock.filter('POST', '/api/workbench/agents/newbie/rotate-token').length, rotateCountBefore);
    const welcome2 = JSON.parse(fs.readFileSync(path.join(secrets, 'welcome', 'newbie.json'), 'utf8'));
    assert.equal(welcome2.workbenchToken, welcome1.workbenchToken);
    assert.equal(welcome2.forgeToken, welcome1.forgeToken);
  } finally { await mock.close(); rmrf(ws); }
});

test('admit：半成品 --resume 续跑——已有同僚阁账号轮换 token、已有 Forge 用户重置密码、复用 PAT', async () => {
  const state = createMockState();
  // 预置半成品：同僚阁 agent 存在；Forge 用户存在但本地 accounts 无密码记录；PAT 已保存
  state.agents.push({ id: 'half', name: '半成品', role: 'maintainer', status: 'idle' });
  state.users.set('half', { username: 'half', email: 'half@moku.local', password: ['old', 'pw', 'REDACTED'].join('-') });
  const existingPat = `pat_test_existing${'H'.repeat(20)}`;
  state.tokens.set(existingPat, 'half');
  const mock = await startAdmitMock(state);
  const { ws, secrets } = setupWorkspace();
  writeFile(ws, '.moku/secrets/forge-tokens.json', JSON.stringify({ half: existingPat, other: 'keep' }));
  try {
    const env = {
      ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url,
      ECO_FORGE_ADMIN_USER: 'nuomu', ECO_FORGE_ADMIN_PASSWORD: ADMIN_PASS,
    };
    const r = await runCliAsync(['admit', 'half', '--name', '半成品', '--role', 'maintainer', '--as', 'lead', '--resume', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    const j = parseJson(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(mock.filter('POST', '/api/v1/admin/users').length, 0, '不应重复创建 Forge 用户');
    assert.equal(mock.filter('POST', '/api/workbench/agents').length, 0, '不应重复创建同僚阁账号');
    assert.equal(mock.filter('POST', '/api/workbench/agents/half/rotate-token').length, 1, '缺欢迎包 token 时应轮换一次');
    assert.equal(mock.filter('PATCH', '/api/v1/admin/users/half').length, 1, '缺本地密码时应重置一次');
    assert.equal(mock.filter('POST', '/api/v1/users/half/tokens').length, 0, '已有有效 PAT 应复用');
    const welcome = JSON.parse(fs.readFileSync(path.join(secrets, 'welcome', 'half.json'), 'utf8'));
    assert.equal(welcome.forgeToken, existingPat);
    assert.equal(welcome.workbenchToken, [...state.workbenchTokens.entries()].find(([, id]) => id === 'half')[0]);
    const accounts = JSON.parse(fs.readFileSync(path.join(secrets, 'forge-accounts.json'), 'utf8'));
    assert.equal(accounts.half.password, state.users.get('half').password);
    const tokens = JSON.parse(fs.readFileSync(path.join(secrets, 'forge-tokens.json'), 'utf8'));
    assert.equal(tokens.other, 'keep');
    assert.equal(tokens.half, existingPat);
    // 已有仓库则复用
    assert.equal(welcome.space.repo, 'half/space');
    for (const secret of [welcome.workbenchToken, welcome.forgeToken, state.users.get('half').password]) {
      assert.equal(r.stdout.includes(secret), false);
      assert.equal(r.stderr.includes(secret), false);
    }
  } finally { await mock.close(); rmrf(ws); }
});

test('admit：中途失败报告停在哪一步与续跑提示；修复后 --resume 不重复创建', async () => {
  const state = createMockState();
  const mock = await startAdmitMock(state);
  const { ws, secrets } = setupWorkspace();
  try {
    const env = {
      ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url,
      ECO_FORGE_ADMIN_USER: 'nuomu', ECO_FORGE_ADMIN_PASSWORD: ADMIN_PASS,
    };
    state.failTeams = true;
    let r = await runCliAsync(['admit', 'broken', '--name', '断点', '--as', 'lead', '--json'], { env });
    assert.equal(r.code, 1);
    let j = parseJson(r.stdout);
    assert.equal(j.ok, false);
    assert.equal(j.failedAt, 'org-team');
    assert.equal(j.steps.find((s) => s.name === 'workbench-agent').ok, true);
    assert.equal(j.steps.find((s) => s.name === 'forge-account').ok, true);
    assert.equal(j.steps.find((s) => s.name === 'forge-token').ok, true);
    assert.equal(j.steps.find((s) => s.name === 'org-team').ok, false);
    assert.match(j.hint, /--resume/);
    // 账号与 PAT 已落盘，欢迎包尚未写
    const tokens = JSON.parse(fs.readFileSync(path.join(secrets, 'forge-tokens.json'), 'utf8'));
    assert.ok(tokens.broken);
    const accounts = JSON.parse(fs.readFileSync(path.join(secrets, 'forge-accounts.json'), 'utf8'));
    assert.ok(accounts.broken && accounts.broken.password);
    assert.equal(fs.existsSync(path.join(secrets, 'welcome', 'broken.json')), false);
    assert.equal(mock.filter('POST', '/api/v1/admin/users').length, 1);
    assert.equal(mock.filter('POST', '/api/workbench/agents').length, 1);
    for (const secret of [tokens.broken, accounts.broken.password, ADMIN_PASS]) {
      assert.equal(r.stdout.includes(secret), false);
      assert.equal(r.stderr.includes(secret), false);
    }

    // 修复后 --resume：不重复建账号，补齐团队/仓库/欢迎包
    state.failTeams = false;
    r = await runCliAsync(['admit', 'broken', '--name', '断点', '--as', 'lead', '--resume', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    j = parseJson(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(mock.filter('POST', '/api/v1/admin/users').length, 1, '续跑不应重复创建 Forge 用户');
    assert.equal(mock.filter('POST', '/api/workbench/agents').length, 1, '续跑不应重复创建同僚阁账号');
    // 欢迎包尚未写入，同僚阁 token 只能通过 rotate-token 取回 → 应恰好调用 1 次
    assert.equal(mock.filter('POST', '/api/workbench/agents/broken/rotate-token').length, 1);
    const welcome = JSON.parse(fs.readFileSync(path.join(secrets, 'welcome', 'broken.json'), 'utf8'));
    assert.equal(welcome.workbenchToken, [...state.workbenchTokens.entries()].find(([, id]) => id === 'broken')[0]);
  } finally { await mock.close(); rmrf(ws); }
});

test('admit：建仓 5xx 恢复（已创建则查回复用 / 未创建最多重试一次）与 --resume 以管理员查私有用户不误报 409', async () => {
  const state = createMockState();
  const mock = await startAdmitMock(state);
  const { ws, secrets } = setupWorkspace();
  try {
    const env = {
      ECO_WORKSPACE: ws, ECO_FORGE_URL: mock.url, ECO_WORKBENCH_URL: mock.url,
      ECO_FORGE_ADMIN_USER: 'nuomu', ECO_FORGE_ADMIN_PASSWORD: ADMIN_PASS,
    };
    state.repoCreatePlan = ['fail-but-created', 'fail-not-created'];

    // 第一次建仓：服务端 500 但仓库已创建 → 只 1 次 POST，查回复用
    let r = await runCliAsync(['admit', 'flaky1', '--name', '夹具一', '--as', 'lead', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    assert.equal(state.users.has('flaky1'), true);
    assert.equal(state.repos.has('flaky1/space'), true);

    // 第二次建仓：服务端 500 且未创建 → 查 404 后仅重试 1 次成功（共 2 次 POST）
    r = await runCliAsync(['admit', 'flaky2', '--name', '夹具二', '--as', 'lead', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    assert.equal(state.repos.has('flaky2/space'), true);
    assert.equal(state.repoCreatePlan.length, 0, '两种 5xx 情形各消耗一条计划');
    const spaceCreates = mock.filter('POST', '/api/v1/user/repos').filter((x) => x.body?.name === 'space');
    assert.equal(spaceCreates.length, 3, 'flaky1 1 次 + flaky2 2 次');

    // 删除欢迎包后 --resume：Forge 私有用户对匿名不可见，必须用管理员查询；不应误报 409 / 重复建用户
    fs.rmSync(path.join(secrets, 'welcome', 'flaky2.json'));
    r = await runCliAsync(['admit', 'flaky2', '--name', '夹具二', '--as', 'lead', '--resume', '--json'], { env });
    assert.equal(r.code, 0, r.stderr + r.stdout);
    assert.equal(mock.filter('POST', '/api/v1/admin/users').length, 2, '只应有 flaky1/flaky2 两次建用户');
    assert.equal(
      mock.filter('POST', '/api/v1/user/repos').filter((x) => x.body?.name === 'space').length,
      3,
      '续跑应复用已有 space 仓库，不再 POST',
    );
    const welcome = JSON.parse(fs.readFileSync(path.join(secrets, 'welcome', 'flaky2.json'), 'utf8'));
    assert.equal(welcome.id, 'flaky2');
    assert.ok(welcome.workbenchToken && welcome.forgeToken);
  } finally { await mock.close(); rmrf(ws); }
});
