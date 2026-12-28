import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkBannedPath, isProtectedPath, findProtectedPaths } from '../src/verify/policy.mjs';
import { evaluateGhPolicy, tokenizeGhArgs, isProtectedGhRepo } from '../src/gh.mjs';
import { evaluateMerge } from '../src/commands/merge.mjs';
import { evaluateWarehouseHealth } from '../src/commands/status.mjs';

test('禁止入库路径：正反例', () => {
  for (const p of [
    'warehouse/items/MEM-1.md', 'a/workbench-data/x.json', '.moku/secrets/a.json', 'backup/a.zip',
    'backups/a.zip', '.dsh/session.json', 'node_modules/pkg/index.js', 'certs/server.pem',
    'id_rsa', 'id_rsa.pub', 'private.key', 'session.v4.jsonl.zst', 'sessions/abc.json',
  ]) {
    assert.ok(checkBannedPath(p), `应命中禁入路径：${p}`);
  }
  for (const p of ['README.md', 'docs/architecture.md', 'tools/eco/src/cli.mjs', 'registry/modules/x.json', 'warehouse-notes.md', 'keymap.md']) {
    assert.equal(checkBannedPath(p), null, `不应命中禁入路径：${p}`);
  }
});

test('受保护路径：前缀匹配与精确匹配', () => {
  for (const p of ['CONSTITUTION.md', 'GOVERNANCE/OWNERS.md', 'LICENSE', 'tools/eco/forge/x.mjs',
    'tools/eco/src/verify/index.mjs', 'tools/eco/src/verify.mjs', 'tools/eco/src/verify-tools/a.mjs',
    'registry/schema.json', '.github/workflows/ci.yml']) {
    assert.ok(isProtectedPath(p), `应命中受保护路径：${p}`);
  }
  for (const p of ['tools/eco/src/cli.mjs', 'docs/CONSTITUTION.md', 'registry/modules/x.json', 'LICENSE.md']) {
    assert.equal(isProtectedPath(p), null, `不应命中受保护路径：${p}`);
  }
  const hits = findProtectedPaths(['README.md', 'LICENSE', '.github/workflows/eco.yml']);
  assert.equal(hits.length, 2);
});

test('gh 策略：默认只读放行', () => {
  for (const args of [
    ['pr', 'list'], ['pr', 'view', '12'], ['pr', 'diff', '12'], ['pr', 'checks', '12'],
    ['repo', 'view', 'nuomu1123/moku-ecosystem'], ['repo', 'list'], ['issue', 'list'],
    ['auth', 'status'], ['api', 'repos/nuomu1123/moku-ecosystem/pulls'],
    ['api', '-X', 'GET', 'user'], ['search', 'repos', 'eco'], ['--version'], ['pr', 'list', '--help'],
  ]) {
    const d = evaluateGhPolicy(args, { identity: 'chat-dev', login: 'nuomu1123' });
    assert.equal(d.allowed, true, `只读命令应允许：${args.join(' ')} -> ${d.reason}`);
    assert.equal(d.mutation, false);
  }
});

test('gh 策略：受保护仓库写入一律拒绝并给出生态流程提示', () => {
  const ctx = { identity: 'chat-dev', login: 'nuomu1123' };
  const cases = [
    ['pr', 'merge', '5', '--repo', 'nuomu1123/moku-ecosystem'],
    ['pr', 'create', '--repo', 'nuomu1123/moku-ecosystem', '--title', 'x'],
    ['pr', 'create', '--repo', 'moku/ecosystem', '--title', 'x'],
    ['issue', 'create', '--repo', 'nuomu1123/moku-ecosystem', '--title', 'x'],
    ['api', '-X', 'POST', 'repos/nuomu1123/moku-ecosystem/issues', '-f', 'title=x'],
    ['api', '--method=PATCH', 'repos/moku/ecosystem'],
    ['api', '-f', 'title=x', 'repos/nuomu1123/moku-ecosystem/issues'],
  ];
  for (const args of cases) {
    const d = evaluateGhPolicy(args, ctx);
    assert.equal(d.allowed, false, `应拒绝：${args.join(' ')}`);
    assert.match(d.reason, /eco (submit|review|merge)|所有者合并|受保护/, `提示应指向生态流程：${d.reason}`);
  }
  assert.equal(evaluateGhPolicy(['repo', 'delete', 'nuomu1123/moku-ecosystem'], ctx).allowed, false);
  assert.equal(evaluateGhPolicy(['repo', 'delete', 'nuomu1123/my-repo'], ctx).allowed, false);
  assert.equal(evaluateGhPolicy(['auth', 'login'], ctx).allowed, false);
  assert.equal(evaluateGhPolicy(['repo', 'fork', 'moku/ecosystem'], ctx).allowed, false);
});

