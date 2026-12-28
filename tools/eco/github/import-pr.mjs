#!/usr/bin/env node
// 把 GitHub 上的外部 PR 导入本地 Forge 走评审：取元数据/diff → fetch PR head（失败回退 patch）
// → 推到 fork 分支 upstream/pr-<n> → 在 moku/ecosystem 开/复用本地 PR。绝不自动合并。

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  CliError,
  DEFAULT_REPO,
  UsageError,
  findRepoRootFromScript,
  getForgeToken,
  getGhToken,
  gh,
  ghApiJson,
  git,
  gitAuthEnv,
  isMain,
  loadForgeSettings,
  parseCli,
  printJson,
  redact,
  resolveWorkspaceRoot,
  revParse,
  writeErr,
  writeLine,
} from './lib/common.mjs'

const HELP = `墨库生态 · 导入 GitHub 外部 PR 到本地 Forge（import-pr）

用法：
  node tools/eco/github/import-pr.mjs <githubPrNumber> [选项]

选项：
  --fork <agent|agent=lead>  目标本地账号（默认 lead，其 fork 为 <agent>/ecosystem）
  --dry-run                  只读取 GitHub PR 元数据/Forge 可读状态并输出计划；不克隆、不 fetch、不建 fork、不推送、不开 PR
  --method <auto|fetch|patch>  auto（默认）= 优先 fetch GitHub refs/pull/<n>/head，失败回退 patch
  --repo <owner/name>        GitHub 仓库（默认 nuomu1123/moku-ecosystem）
  --workspace <dir>          工作区根（默认：从本仓库向上查找含 .moku 的目录）
  --forge-url <url>          覆盖 FORGE.json 的 Forge URL
  --org <org>                覆盖 Forge 组织（默认 moku）
  --repo-name <name>         覆盖 Forge 仓库名（默认 ecosystem）
  --json                     输出机器可读 JSON
  -h, --help                 显示本帮助

流程（非 dry-run）：
  1. gh api 取 PR 元数据（作者、标题、head repo/branch、base、是否来自 fork、mergeable）
  2. 若 GitHub 报告冲突（mergeable=false / dirty）→ 直接失败并给手动步骤，不导入
  3. 在本地工作克隆 .moku/work/<agent>/ecosystem（不存在则用 lead PAT 从 Forge 克隆）取数
  4. fetch https://github.com/<repo>.git refs/pull/<n>/head:refs/heads/upstream/pr-<n>
     （失败且 method=auto 时回退 gh pr diff + 临时 index apply，不改工作树）
  5. 不存在则创建 fork <agent>/ecosystem（POST /api/v1/repos/<org>/<repo>/forks）
  6. 分支推到 fork（--force-with-lease，仅针对导入分支 upstream/pr-<n>）
  7. 在 <org>/<repo> 开本地 PR（标题前缀 [GitHub #<n>]，正文含来源链接、原作者、原始描述、导入说明）；
     若已有同 head 的 open PR 则复用
  8. 绝不自动合并；令牌只从 gh auth token / Forge 令牌文件/环境变量读取，不落盘、不打印

退出码：
  0  导入成功（或 dry-run 成功；重复导入时复用已有 PR）
  1  一般失败（参数正确但环境/网络/Forge 不满足等）
  2  参数错误
  3  GitHub PR 冲突、无法 fetch/应用补丁（会列出原因与手动步骤）

示例：
  node tools/eco/github/import-pr.mjs 12 --dry-run
  node tools/eco/github/import-pr.mjs 12 --fork agent=lead
  node tools/eco/github/import-pr.mjs 12 --json
`

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export function parseForkOwner(raw) {
  if (!raw) return 'lead'
  let value = String(raw).trim()
  const eq = value.indexOf('=')
  if (eq >= 0) {
    const key = value.slice(0, eq).trim()
    value = value.slice(eq + 1).trim()
    if (!['agent', 'fork', 'owner'].includes(key)) {
      throw new UsageError(`--fork 只支持 <agent>、agent=<agent> 或 owner=<agent> 形式，收到：${raw}`)
    }
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,38}$/.test(value)) {
    throw new UsageError(`--fork 指定的账号名不合法：${value}`)
  }
  return value
}

