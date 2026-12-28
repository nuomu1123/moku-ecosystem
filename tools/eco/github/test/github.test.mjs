// 墨库生态 · GitHub 桥自测（零第三方依赖；只用 Node 内置 + 本地 git，不访问 GitHub/Forge）。
// 运行：node --test tools/eco/github/test/*.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

import {
  checkForbiddenPaths,
  isPlaceholder,
  parseAddedLines,
  scanRange,
  scanText,
} from '../lib/secrets.mjs'
import { gitAuthEnv, parseGitHubSlug } from '../lib/common.mjs'
import { makePrTitle, normalizePrMeta, parseForkOwner } from '../import-pr.mjs'
import { collectStatus } from '../lib/status-core.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SYNC_PUSH = path.resolve(__dirname, '..', 'sync-push.mjs')

// 用拼接避免测试文件自身包含可被秘密扫描命中的字面量
const FAKE_GH = ['gh', 'p_', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'].join('')
const FAKE_SK = ['sk', '-', 'proj-', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'].join('')
const FAKE_AWS = ['AKIA', '7Q2Z9X4L8M3N6P5R'].join('')
const FAKE_KEY_HEADER = ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join('')
const FAKE_PASSWORD = ["'", 'AbCdEfGh12345678', "'"].join('')

function git(cwd, args, opts = {}) {
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'moku-test',
    GIT_AUTHOR_EMAIL: 'test@moku.local',
    GIT_COMMITTER_NAME: 'moku-test',
    GIT_COMMITTER_EMAIL: 'test@moku.local',
    ...(opts.env || {}),
  }
  const r = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', env, windowsHide: true })
  if (r.status !== 0) {
    throw new Error(`git ${args.join(' ')} 失败（${r.status}）：${r.stderr}`)
  }
  return r.stdout.trim()
}

function initRepo(dir, bare = false) {
  mkdirSync(dir, { recursive: true })
  if (bare) {
    git(dir, ['init', '--bare', '--initial-branch=main', '.'])
  } else {
    git(dir, ['init', '--initial-branch=main', '.'])
  }
}

function writeAndCommit(dir, files, message = 'commit') {
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name)
    mkdirSync(path.dirname(full), { recursive: true })
    writeFileSync(full, content, 'utf8')
  }
  git(dir, ['add', '-A'])
  git(dir, ['commit', '-m', message])
  return git(dir, ['rev-parse', 'HEAD'])
}

function runSyncPush(args) {
  const r = spawnSync(process.execPath, [SYNC_PUSH, ...args], { encoding: 'utf8', windowsHide: true })
  let json = null
  try {
    json = JSON.parse(r.stdout)
  } catch {
    // 保留 null，测试失败时看 stderr/stdout
  }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json }
}

test('scanText：识别常见秘密且不回显原文；占位符豁免', () => {
  const text = [
    `token = ${FAKE_GH}`,
    `key: ${FAKE_SK}`,
    `aws ${FAKE_AWS}`,
    FAKE_KEY_HEADER,
    `password = ${FAKE_PASSWORD}`,
    'Authorization: Bearer $GITHUB_TOKEN',
    'token = "ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"',
    'api_key = "TODO"',
  ].join('\n')
  const findings = scanText(text, 'sample.txt')
  const rules = findings.map((f) => f.rule)
  assert.ok(rules.includes('github-token'))
  assert.ok(rules.includes('sk-token'))
  assert.ok(rules.includes('aws-access-key'))
  assert.ok(rules.includes('private-key'))
  assert.ok(rules.includes('password-assignment'))
  assert.equal(findings.length, 5)
  for (const f of findings) {
    assert.equal(f.file, 'sample.txt')
    assert.ok(!JSON.stringify(f).includes('AbCdEfGh'))
    assert.ok(!JSON.stringify(f).includes('7Q2Z9X4L'))
  }
  assert.ok(isPlaceholder('$GITHUB_TOKEN'))
  assert.ok(isPlaceholder('<token>'))
  assert.ok(isPlaceholder('TODO'))
  assert.ok(!isPlaceholder('AbCdEfGh12345678'))
})

test('checkForbiddenPaths：拒绝禁入路径与疑似凭据文件', () => {
  const bad = checkForbiddenPaths([
    'warehouse/items/MEM-1.md',
    '.moku/secrets/forge-tokens.json',
    'workbench-data/x.json',
    'docs/.env',
    'keys/server.pem',
    'id_rsa',
  ])
  assert.equal(bad.length, 6)
  assert.equal(checkForbiddenPaths(['docs/GITHUB.md', 'tools/eco/github/sync-push.mjs']).length, 0)
})

