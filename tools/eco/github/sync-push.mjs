#!/usr/bin/env node
// 把本地 ecosystem 仓库的 main 快进（fast-forward）推到 GitHub origin。
// 默认源：本脚本所在仓库；只从干净工作树执行；拒绝非快进；推送前做秘密/禁入路径扫描。

import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  CliError,
  UsageError,
  currentBranch,
  findRepoRootFromScript,
  getGhToken,
  git,
  gitAuthEnv,
  gitTopLevel,
  isGitHubUrl,
  isMain,
  parseCli,
  parseGitHubSlug,
  porcelainStatus,
  printJson,
  redact,
  revParse,
  run,
  writeErr,
  writeLine,
} from './lib/common.mjs'
import { scanRange } from './lib/secrets.mjs'
import { collectStatus } from './lib/status-core.mjs'
import { printHumanStatus } from './status.mjs'

const HELP = `墨库生态 · GitHub 快进同步（sync-push）

用法：
  node tools/eco/github/sync-push.mjs [选项]

选项：
  --source <dir>    本地 ecosystem 仓库目录（默认：本脚本所在仓库根，通常为 D:\\dsh-workspace\\ecosystem）
  --repo <owner/name>  覆盖从 origin 解析出的 GitHub 仓库名（默认从 origin URL 推导）
  --dry-run         只检查与扫描，不执行推送
  --run-verify      推送前额外运行一次 \`node tools/eco/bin/eco.mjs verify --ci\`
  --status          显示 GitHub 同步状态（等价于运行 status.mjs）
  --json            输出机器可读 JSON
  -h, --help        显示本帮助

策略（硬约束）：
  - 只从干净工作树、当前分支 main 执行；未提交/未跟踪文件会让同步失败
  - 先 git fetch origin，仅当 origin/main 是本地 HEAD 的祖先时才推送（纯快进）
  - 不支持 --force / -f / --force-with-lease；不绕过任何分支保护
  - 推送前扫描 origin/main..HEAD 的新增行与提交信息（内置规则 + 若存在则叠加
    tools/eco/src/verify/secrets.mjs 的 scanTextForSecrets），并拒绝禁入路径
    （warehouse/、workbench-data/、.moku/、疑似凭据文件）与 >1MiB 的变更文件
  - GitHub 令牌来自 \`gh auth token\`，仅通过子进程 env 注入 git，不落盘、不打印

退出码：
  0  已同步 / 已推送 / dry-run 可推送
  1  失败（工作树不干净、扫描未通过、认证/网络错误等）
  2  参数错误
  3  非快进（GitHub main 有本地没有的提交）——不会强推

示例：
  node tools/eco/github/sync-push.mjs --dry-run
  node tools/eco/github/sync-push.mjs --json
  node tools/eco/github/sync-push.mjs --status
`

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function shortSha(sha) {
  return sha ? String(sha).slice(0, 7) : '(无)'
}

async function loadEcoSecretScanner(repoRoot) {
  const modPath = path.join(repoRoot, 'tools', 'eco', 'src', 'verify', 'secrets.mjs')
  if (!existsSync(modPath)) return { fn: null, loaded: false, note: '未找到 eco verify 秘密扫描模块，使用内置扫描' }
  try {
    const mod = await import(pathToFileURL(modPath).href)
    if (typeof mod.scanTextForSecrets === 'function') {
      return { fn: mod.scanTextForSecrets, loaded: true, note: '已加载 tools/eco/src/verify/secrets.mjs#scanTextForSecrets' }
    }
    return { fn: null, loaded: false, note: 'eco 秘密扫描模块存在但未导出 scanTextForSecrets，使用内置扫描' }
  } catch (e) {
    return { fn: null, loaded: false, note: `加载 eco 秘密扫描模块失败，使用内置扫描：${e.message}` }
  }
}