export function normalizePrMeta(d, n, repo) {
  const headRepo = (d.head && d.head.repo && d.head.repo.full_name) || null
  const baseRepo = (d.base && d.base.repo && d.base.repo.full_name) || repo
  const isFork = Boolean(headRepo ? headRepo.toLowerCase() !== baseRepo.toLowerCase() : true) ||
    Boolean(d.head && d.head.repo && d.head.repo.fork)
  return {
    number: d.number ?? n,
    title: d.title || `PR #${n}`,
    body: d.body || '',
    author: (d.user && d.user.login) || 'unknown',
    url: d.html_url || `https://github.com/${repo}/pull/${n}`,
    state: d.state || 'unknown',
    draft: Boolean(d.draft),
    headRepo,
    headRef: (d.head && d.head.ref) || null,
    headSha: (d.head && d.head.sha) || null,
    headLabel: (d.head && d.head.label) || null,
    baseRepo,
    baseRef: (d.base && d.base.ref) || 'main',
    isFork,
    mergeable: d.mergeable === undefined ? null : d.mergeable,
    mergeableState: d.mergeable_state || 'unknown',
    mergeCommitSha: d.merge_commit_sha || null,
    changedFiles: d.changed_files ?? null,
    additions: d.additions ?? null,
    deletions: d.deletions ?? null,
    createdAt: d.created_at || null,
    updatedAt: d.updated_at || null,
  }
}

function fetchPrMeta(repo, n, secrets) {
  let data = ghApiJson(`repos/${repo}/pulls/${n}`, { timeoutMs: 30000, secrets })
  if (!data || typeof data !== 'object' || !data.number) {
    throw new CliError(`无法读取 GitHub PR #${n} 的元数据（${repo}）`)
  }
  if (data.mergeable === null || data.mergeable === undefined || data.mergeable_state === 'unknown') {
    sleepSync(1500)
    const retry = ghApiJson(`repos/${repo}/pulls/${n}`, { timeoutMs: 30000, secrets })
    if (retry && typeof retry === 'object' && retry.number) data = retry
  }
  return normalizePrMeta(data, n, repo)
}

async function forgeApi(settings, token, method, apiPath, body) {
  const base = settings.url.replace(/\/+$/, '')
  const url = `${base}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`
  const headers = { Accept: 'application/json', Authorization: `token ${token}` }
  let payload
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  let res = null
  const attempts = method === 'GET' ? 2 : 1
  for (let i = 0; i < attempts; i++) {
    try {
      res = await fetch(url, { method, headers, body: payload, signal: AbortSignal.timeout(20000) })
      if (method === 'GET' && res.status >= 500 && i + 1 < attempts) {
        // 本地 Forge 偶发 5xx：幂等 GET 最多重试一次
        await new Promise((resolve) => setTimeout(resolve, 300))
        continue
      }
      break
    } catch (e) {
      if (i + 1 < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 300))
        continue
      }
      const cause = (e && e.cause && (e.cause.code || e.cause.message)) || e.message
      throw new CliError(
        `无法连接本地 Forge（${base}）：${cause}\n` +
          '请确认 forge 队友的 Gitea 已启动、FORGE.json 的 url 正确（或 --forge-url 覆盖）。',
      )
    }
  }
  const text = await res.text()
  let data = null
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = null
    }
  }
  return { ok: res.ok, status: res.status, data, text: redact(text, [token]) }
}

function assertForge(res, what, allowStatus = []) {
  if (res.ok || allowStatus.includes(res.status)) return res
  const detail = res.data && res.data.message ? res.data.message : String(res.text || '').slice(0, 300)
  throw new CliError(`Forge API ${what} 返回 HTTP ${res.status}：${detail}`)
}

async function ensureFork(settings, token, owner) {
  const repoPath = `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(settings.repoName)}`
  let r = await forgeApi(settings, token, 'GET', repoPath)
  let created = false
  if (r.status === 404) {
    const create = await forgeApi(
      settings,
      token,
      'POST',
      `/api/v1/repos/${encodeURIComponent(settings.org)}/${encodeURIComponent(settings.repoName)}/forks`,
      {},
    )
    assertForge(create, '创建 fork', [202])
    created = true
    for (let i = 0; i < 20; i++) {
      sleepSync(500)
      r = await forgeApi(settings, token, 'GET', repoPath)
      if (r.ok) break
      if (r.status !== 404) assertForge(r, `读取 fork ${owner}/${settings.repoName}`)
    }
  } else {
    assertForge(r, `读取 fork ${owner}/${settings.repoName}`)
  }
  if (!r.ok || !r.data) {
    throw new CliError(`Forge 中不存在 fork ${owner}/${settings.repoName}，且创建后未就绪。`)
  }
  return {
    owner,
    name: settings.repoName,
    fullName: r.data.full_name || `${owner}/${settings.repoName}`,
    cloneUrl: `${settings.url}/${owner}/${settings.repoName}.git`,
    htmlUrl: r.data.html_url || `${settings.url}/${owner}/${settings.repoName}`,
    created,
  }
}