test('parseAddedLines：正确映射新增行的新文件行号', () => {
  const diff = [
    'diff --git a/a.txt b/a.txt',
    'index 1111111..2222222 100644',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1,2 +1,3 @@',
    ' line1',
    '+added2',
    ' line3',
    '@@ -10,1 +11,2 @@',
    '-old',
    '+added12',
    '+added13',
  ].join('\n')
  const added = parseAddedLines(diff)
  assert.deepEqual(added, [
    { file: 'a.txt', line: 2, content: 'added2' },
    { file: 'a.txt', line: 11, content: 'added12' },
    { file: 'a.txt', line: 12, content: 'added13' },
  ])
})

test('parseGitHubSlug / parseForkOwner / PR 元数据归一化', () => {
  assert.equal(parseGitHubSlug('https://github.com/nuomu1123/moku-ecosystem.git'), 'nuomu1123/moku-ecosystem')
  assert.equal(parseGitHubSlug('git@github.com:nuomu1123/moku-ecosystem.git'), 'nuomu1123/moku-ecosystem')
  assert.equal(parseGitHubSlug('http://127.0.0.1:3300/moku/ecosystem.git'), null)
  assert.equal(parseForkOwner(undefined), 'lead')
  assert.equal(parseForkOwner('agent=lead'), 'lead')
  assert.equal(parseForkOwner('agent=someone'), 'someone')
  assert.throws(() => parseForkOwner('bad=name'))
  const meta = normalizePrMeta(
    {
      number: 7,
      title: 'feat: something\nwith newline',
      body: 'hello',
      user: { login: 'alice' },
      html_url: 'https://github.com/o/r/pull/7',
      state: 'open',
      head: { ref: 'topic', sha: 'abc123', repo: { full_name: 'alice/r', fork: true } },
      base: { ref: 'main', repo: { full_name: 'o/r' } },
      mergeable: true,
      mergeable_state: 'clean',
    },
    7,
    'o/r',
  )
  assert.equal(meta.isFork, true)
  assert.equal(meta.author, 'alice')
  assert.equal(makePrTitle(meta), '[GitHub #7] feat: something with newline')
})

test('gitAuthEnv：令牌只进 env 的 base64 头，不以明文出现在 env 值或 argv', () => {
  const token = ['unit', '-', 'test-token-123456'].join('')
  const env = gitAuthEnv({ username: 'x-access-token', password: token })
  assert.equal(env.GIT_CONFIG_COUNT, '2')
  const values = Object.entries(env).filter(([k]) => k.startsWith('GIT_CONFIG_VALUE_'))
  assert.equal(values.length, 2)
  for (const [, v] of values) assert.ok(!v.includes(token))
  assert.ok(values.some(([, v]) => v.startsWith('Authorization: basic ')))
})