test('gh 策略：只能写自己登录账号名下的非受保护仓库', () => {
  const ctx = { identity: 'chat-dev', login: 'nuomu1123' };
  const own = evaluateGhPolicy(['issue', 'create', '--repo', 'nuomu1123/sandbox', '--title', 'hi'], ctx);
  assert.equal(own.allowed, true);
  assert.equal(own.mutation, true);
  const ownApi = evaluateGhPolicy(['api', '-X', 'POST', 'repos/nuomu1123/sandbox/issues', '-f', 'title=hi'], ctx);
  assert.equal(ownApi.allowed, true);
  const foreign = evaluateGhPolicy(['issue', 'create', '--repo', 'someone/other', '--title', 'hi'], ctx);
  assert.equal(foreign.allowed, false);
  const noIdentity = evaluateGhPolicy(['issue', 'create', '--repo', 'nuomu1123/sandbox'], { login: 'nuomu1123' });
  assert.equal(noIdentity.allowed, false);
  const noLogin = evaluateGhPolicy(['issue', 'create', '--repo', 'nuomu1123/sandbox'], { identity: 'chat-dev' });
  assert.equal(noLogin.allowed, false);
  assert.equal(noLogin.code, 'login_unknown');
  const noRepo = evaluateGhPolicy(['issue', 'create', '--title', 'x'], ctx);
  assert.equal(noRepo.allowed, false);
  // 当前目录解析出的仓库只能用于 pr 命令
  const cwdOwnPr = evaluateGhPolicy(['pr', 'create', '--title', 'x'], { ...ctx, cwdRepo: 'nuomu1123/sandbox' });
  assert.equal(cwdOwnPr.allowed, true);
  const cwdOwnIssue = evaluateGhPolicy(['issue', 'create', '--title', 'x'], { ...ctx, cwdRepo: 'nuomu1123/sandbox' });
  assert.equal(cwdOwnIssue.allowed, false);
  assert.equal(isProtectedGhRepo('moku/anything'), true);
  assert.equal(isProtectedGhRepo('nuomu1123/moku-ecosystem'), true);
  assert.equal(isProtectedGhRepo('nuomu1123/sandbox'), false);
});

test('gh 参数解析：提取 api 方法与仓库', () => {
  const t1 = tokenizeGhArgs(['api', '-X', 'POST', 'repos/nuomu1123/x/issues', '-f', 'title=hi']);
  assert.equal(t1.opts.X, 'POST');
  assert.equal(t1.opts.f, 'title=hi');
  assert.deepEqual(t1.pos, ['api', 'repos/nuomu1123/x/issues']);
  const t2 = tokenizeGhArgs(['--repo', 'nuomu1123/x', 'pr', 'list']);
  assert.equal(t2.opts.repo, 'nuomu1123/x');
  assert.deepEqual(t2.pos, ['pr', 'list']);
});

function mkPr(over = {}) {
  return {
    number: 7, title: 'feat', state: 'open', merged: false, mergeable: true, author: 'chat-dev',
    head: { ref: 'feat/x', sha: 'sha-head-1' }, base: { ref: 'main' },
    ...over,
  };
}
const rev = (login, state, commit_id, over = {}) => ({ id: over.id || 1, user: { login }, state, commit_id, submitted_at: over.at || '2026-12-29T00:00:00Z', ...over });

test('merge 预检：非作者批准 + 最新提交 + 无请求修改 → 通过', () => {
  const v = evaluateMerge({
    pr: mkPr(), reviews: [rev('backend-scout', 'APPROVED', 'sha-head-1')], commits: [{ sha: 'sha-head-1' }], identity: 'lead',
  });
  assert.equal(v.ok, true, v.reasons.join('; '));
  assert.deepEqual(v.approvals, ['backend-scout']);
});