function ensureWorkClone({ workspace, owner, settings, token }) {
  const dir = path.join(workspace, '.moku', 'work', owner, settings.repoName)
  if (existsSync(dir)) {
    if (!existsSync(path.join(dir, '.git'))) {
      throw new CliError(`工作克隆目录已存在但不是 git 仓库：${dir}\n请先移走该目录后重试。`)
    }
    return { dir, cloned: false }
  }
  mkdirSync(path.dirname(dir), { recursive: true })
  const cloneUrl = `${settings.url}/${settings.org}/${settings.repoName}.git`
  const env = gitAuthEnv({ username: owner, password: token })
  const r = git(null, ['clone', '--origin', 'origin', cloneUrl, dir], {
    env,
    allowFailure: true,
    timeoutMs: 180000,
    redactValues: [token],
  })
  if (!r.ok) {
    const detail = r.error || redact(r.stderr.trim(), [token]) || `exit ${r.status}`
    throw new CliError(`克隆本地 Forge 仓库失败（${cloneUrl}）：${detail}\n请确认 Forge 已就绪且账号 "${owner}" 的 PAT 有效。`)
  }
  return { dir, cloned: true }
}

function manualSteps({ repo, n, workspace, owner, branch, reason }) {
  return [
    `手动步骤（${reason}）：`,
    `  1. 查看 PR：gh pr view ${n} --repo ${repo} --web`,
    `  2. 拉取 PR head：git fetch https://github.com/${repo}.git refs/pull/${n}/head:refs/heads/${branch}`,
    `  3. 或取补丁：gh pr diff ${n} --repo ${repo} > pr-${n}.patch`,
    `  4. 在 ${path.join(workspace, '.moku', 'work', owner, 'ecosystem')} 中基于 origin/main 手动建分支，`,
    `     git apply --3way pr-${n}.patch（或 cherry-pick 第 2 步的分支），解决冲突后推到 ${owner}/ecosystem 的 ${branch}`,
    `  5. 在本地 Forge 手动开 PR（head: ${owner}:${branch} → base: main），等待非作者评审、由所有者合并。`,
  ].join('\n')
}

export function makePrTitle(meta) {
  const clean = String(meta.title || `PR #${meta.number}`).replace(/[\r\n]+/g, ' ').trim()
  const full = `[GitHub #${meta.number}] ${clean}`
  return full.length > 250 ? `${full.slice(0, 247)}...` : full
}

function makePrBody({ meta, repoSlug, owner, branch, fork, importInfo }) {
  const bodyText = String(meta.body || '').trim()
  const original = bodyText ? (bodyText.length > 20000 ? `${bodyText.slice(0, 20000)}\n\n…（原始描述过长，已截断）` : bodyText) : '（原作者未填写描述）'
  return [
    '> 由 `tools/eco/github/import-pr.mjs` 从 GitHub 外部 PR 自动导入；**不会自动合并**。',
    '> 请按本地流程：本地 `eco verify` → 非作者评审 approve → 所有者合并 → 快进同步回 GitHub。',
    '',
    '## 来源',
    `- GitHub PR：[${repoSlug}#${meta.number}](${meta.url})`,
    `- 原作者：@${meta.author}`,
    `- 原始标题：${meta.title}`,
    `- 原始状态：${meta.state}${meta.draft ? '（draft）' : ''}`,
    `- head：\`${meta.headRepo || '(未知)'}:${meta.headRef || '(未知)'}\` @ \`${meta.headSha || '(未知)'}\``,
    `- base：\`${meta.baseRepo}:${meta.baseRef}\``,
    `- 来自 fork：${meta.isFork ? '是' : '否'}`,
    `- GitHub mergeable：${String(meta.mergeable)} / ${meta.mergeableState}`,
    `- 变更规模：${meta.changedFiles ?? '?'} 个文件，+${meta.additions ?? '?'} / -${meta.deletions ?? '?'}`,
    `- 导入方式：${importInfo.method === 'fetch' ? `git fetch refs/pull/${meta.number}/head` : 'gh pr diff + git apply（临时 index）'}`,
    `- 导入分支：\`${owner}:${branch}\` @ \`${importInfo.localSha}\``,
    `- 导入到 fork：${fork.fullName}（${fork.created ? '本次新建' : '已存在'}）`,
    '',
    '## 导入说明',
    '- 本 PR 仅把外部贡献带入本地评审流，不代表已通过门禁或已获批准。',
    '- 合并前必须重新运行本地 `eco verify`；触及受保护路径时需所有者逐条确认。',
    '- 原作者 GitHub 账号不是本地评审者；合并不在作者权限内，且不得自批自并。',
    '- 若原 PR 后续有新提交，可重新运行导入命令（会更新 fork 分支并复用本 PR）。',
    '',
    '## 原始描述',
    original,
    '',
  ].join('\n')
}

