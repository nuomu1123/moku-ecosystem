#!/usr/bin/env node
// 显示 GitHub 认证、公开仓可达性、本地 main 与 GitHub main 的 ahead/behind、未同步提交数。

import path from 'node:path'
import {
  cliErrorExit,
  findRepoRootFromScript,
  isMain,
  parseCli,
  printJson,
  UsageError,
  writeLine,
} from './lib/common.mjs'
import { collectStatus } from './lib/status-core.mjs'

const HELP = `墨库生态 · GitHub 同步状态

用法：
  node tools/eco/github/status.mjs [选项]

选项：
  --source <dir>        本地 ecosystem 仓库目录（默认：本脚本所在仓库根）
  --repo <owner/name>   覆盖从 origin 解析出的 GitHub 仓库名
  --no-fetch            不执行 git fetch，仅用上次的 origin/main 比较（可能过期）
  --json                输出机器可读 JSON
  -h, --help            显示本帮助

检查内容：
  1. gh CLI 是否可用、账号是否已登录（不输出令牌）
  2. GitHub 公开仓库是否可达（gh API + git ls-remote）
  3. 本地 main 与 GitHub main 的 ahead / behind 与未同步提交列表
  4. 工作树是否干净、是否具备快进同步条件

退出码：
  0  认证、仓库 API、fetch 与比较全部成功
  1  任一项不可用（仍尽可能输出其余状态）
  2  参数错误

示例：
  node tools/eco/github/status.mjs
  node tools/eco/github/status.mjs --json
  node tools/eco/github/status.mjs --source D:\\dsh-workspace\\ecosystem --no-fetch
`

function fmtBool(v) {
  return v ? '✓' : '✗'
}

export function printHumanStatus(st) {
  writeLine('墨库生态 · GitHub 同步状态')
  writeLine(`  仓库：${st.repo || '(未知)'}${st.repoInfo.url ? `  ${st.repoInfo.url}` : ''}`)
  writeLine(`  本地：${st.source} · 分支 ${st.branch || '(detached)'} @ ${st.local.mainSha || '(无)'}`)
  const a = st.auth
  if (a.authenticated) {
    writeLine(`  GitHub 认证：✓ ${a.version} · 已登录 ${a.account || '(账号未知)'}${a.scopes ? ` · scopes: ${a.scopes}` : ''}`)
  } else {
    writeLine(`  GitHub 认证：✗ ${a.error || '未登录'}`)
  }
  const r = st.repoInfo
  writeLine(
    `  公开仓可达性：${fmtBool(r.reachable)} gh API${r.reachable ? `（${r.visibility}${r.defaultBranch ? `，默认分支 ${r.defaultBranch}` : ''}）` : `（${r.error || '不可达'}）`}；` +
      `${fmtBool(st.transport.reachable)} git ls-remote${st.transport.reachable ? '' : `（${st.transport.error || '不可达'}）`}`,
  )
  if (st.local.ahead === null) {
    writeLine(`  本地 main vs GitHub main：未知（${st.errors[0] || '比较失败'}）`)
  } else {
    const staleNote = st.fetch.stale ? '（⚠ fetch 失败，使用上次已知的 origin/main）' : ''
    writeLine(
      `  本地 main vs GitHub main：ahead ${st.local.ahead} / behind ${st.local.behind}${staleNote}；未同步提交 ${st.local.unsynced} 个`,
    )
    if (st.local.divergence === 'diverged') {
      writeLine('  ⚠ 本地与 GitHub 已分叉：不能快进同步，需所有者先处理（本工具不会 force）。')
    } else if (st.local.behind > 0) {
      writeLine('  ⚠ 本地落后于 GitHub：先快进拉取本地 main，再同步。')
    } else if (st.local.ahead === 0) {
      writeLine('  已与 GitHub main 同步。')
    } else {
      writeLine('  可快进推送本地提交到 GitHub。')
    }
  }
  writeLine(`  工作树：${st.local.worktreeClean ? '干净' : `不干净（${st.local.dirtyFiles.length} 项未提交/未跟踪）`}`)
  if (st.local.commits.length > 0) {
    writeLine('  待同步提交：')
    for (const c of st.local.commits) writeLine(`    - ${c.sha} ${c.subject}`)
    if (st.local.unsynced > st.local.commits.length) {
      writeLine(`    … 其余 ${st.local.unsynced - st.local.commits.length} 个未列出`)
    }
  }
  for (const e of st.errors) writeLine(`  ✗ ${e}`)
}

async function main() {
  const argv = process.argv.slice(2)
  const wantJson = argv.includes('--json')
  const { flags, options, positionals } = parseCli(argv, {
    flags: ['json', 'no-fetch', 'help'],
    options: ['source', 'repo'],
    aliases: { '-h': '--help' },
  })
  if (flags.help) {
    writeLine(HELP)
    return
  }
  if (positionals.length > 0) throw new UsageError(`多余的参数：${positionals.join(' ')}`)
  const defaultSource = findRepoRootFromScript(import.meta.url)
  const source = options.source ? path.resolve(options.source) : defaultSource
  const st = collectStatus({
    sourceDir: source,
    repoOverride: options.repo || null,
    fetch: !flags['no-fetch'],
  })
  if (wantJson) printJson(st)
  else printHumanStatus(st)
  process.exitCode = st.ok ? 0 : 1
}

if (isMain(import.meta.url)) {
  const wantJson = process.argv.slice(2).includes('--json')
  try {
    await main()
  } catch (err) {
    cliErrorExit(err, { json: wantJson })
  }
}
