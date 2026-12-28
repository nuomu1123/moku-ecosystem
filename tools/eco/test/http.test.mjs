import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestJson, ApiError } from '../src/http.mjs';
import { ForgeClient } from '../src/forge.mjs';
import { startMock, makeTempDir, rmrf } from './helpers.mjs';
import { loadConfig } from '../src/config.mjs';

test('HTTP 重试：GET 遇 5xx 自动重试 1 次即成功；连续 5xx 只重试 1 次后报错', async () => {
  let calls = 0;
  const mock = await startMock(async () => {
    calls += 1;
    if (calls === 1) return { status: 500, body: { message: 'transient NtCreateDirectoryObject' } };
    return { status: 200, body: { ok: true } };
  });
  try {
    let r = await requestJson(`${mock.url}/x`, { retries: 1, retryDelayMs: 5 });
    assert.deepEqual(r, { ok: true });
    assert.equal(calls, 2);

    let calls2 = 0;
    const mock2 = await startMock(async () => {
      calls2 += 1;
      return { status: 502, body: { message: 'still failing' } };
    });
    try {
      await assert.rejects(
        () => requestJson(`${mock2.url}/y`, { retries: 1, retryDelayMs: 5 }),
        (e) => e instanceof ApiError && e.status === 502,
      );
      assert.equal(calls2, 2, '最多重试 1 次（共 2 次请求）');
    } finally { await mock2.close(); }
  } finally { await mock.close(); }
});

test('Forge 重试策略：只有 GET/PUT 与 fork/merge POST 重试；创建用户/开 PR 不重试', async () => {
  const hits = [];
  const mock = await startMock(async (req) => {
    hits.push(`${req.method} ${req.path}`);
    if (req.path.includes('/forks') || req.path.endsWith('/merge')) {
      return hits.filter((h) => h === `${req.method} ${req.path}`).length === 1
        ? { status: 500, body: { message: 'transient' } }
        : { status: req.path.includes('/forks') ? 202 : 200, body: { ok: true } };
    }
    if (req.path === '/api/v1/admin/users' || req.path.endsWith('/pulls') || req.path.endsWith('/reviews')) {
      return { status: 500, body: { message: 'boom' } };
    }
    return { status: 500, body: { message: 'get fail once?' } };
  });
  const ws = makeTempDir('eco-http-');
  try {
    const cfg = loadConfig({ env: { ...process.env, ECO_WORKSPACE: ws, ECO_MOKU_DIR: `${ws}/.moku`, ECO_FORGE_URL: mock.url } });
    const forge = new ForgeClient(cfg);
    const auth = { kind: 'bearer', token: 'placeholder-token' };
    // fork POST：500 → 重试 1 次成功（202）
    const fork = await forge.forkRepo('moku', 'ecosystem', auth);
    assert.equal(fork.ok, true);
    assert.equal(hits.filter((h) => h === 'POST /api/v1/repos/moku/ecosystem/forks').length, 2);
    // merge POST：500 → 重试 1 次成功
    const merged = await forge.mergePull('moku', 'ecosystem', 1, auth, { Do: 'merge', headCommitId: 'abc' });
    assert.equal(merged.ok, true);
    assert.equal(hits.filter((h) => h === 'POST /api/v1/repos/moku/ecosystem/pulls/1/merge').length, 2);
    // admin 创建用户：非幂等，不重试
    await assert.rejects(() => forge.adminCreateUser(auth, { username: 'x', email: 'x@x', password: 'p' }), (e) => e.status === 500);
    assert.equal(hits.filter((h) => h === 'POST /api/v1/admin/users').length, 1);
    // 开 PR：非幂等，不重试（异常消息中不出现 token）
    const token = ['super', 'secret', 'token', 'value', '123456'].join('-');
    await assert.rejects(() => forge.createPull('moku', 'ecosystem', { kind: 'bearer', token }, { head: 'a:b', base: 'main', title: 't', body: 'b' }),
      (e) => e.status === 500 && !String(e.message).includes(token));
    assert.equal(hits.filter((h) => h === 'POST /api/v1/repos/moku/ecosystem/pulls').length, 1);
  } finally { await mock.close(); rmrf(ws); }
});