async function ensureLocalPr({ settings, token, owner, branch, meta, repoSlug, fork, importInfo }) {
  const openPath = `/api/v1/repos/${encodeURIComponent(settings.org)}/${encodeURIComponent(settings.repoName)}/pulls?state=open&limit=50&page=1`
  const listOpen = async () => {
    const r = await forgeApi(settings, token, 'GET', openPath)
    assertForge(r, '列出 open PR')
    return Array.isArray(r.data) ? r.data : []
  }
  const matches = (p) => {
    const head = p && p.head ? p.head : {}
    const headRef = head.ref || ''
    if (headRef !== branch) return false
    const headOwner = (head.repo && head.repo.owner && head.repo.owner.login) || ''
    if (headOwner && headOwner.toLowerCase() === owner.toLowerCase()) return true
    const headRepoFull = (head.repo && head.repo.full_name) || ''
    if (headRepoFull.toLowerCase() === `${owner}/${settings.repoName}`.toLowerCase()) return true
    const label = head.label || ''
    return label.toLowerCase() === `${owner}:${branch}`.toLowerCase()
  }
  const open = await listOpen()
  const existing = open.find(matches)
  if (existing) {
    return {
      action: 'reused',
      number: existing.number,
      url: existing.html_url || `${settings.url}/${settings.org}/${settings.repoName}/pulls/${existing.number}`,
      title: existing.title,
      state: existing.state || 'open',
    }
  }
  const title = makePrTitle(meta)
  const body = makePrBody({ meta, repoSlug, owner, branch, fork, importInfo })
  const create = await forgeApi(
    settings,
    token,
    'POST',
    `/api/v1/repos/${encodeURIComponent(settings.org)}/${encodeURIComponent(settings.repoName)}/pulls`,
    { title, body, head: `${owner}:${branch}`, base: meta.baseRef },
  )
  if (!create.ok) {
    if (create.status === 409 || create.status === 422) {
      const again = await listOpen()
      const found = again.find(matches)
      if (found) {
        return {
          action: 'reused',
          number: found.number,
          url: found.html_url || `${settings.url}/${settings.org}/${settings.repoName}/pulls/${found.number}`,
          title: found.title,
          state: found.state || 'open',
        }
      }
    }
    assertForge(create, '创建本地 PR')
  }
  const d = create.data || {}
  return {
    action: 'created',
    number: d.number,
    url: d.html_url || `${settings.url}/${settings.org}/${settings.repoName}/pulls/${d.number}`,
    title: d.title || title,
    state: d.state || 'open',
  }
}

function savePatch(workspace, n, diffText) {
  const dir = path.join(workspace, '.moku', 'tmp')
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, `github-pr-${n}.patch`)
  writeFileSync(file, diffText, 'utf8')
  return file
}

function applyPatchWithoutWorktree({ workDir, workspace, baseRef, giteaUrl, giteaAuthEnv, diffText, prNumber, title, branch, token }) {
  const patchPath = savePatch(workspace, prNumber, diffText)
  const fetchBase = git(workDir, ['fetch', giteaUrl, `+refs/heads/${baseRef}:refs/remotes/origin/${baseRef}`], {
    env: giteaAuthEnv,
    allowFailure: true,
    timeoutMs: 60000,
    redactValues: [token],
  })
  if (!fetchBase.ok) {
    throw new CliError(
      `补丁回退失败：无法从 Forge 获取基准分支 ${baseRef}：${redact(fetchBase.error || fetchBase.stderr.trim(), [token])}\n补丁已保存：${patchPath}`,
      3,
    )
  }
  const baseSha = revParse(workDir, `refs/remotes/origin/${baseRef}`)
  if (!baseSha) throw new CliError(`补丁回退失败：解析不到基准分支 ${baseRef}。（补丁：${patchPath}）`, 3)
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'moku-pr-index-'))
  const idxEnv = {
    GIT_INDEX_FILE: path.join(tmpDir, 'index'),
    GIT_AUTHOR_NAME: 'moku-github-import',
    GIT_AUTHOR_EMAIL: 'github-import@moku.local',
    GIT_COMMITTER_NAME: 'moku-github-import',
    GIT_COMMITTER_EMAIL: 'github-import@moku.local',
  }
  try {
    const readTree = git(workDir, ['read-tree', baseSha], { env: idxEnv, allowFailure: true, redactValues: [token] })
    if (!readTree.ok) throw new CliError(`补丁回退失败：git read-tree 失败：${redact(readTree.stderr.trim(), [token])}`, 3)
    const apply = git(workDir, ['apply', '--cached', '--whitespace=nowarn', '-'], {
      env: idxEnv,
      input: diffText,
      allowFailure: true,
      timeoutMs: 120000,
      redactValues: [token],
    })
    if (!apply.ok) {
      throw new CliError(
        `补丁无法干净地应用到本地 ${baseRef}（${redact(apply.stderr.trim(), [token])}）\n补丁已保存：${patchPath}`,
        3,
      )
    }
    const tree = git(workDir, ['write-tree'], { env: idxEnv, allowFailure: true, redactValues: [token] })
    if (!tree.ok) throw new CliError(`补丁回退失败：git write-tree 失败：${redact(tree.stderr.trim(), [token])}`, 3)
    const treeSha = tree.stdout.trim()
    const commit = git(
      workDir,
      ['commit-tree', treeSha, '-p', baseSha, '-m', `Import GitHub PR #${prNumber}: ${String(title || '').replace(/[\r\n]+/g, ' ')}`],
      { env: idxEnv, allowFailure: true, redactValues: [token] },
    )
    if (!commit.ok) throw new CliError(`补丁回退失败：git commit-tree 失败：${redact(commit.stderr.trim(), [token])}`, 3)
    const commitSha = commit.stdout.trim()
    const upd = git(workDir, ['update-ref', `refs/heads/${branch}`, commitSha], { allowFailure: true, redactValues: [token] })
    if (!upd.ok) throw new CliError(`补丁回退失败：更新本地分支失败：${redact(upd.stderr.trim(), [token])}`, 3)
    return { method: 'patch', localSha: commitSha, baseSha, patchPath }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
}

