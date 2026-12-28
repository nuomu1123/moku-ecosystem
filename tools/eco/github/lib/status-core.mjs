// 汇总 GitHub 侧状态：认证、仓库可达性、本地 main 与 GitHub main 的 ahead/behind、未同步提交。
import {
  CliError,
  currentBranch,
  getGhToken,
  gh,
  ghApiJson,
  git,
  gitText,
  gitTopLevel,
  parseGitHubSlug,
  porcelainStatus,
  redact,
  revParse,
} from './common.mjs'

function ghVersion() {
  const r = gh(['--version'], { allowFailure: true, timeoutMs: 15000 })
  return r.ok ? r.stdout.trim().split(/\r?\n/)[0] : null
}

function authInfo() {
  const info = {
    ghAvailable: false,
    version: null,
    authenticated: false,
    account: null,
    scopes: null,
    error: null,
  }
  info.version = ghVersion()
  info.ghAvailable = Boolean(info.version)
  if (!info.ghAvailable) {
    info.error = '未找到 gh CLI'
    return info
  }
  let token = null
  try {
    token = getGhToken()
  } catch (e) {
    info.error = e.message
    return info
  }
  info.authenticated = true
  const status = gh(['auth', 'status', '--hostname', 'github.com'], {
    allowFailure: true,
    timeoutMs: 15000,
    redactValues: [token],
  })
  const text = `${status.stdout}\n${status.stderr}`
  const scopes = text.match(/Token scopes:\s*(.+)/)
  if (scopes) info.scopes = scopes[1].replace(/'/g, '').trim()
  try {
    const user = ghApiJson('user', { allowFailure: true })
    if (user && user.login) info.account = user.login
  } catch {
    // 账号读取失败不影响 authenticated 结论；错误留给调用方从仓库 API 侧看到
  }
  if (!info.account) {
    try {
      const r = gh(['api', 'user', '--jq', '.login'], { allowFailure: true, timeoutMs: 20000, redactValues: [token] })
      if (r.ok && r.stdout.trim()) info.account = r.stdout.trim()
    } catch {
      // ignore
    }
  }
  return info
}

function repoInfo(repo) {
  const info = {
    slug: repo,
    reachable: false,
    url: null,
    visibility: null,
    isPrivate: null,
    defaultBranch: null,
    viewerPermission: null,
    error: null,
  }
  if (!repo) {
    info.error = 'origin 不是 github.com 地址，且未指定 --repo'
    return info
  }
  try {
    const data = ghApiJson(`repos/${repo}`, { timeoutMs: 30000 })
    info.reachable = true
    info.url = data.html_url || null
    info.visibility = data.visibility || (data.private ? 'private' : 'public')
    info.isPrivate = Boolean(data.private)
    info.defaultBranch = data.default_branch || null
    info.viewerPermission = (data.permissions && data.permissions.admin && 'ADMIN') || null
  } catch (e) {
    info.error = e.message
  }
  return info
}

function gitLsRemote(cwd, remote, ref) {
  let r = git(cwd, ['ls-remote', remote, ref], { allowFailure: true, timeoutMs: 30000 })
  if (!r.ok) {
    // GitHub 直连偶发重置：同一探测最多重试一次
    r = git(cwd, ['ls-remote', remote, ref], { allowFailure: true, timeoutMs: 30000 })
  }
  if (!r.ok) return { ok: false, sha: null, error: r.error || r.stderr.trim() || `exit ${r.status}` }
  const line = r.stdout.split(/\r?\n/).find((l) => l.trim())
  if (!line) return { ok: true, sha: null, error: null }
  return { ok: true, sha: line.split(/\s+/)[0], error: null }
}

export function collectStatus({ sourceDir, repoOverride = null, fetch = true } = {}) {
  const source = gitTopLevel(sourceDir)
  const branch = currentBranch(source)
  const localHead = revParse(source, 'HEAD')
  const remoteUrl = gitText(source, ['remote', 'get-url', 'origin'])
  const repo = repoOverride || parseGitHubSlug(remoteUrl)
  const dirtyLines = porcelainStatus(source)
  const worktreeClean = dirtyLines.length === 0
  const auth = authInfo()
  const info = repoInfo(repo)

  // git 传输层可达性（公开仓库无需令牌）
  let transport = { reachable: false, sha: null, error: null }
  if (remoteUrl) {
    const ls = gitLsRemote(source, 'origin', 'refs/heads/main')
    transport = { reachable: ls.ok, sha: ls.sha, error: ls.error }
  } else {
    transport.error = '没有名为 origin 的远端'
  }

  // 先 fetch（会更新 refs/remotes/origin/main；不碰工作树）
  let fetchAttempted = false
  let fetchOk = true
  let fetchError = null
  if (fetch) {
    fetchAttempted = true
    const fetchOnce = () =>
      git(source, ['fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main'], {
        allowFailure: true,
        timeoutMs: 60000,
      })
    let res = fetchOnce()
    if (!res.ok) res = fetchOnce() // 同一网络错误最多重试一次
    fetchOk = res.ok
    if (!res.ok) fetchError = res.error || res.stderr.trim() || `exit ${res.status}`
  }

  const originMain = revParse(source, 'origin/main')
  const remoteMainSha = transport.sha || originMain
  let ahead = null
  let behind = null
  let compareError = null
  if (originMain) {
    const cnt = git(source, ['rev-list', '--left-right', '--count', 'origin/main...HEAD'], { allowFailure: true })
    if (cnt.ok) {
      const parts = cnt.stdout.trim().split(/\s+/)
      behind = Number(parts[0] || 0)
      ahead = Number(parts[1] || 0)
    } else {
      compareError = cnt.stderr.trim() || '无法计算 ahead/behind（可能是无共同祖先）'
    }
  } else {
    compareError = fetchError || '本地没有 origin/main 引用'
  }
  const stale = Boolean(fetchAttempted && !fetchOk && originMain)
  const commits = []
  if (originMain) {
    const log = git(source, ['log', '--max-count=20', '--format=%h%x09%s', 'origin/main..HEAD'], {
      allowFailure: true,
    })
    if (log.ok) {
      for (const line of log.stdout.split(/\r?\n/)) {
        if (!line.trim()) continue
        const [sha, ...rest] = line.split('\t')
        commits.push({ sha, subject: rest.join('\t') })
      }
    }
  }
  const divergence = ahead !== null && behind !== null ? (ahead > 0 && behind > 0 ? 'diverged' : ahead > 0 ? 'ahead' : behind > 0 ? 'behind' : 'up-to-date') : 'unknown'
  const fastForwardPossible = Boolean(originMain && behind === 0 && fetchOk !== false && !(fetchAttempted && !fetchOk))
  const ok = Boolean(auth.authenticated && info.reachable && fetchOk && originMain && ahead !== null)
  const errors = []
  if (!auth.authenticated) errors.push(auth.error || 'GitHub 未认证')
  if (!info.reachable) errors.push(`公开仓 API 不可达：${info.error || repo || '未知'}`)
  if (fetchAttempted && !fetchOk) errors.push(`git fetch 失败：${redact(fetchError || '', [])}`)
  if (!originMain) errors.push(compareError || '找不到 origin/main')

  return {
    ok,
    source,
    branch,
    repo,
    remoteUrl,
    auth,
    repoInfo: info,
    transport,
    remoteMainSha,
    local: {
      mainSha: localHead,
      ahead,
      behind,
      unsynced: ahead,
      divergence,
      commits,
      dirty: !worktreeClean,
      worktreeClean,
      dirtyFiles: dirtyLines.slice(0, 20),
    },
    fetch: { attempted: fetchAttempted, ok: fetchOk, error: fetchError, stale },
    fastForwardPossible,
    errors,
  }
}