function listCommits(cwd, base, head) {
  const r = git(cwd, ['log', '--max-count=20', '--format=%h%x09%s', `${base}..${head}`], { allowFailure: true })
  if (!r.ok) return []
  return r.stdout
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((l) => {
      const [sha, ...rest] = l.split('\t')
      return { sha, subject: rest.join('\t') }
    })
}

function failResult(result, message, exitCode = 1, code) {
  result.ok = false
  result.error = message
  result.exitCode = exitCode
  if (code) result.code = code
  throw new CliError(message, exitCode, { result, code })
}

async function main() {
  const argv = process.argv.slice(2)
  const wantJson = argv.includes('--json')
  const forced = argv.find((a) => a === '--force' || a === '-f' || a === '--force-with-lease' || a.startsWith('--force='))
  if (forced) {
    throw new UsageError(`sync-push 只做快进同步，不支持 ${forced}；若 GitHub main 领先，请先处理分叉再重试。`)
  }
  const { flags, options, positionals } = parseCli(argv, {
    flags: ['dry-run', 'json', 'status', 'help', 'run-verify'],
    options: ['source', 'repo'],
    aliases: { '-h': '--help' },
  })
  if (flags.help) {
    writeLine(HELP)
    return
  }
  if (positionals.length > 0) throw new UsageError(`多余的参数：${positionals.join(' ')}`)
  const defaultSource = findRepoRootFromScript(import.meta.url)
  const sourceArg = options.source ? path.resolve(options.source) : defaultSource

  if (flags.status) {
    const st = collectStatus({ sourceDir: sourceArg, repoOverride: options.repo || null, fetch: true })
    if (wantJson) printJson(st)
    else printHumanStatus(st)
    process.exitCode = st.ok ? 0 : 1
    return
  }

  const top = gitTopLevel(sourceArg)
  const result = {
    ok: true,
    dryRun: Boolean(flags['dry-run']),
    source: top,
    repo: null,
    remoteUrl: null,
    branch: null,
    localSha: null,
    remoteBefore: null,
    remoteAfter: null,
    ahead: 0,
    behind: 0,
    upToDate: false,
    fastForward: false,
    pushed: false,
    confirmed: false,
    commits: [],
    scan: null,
    verify: null,
    warnings: [],
  }

  const urlRes = git(top, ['remote', 'get-url', 'origin'], { allowFailure: true })
  if (!urlRes.ok) {
    failResult(result, `没有名为 origin 的远端：${top}`, 1, 'NO_ORIGIN')
  }
  result.remoteUrl = urlRes.stdout.trim()
  const repo = options.repo || parseGitHubSlug(result.remoteUrl)
  result.repo = repo
  const branch = currentBranch(top)
  result.branch = branch
  if (branch !== 'main') {
    failResult(result, `当前分支是 ${branch || '(detached)'}，sync-push 只推送 main 分支；请先切回 main。`, 1, 'NOT_MAIN')
  }
  const dirty = porcelainStatus(top)
  if (dirty.length > 0) {
    failResult(
      result,
      `工作树不干净，拒绝同步（请先提交或清理）：\n${dirty.slice(0, 10).map((l) => `  ${l}`).join('\n')}${dirty.length > 10 ? `\n  … 共 ${dirty.length} 项` : ''}`,
      1,
      'DIRTY_WORKTREE',
    )
  }
  const localHead = revParse(top, 'HEAD')
  result.localSha = localHead
  if (!localHead) failResult(result, '无法解析本地 HEAD。', 1, 'BAD_HEAD')

  const githubRemote = isGitHubUrl(result.remoteUrl)
  let ghToken = null
  let authEnv = {}
  if (githubRemote) {
    ghToken = getGhToken()
    authEnv = gitAuthEnv({ username: 'x-access-token', password: ghToken })
  } else {
    result.warnings.push('origin 不是 github.com 地址：按通用 git 远端处理（仅建议用于本地测试/镜像）。')
  }
  const secrets = ghToken ? [ghToken] : []
  const runOpts = (extra = {}) => ({ env: authEnv, redactValues: secrets, ...extra })

  // 1. fetch 远端 main（失败最多重试一次）
  let fetch = git(top, ['fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main'], runOpts({ allowFailure: true, timeoutMs: 60000 }))
  if (!fetch.ok) {
    sleepSync(600)
    fetch = git(top, ['fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main'], runOpts({ allowFailure: true, timeoutMs: 60000 }))
  }
  if (!fetch.ok) {
    failResult(result, `git fetch origin 失败：${redact(fetch.error || fetch.stderr.trim() || `exit ${fetch.status}`, secrets)}`, 1, 'FETCH_FAILED')
  }
  result.remoteBefore = revParse(top, 'origin/main')
  if (!result.remoteBefore) {
    failResult(result, '远端 origin 没有 main 分支（无法快进到不存在的远端 main）。', 3, 'NO_REMOTE_MAIN')
  }

  // 2. 判断是否快进
  const anc = git(top, ['merge-base', '--is-ancestor', 'origin/main', 'HEAD'], { allowFailure: true })
  const count = git(top, ['rev-list', '--left-right', '--count', 'origin/main...HEAD'], { allowFailure: true })
  let behind = null
  let ahead = null
  if (count.ok) {
    const [b, a] = count.stdout.trim().split(/\s+/).map(Number)
    behind = b
    ahead = a
  }
  result.ahead = ahead ?? 0
  result.behind = behind ?? 0
  if (anc.status !== 0) {
    const msg =
      `无法快进：GitHub main (${shortSha(result.remoteBefore)}) 包含本地 main 没有的提交` +
      `（ahead ${result.ahead} / behind ${result.behind}）。本工具不会 force。\n` +
      '请先由所有者把 GitHub 上的新提交合入/拉回本地 main（例如在本地评审后合并，或 `git pull --ff-only`），再重新运行同步。'
    result.fastForward = false
    failResult(result, msg, 3, 'NON_FAST_FORWARD')
  }
  result.fastForward = true
  result.commits = listCommits(top, 'origin/main', 'HEAD')
  if (result.ahead === 0) {
    result.upToDate = true
    result.remoteAfter = result.remoteBefore
    if (wantJson) printJson(result)
    else {
      writeLine(`✓ 已与 GitHub main 同步（${result.repo || result.remoteUrl} @ ${shortSha(localHead)}），无需推送。`)
    }
    return
  }

  // 3. 秘密/禁入扫描
  const ecoScanner = await loadEcoSecretScanner(top)
  if (ecoScanner.note) result.warnings.push(ecoScanner.note)
  const scan = scanRange(top, 'origin/main', 'HEAD', { extraScanText: ecoScanner.fn })
  result.scan = {
    scanners: ecoScanner.loaded ? ['builtin', 'eco'] : ['builtin'],
    changedFiles: scan.changedFiles,
    findings: scan.findings,
    forbidden: scan.forbidden,
    oversized: scan.oversized,
    warnings: scan.warnings,
  }
  result.warnings.push(...scan.warnings)
  if (scan.findings.length > 0 || scan.forbidden.length > 0 || scan.oversized.length > 0) {
    const lines = []
    for (const f of scan.findings) lines.push(`  - [${f.rule}] ${f.file}:${f.line}`)
    for (const f of scan.forbidden) lines.push(`  - [禁入路径] ${f.path}（${f.reason}）`)
    for (const f of scan.oversized) lines.push(`  - [超大文件] ${f.path}（${f.size} bytes > 1MiB）`)
    failResult(result, `推送前扫描未通过，已中止推送（不回显秘密原文）：\n${lines.join('\n')}`, 1, 'SCAN_FAILED')
  }

  // 4. 可选：完整 eco verify
  if (flags['run-verify']) {
    const bin = path.join(top, 'tools', 'eco', 'bin', 'eco.mjs')
    if (!existsSync(bin)) failResult(result, `未找到 eco CLI：${bin}`, 1, 'VERIFY_MISSING')
    const v = run(process.execPath, [bin, 'verify', '--ci'], {
      cwd: top,
      timeoutMs: 300000,
      allowFailure: true,
      redactValues: secrets,
    })
    result.verify = { ran: true, ok: v.ok, exitCode: v.status }
    if (!v.ok) {
      const tail = `${v.stdout}\n${v.stderr}`.trim().split(/\r?\n/).slice(-15).join('\n')
      failResult(result, `eco verify --ci 未通过，已中止推送：\n${tail}`, 1, 'VERIFY_FAILED')
    }
  }

  if (result.dryRun) {
    result.pushed = false
    if (wantJson) printJson(result)
    else {
      writeLine(`（dry-run）可快进推送 ${result.ahead} 个提交到 ${result.repo || result.remoteUrl} main：`)
      for (const c of result.commits) writeLine(`  - ${c.sha} ${c.subject}`)
      if (result.ahead > result.commits.length) writeLine(`  … 其余 ${result.ahead - result.commits.length} 个未列出`)
      writeLine(`✓ 扫描通过（${scan.changedFiles} 个变更文件；扫描器：${result.scan.scanners.join(' + ')}）；未执行推送。`)
      for (const w of result.warnings) writeLine(`  · ${w}`)
    }
    return
  }

  // 5. 推送（显式 refspec，无任何 force 参数）
  const pushOnce = () =>
    git(top, ['push', 'origin', 'refs/heads/main:refs/heads/main'], runOpts({ allowFailure: true, timeoutMs: 120000 }))
  let push = pushOnce()
  if (!push.ok) {
    const errText = `${push.stderr}\n${push.stdout}`
    if (/non-fast-forward|fetch first|rejected|failed to push some refs/i.test(errText)) {
      failResult(
        result,
        `推送被远端拒绝（可能是 fetch 之后远端 main 又有新提交，或分支保护限制）。未强推。\n${redact(push.stderr.trim(), secrets)}`,
        3,
        'PUSH_REJECTED',
      )
    }
    sleepSync(800)
    push = pushOnce() // 同一网络错误最多重试一次
  }
  if (!push.ok) {
    failResult(result, `git push 失败：${redact(push.error || push.stderr.trim() || `exit ${push.status}`, secrets)}`, 1, 'PUSH_FAILED')
  }
  result.pushed = true

  // 6. 推送后确认远端 main
  const refetch = git(top, ['fetch', 'origin', '+refs/heads/main:refs/remotes/origin/main'], runOpts({ allowFailure: true, timeoutMs: 60000 }))
  const remoteAfter = revParse(top, 'origin/main')
  result.remoteAfter = remoteAfter
  if (refetch.ok && remoteAfter === localHead) {
    result.confirmed = true
  } else {
    result.warnings.push('推送命令成功，但未能确认远端 main 指针（推送后重新 fetch 失败或指针不一致）。')
  }

  if (wantJson) printJson(result)
  else {
    writeLine(`✓ 已快进推送 ${result.ahead} 个提交：${shortSha(result.remoteBefore)} → ${shortSha(localHead)}`)
    writeLine(`  远端：${result.remoteUrl}${result.repo ? `（${result.repo}）` : ''}`)
    writeLine(`  扫描：通过（${scan.changedFiles} 个变更文件；扫描器：${result.scan.scanners.join(' + ')}）`)
    if (result.confirmed) writeLine('  确认：远端 main 已指向本地 HEAD。')
    for (const c of result.commits) writeLine(`  - ${c.sha} ${c.subject}`)
    for (const w of result.warnings) writeLine(`  · ${w}`)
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
        ...(err && err.extra && err.extra.code ? { code: err.extra.code } : {}),
      })
    } else {
      writeErr(`✗ ${err instanceof Error ? err.message : String(err)}`)
      if (err instanceof UsageError) writeErr('  使用 --help 查看本工具用法。')
    }
    process.exitCode = code
  }
}