function fetchGithubPrHead({ workDir, repoSlug, prNumber, branch, ghToken, method }) {
  const ghUrl = `https://github.com/${repoSlug}.git`
  let patchPreface = '按 --method patch 使用 gh pr diff + 临时 index 应用补丁。'
  if (method !== 'patch') {
    const authEnv = gitAuthEnv({ username: 'x-access-token', password: ghToken })
    let r = git(workDir, ['fetch', ghUrl, `+refs/pull/${prNumber}/head:refs/heads/${branch}`], {
      env: authEnv,
      allowFailure: true,
      timeoutMs: 120000,
      redactValues: [ghToken],
    })
    if (!r.ok) {
      // GitHub 直连偶发 Connection was reset：同一 fetch 最多重试一次
      sleepSync(600)
      r = git(workDir, ['fetch', ghUrl, `+refs/pull/${prNumber}/head:refs/heads/${branch}`], {
        env: authEnv,
        allowFailure: true,
        timeoutMs: 120000,
        redactValues: [ghToken],
      })
    }
    if (r.ok) {
      const localSha = revParse(workDir, `refs/heads/${branch}`)
      return { method: 'fetch', localSha, warnings: [] }
    }
    if (method === 'fetch') {
      throw new CliError(
        `git fetch GitHub PR head 失败：${redact(r.error || r.stderr.trim(), [ghToken])}\n` +
          `可改用 --method patch 重试（gh pr diff + 临时 index apply，可能需要解决冲突）。`,
        3,
      )
    }
    patchPreface = `git fetch PR head 失败（${redact(r.error || (r.stderr.trim().split(/\r?\n/)[0] || `exit ${r.status}`), [ghToken])}），已回退 gh pr diff + 临时 index 应用补丁。`
  }
  const diff = gh(['pr', 'diff', String(prNumber), '--repo', repoSlug], {
    allowFailure: true,
    timeoutMs: 60000,
    maxBuffer: 64 * 1024 * 1024,
    redactValues: [ghToken],
  })
  if (!diff.ok || !diff.stdout.trim()) {
    throw new CliError(
      `无法获取 GitHub PR #${prNumber} 的 diff：${redact(diff.error || diff.stderr.trim() || 'diff 为空', [ghToken])}`,
      3,
    )
  }
  return { method: 'patch-deferred', diffText: diff.stdout, patchPreface }
}