test('merge 预检：所有者可在非作者批准后合并自己的 PR；非所有者、无评审、旧提交批准、REQUEST_CHANGES、mergeable 不明确都拒绝', () => {
  const reviewsOk = [rev('backend-scout', 'APPROVED', 'sha-head-1')];
  // 作者=lead：只要已有非作者批准，所有者可合并（自批仍不算数）
  let v = evaluateMerge({ pr: mkPr({ author: 'lead' }), reviews: [rev('backend-scout', 'APPROVED', 'sha-head-1')], identity: 'lead' });
  assert.equal(v.ok, true, v.reasons.join('; '));
  // 作者=lead 但只有自己的批准 → 拒绝
  v = evaluateMerge({ pr: mkPr({ author: 'lead' }), reviews: [rev('lead', 'APPROVED', 'sha-head-1')], identity: 'lead' });
  assert.equal(v.ok, false);
  assert.ok(v.reasons.some((r) => r.includes('APPROVED')));
  // 非所有者
  v = evaluateMerge({ pr: mkPr(), reviews: reviewsOk, identity: 'backend-scout' });
  assert.equal(v.ok, false);
  assert.ok(v.reasons.some((r) => r.includes('只有所有者')));
  // 作者给自己批准不算
  v = evaluateMerge({ pr: mkPr(), reviews: [rev('chat-dev', 'APPROVED', 'sha-head-1')], identity: 'lead' });
  assert.equal(v.ok, false);
  assert.ok(v.reasons.some((r) => r.includes('APPROVED')));
  // 旧提交上的批准
  v = evaluateMerge({ pr: mkPr({ head: { ref: 'feat/x', sha: 'sha-head-2' } }), reviews: [rev('backend-scout', 'APPROVED', 'sha-head-1')], identity: 'lead' });
  assert.equal(v.ok, false);
  assert.ok(v.reasons.some((r) => r.includes('最新提交')));
  // 评审缺 commit_id
  v = evaluateMerge({ pr: mkPr(), reviews: [rev('backend-scout', 'APPROVED', '')], identity: 'lead' });
  assert.equal(v.ok, false);
  assert.ok(v.reasons.some((r) => r.includes('commit_id')));
  // 有未解决的 REQUEST_CHANGES
  v = evaluateMerge({ pr: mkPr(), reviews: [...reviewsOk, rev('ui-scout', 'REQUEST_CHANGES', 'sha-head-1', { id: 2 })], identity: 'lead' });
  assert.equal(v.ok, false);
  assert.ok(v.reasons.some((r) => r.includes('REQUEST_CHANGES')));
  // mergeable 不明确
  v = evaluateMerge({ pr: mkPr({ mergeable: undefined }), reviews: reviewsOk, identity: 'lead' });
  assert.equal(v.ok, false);
  v = evaluateMerge({ pr: mkPr({ mergeable: false }), reviews: reviewsOk, identity: 'lead' });
  assert.equal(v.ok, false);
  // 已合并
  v = evaluateMerge({ pr: mkPr({ merged: true, state: 'closed' }), reviews: reviewsOk, identity: 'lead' });
  assert.equal(v.ok, false);
});

test('merge 预检：按评审者最新状态判断（后来的批准可覆盖请求修改；COMMENT 不改变状态）', () => {
  const reviews = [
    rev('ui-scout', 'REQUEST_CHANGES', 'sha-head-1', { id: 1, submitted_at: '2026-12-29T01:00:00Z' }),
    rev('ui-scout', 'APPROVED', 'sha-head-1', { id: 2, submitted_at: '2026-12-29T02:00:00Z' }),
    rev('backend-scout', 'APPROVED', 'sha-head-1', { id: 3, submitted_at: '2026-12-29T03:00:00Z' }),
    rev('backend-scout', 'COMMENT', 'sha-head-1', { id: 4, submitted_at: '2026-12-29T04:00:00Z' }),
  ];
  const v = evaluateMerge({ pr: mkPr(), reviews, identity: 'lead' });
  assert.equal(v.ok, true, v.reasons.join('; '));
  // 反之：先批准又请求修改 → 阻塞
  const reviews2 = [
    rev('ui-scout', 'APPROVED', 'sha-head-1', { id: 1, submitted_at: '2026-12-29T01:00:00Z' }),
    rev('ui-scout', 'REQUEST_CHANGES', 'sha-head-1', { id: 2, submitted_at: '2026-12-29T02:00:00Z' }),
    rev('backend-scout', 'APPROVED', 'sha-head-1', { id: 3, submitted_at: '2026-12-29T03:00:00Z' }),
  ];
  const v2 = evaluateMerge({ pr: mkPr(), reviews: reviews2, identity: 'lead' });
  assert.equal(v2.ok, false);
  assert.ok(v2.reasons.some((r) => r.includes('REQUEST_CHANGES')));
});

test('status：墨库审计失败（audit.ok=false）必须判为不健康，不能假绿灯', () => {
  const bad = evaluateWarehouseHealth({ ok: true, count: 2782, audit: { ok: false } }, { total: 2782, byStatus: { active: 600 } }, { url: 'http://127.0.0.1:8720' });
  assert.equal(bad.ok, false);
  assert.equal(bad.audit, false);
  assert.match(bad.error, /审计未通过/);
  assert.equal(bad.count, 2782);
  // 服务本身 ok=false
  const down = evaluateWarehouseHealth({ ok: false }, null, {});
  assert.equal(down.ok, false);
  assert.match(down.error, /健康检查返回 ok=false/);
  // 审计通过（或接口没有返回 audit 字段）且服务 ok → 正常
  const good = evaluateWarehouseHealth({ ok: true, count: 10, audit: { ok: true } }, null, {});
  assert.equal(good.ok, true);
  assert.equal(good.audit, true);
  assert.equal('error' in good, false);
  const noAudit = evaluateWarehouseHealth({ ok: true, count: 3 }, null, {});
  assert.equal(noAudit.ok, true);
  assert.equal(noAudit.audit, null);
});