test('scanRange：识别新增秘密、提交信息秘密、禁入路径与超大文件', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'moku-scan-'))
  try {
    initRepo(tmp)
    const base = writeAndCommit(tmp, { 'README.md': 'base\n' }, 'base')
    writeAndCommit(
      tmp,
      {
        'docs/leak.md': `hello\n${FAKE_GH}\n`,
        'warehouse/x.md': 'should not be here\n',
        'big.txt': 'a'.repeat(1024 * 1024 + 1),
      },
      `add stuff ${FAKE_AWS}`,
    )
    const res = scanRange(tmp, base, 'HEAD')
    assert.ok(res.findings.some((f) => f.rule === 'github-token' && f.file === 'docs/leak.md' && f.line === 2))
    assert.ok(res.findings.some((f) => f.file.startsWith('<commit-message') && f.rule === 'aws-access-key'))
    assert.ok(res.forbidden.some((f) => f.path === 'warehouse/x.md'))
    assert.ok(res.oversized.some((f) => f.path === 'big.txt'))
    // 干净提交
    writeAndCommit(tmp, { 'docs/clean.md': 'nothing secret\n' }, 'clean')
    const res2 = scanRange(tmp, 'HEAD~1', 'HEAD')
    assert.equal(res2.findings.length, 0)
    assert.equal(res2.forbidden.length, 0)
    assert.equal(res2.oversized.length, 0)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('sync-push（本地裸远端）：快进推送、幂等、拒绝强推/dirty/秘密', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'moku-sync-'))
  try {
    const remote = path.join(tmp, 'remote.git')
    const work = path.join(tmp, 'work')
    const other = path.join(tmp, 'other')
    initRepo(remote, true)
    initRepo(work)
    const base = writeAndCommit(work, { 'README.md': 'base\n' }, 'base')
    git(work, ['remote', 'add', 'origin', remote])
    git(work, ['push', 'origin', 'main'])
    assert.equal(git(remote, ['rev-parse', 'refs/heads/main']), base)

    // 无改动 → upToDate
    let up = runSyncPush(['--source', work, '--dry-run', '--json'])
    assert.equal(up.status, 0, up.stderr)
    assert.equal(up.json.ok, true)
    assert.equal(up.json.upToDate, true)

    // 新提交 → dry-run 不推送；真实推送后远端前进
    const c1 = writeAndCommit(work, { 'docs/a.md': 'hello\n' }, 'docs: a')
    const dry = runSyncPush(['--source', work, '--dry-run', '--json'])
    assert.equal(dry.status, 0, dry.stderr)
    assert.equal(dry.json.pushed, false)
    assert.equal(dry.json.ahead, 1)
    assert.equal(git(remote, ['rev-parse', 'refs/heads/main']), base)

    const push = runSyncPush(['--source', work, '--json'])
    assert.equal(push.status, 0, push.stderr)
    assert.equal(push.json.pushed, true)
    assert.equal(push.json.confirmed, true)
    assert.equal(git(remote, ['rev-parse', 'refs/heads/main']), c1)

    // dirty 工作树 → 拒绝
    writeFileSync(path.join(work, 'untracked.txt'), 'x', 'utf8')
    const dirty = runSyncPush(['--source', work, '--dry-run', '--json'])
    assert.equal(dirty.status, 1)
    assert.equal(dirty.json.ok, false)
    assert.equal(dirty.json.code, 'DIRTY_WORKTREE')
    rmSync(path.join(work, 'untracked.txt'))

    // 远端领先（分叉）→ 非快进，退出码 3，不强推
    initRepo(other)
    git(other, ['fetch', remote, 'main'])
    git(other, ['checkout', '-b', 'main', 'FETCH_HEAD'])
    const remoteAhead = writeAndCommit(other, { 'docs/remote.md': 'remote\n' }, 'remote: ahead')
    git(other, ['push', remote, 'main'])
    writeAndCommit(work, { 'docs/local.md': 'local\n' }, 'local: diverge')
    const localDiverged = git(work, ['rev-parse', 'HEAD'])
    const nonFf = runSyncPush(['--source', work, '--json'])
    assert.equal(nonFf.status, 3)
    assert.equal(nonFf.json.code, 'NON_FAST_FORWARD')
    assert.equal(git(remote, ['rev-parse', 'refs/heads/main']), remoteAhead)
    assert.equal(git(work, ['rev-parse', 'HEAD']), localDiverged)

    // --force 被明确拒绝
    const force = runSyncPush(['--source', work, '--force'])
    assert.equal(force.status, 2)
    assert.match(force.stderr, /不支持 --force/)

    // 含秘密的提交被拦截
    const fresh = path.join(tmp, 'fresh')
    initRepo(fresh)
    git(fresh, ['remote', 'add', 'origin', remote])
    git(fresh, ['fetch', 'origin', 'main'])
    git(fresh, ['checkout', '-B', 'main', 'origin/main'])
    writeAndCommit(fresh, { 'docs/bad.md': `${FAKE_GH}\n` }, 'bad')
    const before = git(remote, ['rev-parse', 'refs/heads/main'])
    const blocked = runSyncPush(['--source', fresh, '--json'])
    assert.equal(blocked.status, 1)
    assert.equal(blocked.json.code, 'SCAN_FAILED')
    assert.equal(git(remote, ['rev-parse', 'refs/heads/main']), before)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('collectStatus（本地远端）：在无 GitHub 的环境也能算出 ahead/behind', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'moku-status-'))
  try {
    const remote = path.join(tmp, 'remote.git')
    const work = path.join(tmp, 'work')
    initRepo(remote, true)
    initRepo(work)
    writeAndCommit(work, { 'README.md': 'base\n' }, 'base')
    git(work, ['remote', 'add', 'origin', remote])
    git(work, ['push', 'origin', 'main'])
    writeAndCommit(work, { 'a.md': 'a\n' }, 'ahead 1')
    writeAndCommit(work, { 'b.md': 'b\n' }, 'ahead 2')
    const st = collectStatus({ sourceDir: work, fetch: true })
    assert.equal(st.local.ahead, 2)
    assert.equal(st.local.behind, 0)
    assert.equal(st.local.unsynced, 2)
    assert.equal(st.fastForwardPossible, true)
    assert.equal(st.branch, 'main')
    assert.equal(st.local.worktreeClean, true)
    assert.equal(st.local.divergence, 'ahead')
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