async function pushBranchToFork({ workDir, fork, branch, owner, token, localSha }) {
  const authEnv = gitAuthEnv({ username: owner, password: token })
  let ls = git(workDir, ['ls-remote', fork.cloneUrl, `refs/heads/${branch}`], {
    env: authEnv,
    allowFailure: true,
    timeoutMs: 60000,
    redactValues: [token],
  })
  if (!ls.ok) {
    sleepSync(500)
    ls = git(workDir, ['ls-remote', fork.cloneUrl, `refs/heads/${branch}`], {
      env: authEnv,
      allowFailure: true,
      timeoutMs: 60000,
      redactValues: [token],
    })
  }
  if (!ls.ok) {
    throw new CliError(`无法访问 fork ${fork.fullName}：${redact(ls.error || ls.stderr.trim(), [token])}`)
  }
  const line = ls.stdout.split(/\r?\n/).find((l) => l.trim())
  const remoteSha = line ? line.split(/\s+/)[0] : ''
  if (remoteSha === localSha) return { remoteBeforeSha: remoteSha || null, pushed: false }
  const r = git(
    workDir,
    [
      'push',
      `--force-with-lease=refs/heads/${branch}:${remoteSha}`,
      fork.cloneUrl,
      `refs/heads/${branch}:refs/heads/${branch}`,
    ],
    { env: authEnv, allowFailure: true, timeoutMs: 120000, redactValues: [token] },
  )
  if (!r.ok) {
    throw new CliError(
      `推送分支到 fork ${fork.fullName} 失败：${redact(r.error || r.stderr.trim(), [token])}\n` +
        `若 fork 分支 ${branch} 有他人同时写入，请人工确认后重试。`,
    )
  }
  return { remoteBeforeSha: remoteSha || null, pushed: true }
}

async function forgeReadiness(settings, token) {
  try {
    const res = await fetch(`${settings.url.replace(/\/+$/, '')}/api/v1/version`, {
      headers: { Accept: 'application/json', ...(token ? { Authorization: `token ${token}` } : {}) },
      signal: AbortSignal.timeout(3000),
    })
    return { ready: res.ok, status: res.status, error: res.ok ? null : `HTTP ${res.status}` }
  } catch (e) {
    const cause = (e && e.cause && (e.cause.code || e.cause.message)) || e.message
    return { ready: false, status: null, error: cause }
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const wantJson = argv.includes('--json')
  const { flags, options, positionals } = parseCli(argv, {
    flags: ['dry-run', 'json', 'help'],
    options: ['fork', 'workspace', 'repo', 'method', 'forge-url', 'org', 'repo-name'],
    aliases: { '-h': '--help' },
  })
  if (flags.help) {
    writeLine(HELP)
    return
  }
  if (positionals.length !== 1 || !/^\d+$/.test(positionals[0]) || Number(positionals[0]) <= 0) {
    throw new UsageError('需要一个正整数 GitHub PR 编号，例如：node tools/eco/github/import-pr.mjs 12')
  }
  const prNumber = Number(positionals[0])
  const owner = parseForkOwner(options.fork)
  const repoSlug = options.repo || DEFAULT_REPO
  const method = options.method || 'auto'
  if (!['auto', 'fetch', 'patch'].includes(method)) throw new UsageError('--method 只能是 auto、fetch 或 patch')
  const dryRun = Boolean(flags['dry-run'])
  const repoRoot = findRepoRootFromScript(import.meta.url)
  const workspace = options.workspace ? path.resolve(options.workspace) : resolveWorkspaceRoot(repoRoot)
  const branch = `upstream/pr-${prNumber}`
  const warnings = []
  const result = { ok: true, dryRun, github: null, local: null, fork: null, pr: null, plan: null, warnings }

  const fail = (message, exitCode = 1, extra = {}) => {
    result.ok = false
    result.error = message
    result.exitCode = exitCode
    Object.assign(result, extra)
    throw new CliError(message, exitCode, { result })
  }

  // 1. GitHub 令牌与 PR 元数据
  const ghToken = getGhToken()
  const secrets = [ghToken]
  let meta
  try {
    meta = fetchPrMeta(repoSlug, prNumber, secrets)
  } catch (e) {
    fail(e.message, e.exitCode || 1)
  }
  result.github = meta
  if (meta.state !== 'open') {
    fail(`GitHub PR #${prNumber} 状态为 ${meta.state}，只导入 open 状态的 PR（未做任何本地修改）。`, 1)
  }
  if (meta.mergeable === false || meta.mergeableState === 'dirty') {
    fail(
      `GitHub PR #${prNumber} 报告冲突（mergeable=${meta.mergeable} / state=${meta.mergeableState}），未导入。\n` +
        manualSteps({ repo: repoSlug, n: prNumber, workspace, owner, branch, reason: 'PR 与 base 冲突' }),
      3,
    )
  }
  if (!meta.headSha) fail(`GitHub PR #${prNumber} 的 head SHA 缺失，无法可靠导入。`, 3)
  if (meta.mergeableState === 'unknown' || meta.mergeable === null) {
    warnings.push('GitHub 尚未给出确定的 mergeable 状态（unknown），继续尝试导入。')
  }

  // 2. Forge 设置
  const settings = loadForgeSettings({
    workspace,
    overrides: { url: options['forge-url'], org: options.org, repoName: options['repo-name'] },
  })

  // 3. dry-run：仅只读探测，不做任何写操作
  if (dryRun) {
    let token = null
    let forgeTokenError = null
    try {
      token = getForgeToken(settings, owner)
    } catch (e) {
      forgeTokenError = e.message
    }
    const ready = await forgeReadiness(settings, token)
    let existingOpenPr = null
    let forkExists = null
    if (ready.ready && token) {
      const open = await forgeApi(
        settings,
        token,
        'GET',
        `/api/v1/repos/${encodeURIComponent(settings.org)}/${encodeURIComponent(settings.repoName)}/pulls?state=open&limit=50&page=1`,
      )
      if (open.ok && Array.isArray(open.data)) {
        const found = open.data.find((p) => {
          const h = p.head || {}
          return h.ref === branch && ((h.label || '').toLowerCase() === `${owner}:${branch}`.toLowerCase())
        })
        if (found) existingOpenPr = { number: found.number, url: found.html_url || null, title: found.title || null }
      }
      const forkRes = await forgeApi(settings, token, 'GET', `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(settings.repoName)}`)
      forkExists = forkRes.ok
    }
    result.plan = {
      githubPr: meta.number,
      githubUrl: meta.url,
      repo: repoSlug,
      branch,
      workClone: path.join(workspace, '.moku', 'work', owner, settings.repoName),
      fork: `${owner}/${settings.repoName}`,
      forkExists,
      existingOpenPr,
      forge: { url: settings.url, org: settings.org, repoName: settings.repoName, ...ready, tokenAvailable: Boolean(token), tokenError: forgeTokenError },
      steps: [
        `检查工作克隆 ${path.join(workspace, '.moku', 'work', owner, settings.repoName)}（不存在则从 ${settings.url}/${settings.org}/${settings.repoName}.git 克隆）`,
        `fetch https://github.com/${repoSlug}.git refs/pull/${prNumber}/head:refs/heads/${branch}（失败回退 patch）`,
        `确保 fork ${owner}/${settings.repoName} 存在`,
        `推送 ${branch} 到 fork（--force-with-lease）`,
        existingOpenPr ? `复用已有 open PR #${existingOpenPr.number}` : `开本地 PR：[GitHub #${prNumber}] ${meta.title}（head ${owner}:${branch} → base ${meta.baseRef}）`,
      ],
      note: 'dry-run 未修改本地仓库、Forge fork 或 PR；去掉 --dry-run 才会执行上述写操作。',
    }
    if (wantJson) printJson(result)
    else {
      writeLine(`（dry-run）GitHub PR #${meta.number}：${meta.title}`)
      writeLine(`  作者 @${meta.author} · ${meta.url}`)
      writeLine(`  head ${meta.headRepo || '(未知)'}:${meta.headRef || '(未知)'} @ ${String(meta.headSha).slice(0, 7)} → base ${meta.baseRepo}:${meta.baseRef}`)
      writeLine(`  来自 fork：${meta.isFork ? '是' : '否'} · mergeable=${meta.mergeable}/${meta.mergeableState} · 变更 ${meta.changedFiles ?? '?'} 文件`)
      writeLine(`  Forge：${result.plan.forge.ready ? '✓ 可达' : `✗ 不可达（${result.plan.forge.error || '未就绪'}）`}（${settings.url}）`)
      writeLine(`  计划：克隆/复用 ${result.plan.workClone} → 分支 ${branch} → fork ${owner}/${settings.repoName}${forkExists === null ? '' : forkExists ? '（已存在）' : '（将创建）'} → ${existingOpenPr ? `复用 PR #${existingOpenPr.number}` : '开本地 PR'}`)
      writeLine(`  未执行任何写操作。`)
      for (const w of warnings) writeLine(`  · ${w}`)
    }
    return
  }

  // 4. 非 dry-run：先确认 Forge 就绪（失败尽早报错）
  let forgeToken
  try {
    forgeToken = getForgeToken(settings, owner)
  } catch (e) {
    fail(`${e.message}\n若 Forge 尚未就绪，可先用 --dry-run 查看导入计划。`, 1)
  }
  const readiness = await forgeReadiness(settings, forgeToken)
  if (!readiness.ready) {
    fail(
      `本地 Forge 未就绪：${settings.url}（${readiness.error || '不可达'}）。\n` +
        '请等待 forge 队友完成部署，或先用 --dry-run 查看计划；就绪后重试同一命令即可。',
      1,
    )
  }

  // 5. 工作克隆 + 取 PR head
  let cloneInfo
  try {
    cloneInfo = ensureWorkClone({ workspace, owner, settings, token: forgeToken })
  } catch (e) {
    fail(e.message, e.exitCode || 1)
  }
  const workDir = cloneInfo.dir
  let headInfo
  try {
    headInfo = fetchGithubPrHead({ workDir, repoSlug, prNumber, branch, ghToken, method })
    if (headInfo.method === 'patch-deferred') {
      const giteaUrl = `${settings.url}/${settings.org}/${settings.repoName}.git`
      const giteaAuthEnv = gitAuthEnv({ username: owner, password: forgeToken })
      const patchPreface = headInfo.patchPreface || '按 --method patch 使用 gh pr diff + 临时 index 应用补丁。'
      headInfo = applyPatchWithoutWorktree({
        workDir,
        workspace,
        baseRef: meta.baseRef,
        giteaUrl,
        giteaAuthEnv,
        diffText: headInfo.diffText,
        prNumber,
        title: meta.title,
        branch,
        token: forgeToken,
      })
      headInfo.warnings = [patchPreface]
    }
  } catch (e) {
    const extra = e.exitCode === 3
      ? manualSteps({ repo: repoSlug, n: prNumber, workspace, owner, branch, reason: '无法取得/应用 PR 内容' })
      : ''
    fail(`${e.message}${extra ? `\n${extra}` : ''}`, e.exitCode || 3)
  }
  warnings.push(...(headInfo.warnings || []))
  if (meta.headSha && headInfo.localSha !== meta.headSha) {
    warnings.push(`本地导入分支 ${String(headInfo.localSha).slice(0, 7)} 与 GitHub PR head ${String(meta.headSha).slice(0, 7)} 不同（patch 方式会生成新提交；PR 可能在读取后更新）。`)
  }
  if (headInfo.patchPath) warnings.push(`补丁已保存：${headInfo.patchPath}`)

  // 6. fork + 推分支
  let fork
  let pushInfo
  try {
    fork = await ensureFork(settings, forgeToken, owner)
    pushInfo = await pushBranchToFork({ workDir, fork, branch, owner, token: forgeToken, localSha: headInfo.localSha })
  } catch (e) {
    fail(e.message, e.exitCode || 1)
  }

  // 7. 本地 PR（开或复用）
  let pr
  try {
    pr = await ensureLocalPr({
      settings,
      token: forgeToken,
      owner,
      branch,
      meta,
      repoSlug,
      fork,
      importInfo: headInfo,
    })
  } catch (e) {
    fail(`${e.message}\n分支已推到 ${fork.fullName}:${branch}（@ ${String(headInfo.localSha).slice(0, 7)}），可手动在 Forge 开 PR。`, e.exitCode || 1)
  }

  result.local = {
    workClone: workDir,
    cloned: cloneInfo.cloned,
    branch,
    localSha: headInfo.localSha,
    method: headInfo.method,
    patchPath: headInfo.patchPath || null,
    baseSha: headInfo.baseSha || null,
  }
  result.fork = { owner, fullName: fork.fullName, url: fork.htmlUrl, created: fork.created, branchPushed: pushInfo.pushed }
  result.pr = { ...pr, base: meta.baseRef, head: `${owner}:${branch}`, autoMerged: false }

  if (wantJson) printJson(result)
  else {
    writeLine(`✓ 已导入 GitHub PR #${meta.number} 到本地 Forge`)
    writeLine(`  GitHub：${meta.url} · 原作者 @${meta.author}`)
    writeLine(`  本地分支：${branch} @ ${String(headInfo.localSha).slice(0, 7)}（方式：${headInfo.method}；工作克隆：${workDir}${cloneInfo.cloned ? '，本次新建' : ''}）`)
    writeLine(`  fork：${fork.fullName}（${fork.created ? '本次创建' : '已存在'}）· 分支${pushInfo.pushed ? '已推送' : '已是最新'}`)
    writeLine(`  本地 PR：${pr.action === 'created' ? '新建' : '复用已有'} #${pr.number} ${pr.url}`)
    writeLine('  ⚠ 未自动合并：等待非作者评审 approve → 所有者合并 → 快进同步回 GitHub。')
    for (const w of warnings) writeLine(`  · ${w}`)
  }
}

if (isMain(import.meta.url)) {
  const wantJson = process.argv.slice(2).includes('--json')
  try {
    await main()
  } catch (err) {
    const code = err instanceof CliError ? err.exitCode : 1
    if (wantJson) {
      const base = err && err.extra && err.extra.result ? err.extra.result : {}
      printJson({
        ...base,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        exitCode: code,
      })
    } else {
      writeErr(`✗ ${err instanceof Error ? err.message : String(err)}`)
      if (err instanceof UsageError) writeErr('  使用 --help 查看本工具用法。')
    }
    process.exitCode = code
  }
}
