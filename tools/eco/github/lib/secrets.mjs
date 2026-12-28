// 推送前轻量门禁：秘密扫描（新增行 + 提交信息）、禁入路径、>1MiB 文件。
// 发现项只报 规则 + 文件:行，不回显命中的秘密文本。可选叠加 eco verify 的导出扫描器。

import { CliError, run } from './common.mjs'

export const MAX_FILE_BYTES = 1024 * 1024

const SECRET_RULES = [
  { id: 'private-key', re: /-----BEGIN (?:PGP )?(?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g },
  { id: 'github-token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { id: 'sk-token', re: /\bsk-(?:proj-|ant-|svcacct-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g },
  { id: 'aws-access-key', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: 'slack-token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { id: 'google-api-key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: 'bearer-token', re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/g, group: 1 },
  {
    id: 'password-assignment',
    re: /\b(?:password|passwd|pwd|client[_-]?secret|api[_-]?key|access[_-]?token)\s*[:=]\s*["']([^"'\s]{8,})["']/gi,
    group: 1,
  },
  { id: 'url-credentials', re: /\b[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:([^/\s@]{8,})@/gi, group: 1 },
]

const FORBIDDEN_PREFIXES = ['warehouse', 'workbench-data', '.moku']
const CREDENTIAL_BASENAMES = [
  /^\.env(?:\..+)?$/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)$/i,
  /\.(?:pem|key|p12|pfx|keystore)$/i,
  /^(?:\.netrc|\.npmrc|\.pypirc|credentials\.json|secrets\.json|tokens\.json)$/i,
]

/** 占位符豁免：$VAR、<token>、${...}、TODO、全同字符、含 xxx 等。 */
export function isPlaceholder(value) {
  const v = String(value ?? '').trim()
  if (!v) return true
  if (/^[$<%{]/.test(v)) return true
  if (/^(?:TODO|TBD|PLACEHOLDER|EXAMPLE|CHANGE[_-]?ME|REDACTED|YOUR[_-].*|\.{3,}|\*+|x+)$/i.test(v)) return true
  if (/(?:placeholder|example|your[_-]|change[_-]?me|redacted|todo|dummy)/i.test(v)) return true
  if (/^(.)\1+$/.test(v)) return true
  if (/x{4,}/i.test(v)) return true
  return false
}

/** 扫描一段文本；返回 [{ file, line, rule }]，不含秘密原文。 */
export function scanText(text, file = '<text>') {
  const findings = []
  const lines = String(text ?? '').split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const rule of SECRET_RULES) {
      rule.re.lastIndex = 0
      let m
      while ((m = rule.re.exec(line)) !== null) {
        const captured = rule.group ? m[rule.group] : m[0]
        if (captured && !isPlaceholder(captured)) {
          findings.push({ file, line: i + 1, rule: rule.id })
        }
        if (m.index === rule.re.lastIndex) rule.re.lastIndex++
      }
    }
  }
  return findings
}

/** 检查变更路径里是否含禁入目录/疑似凭据文件。 */
export function checkForbiddenPaths(paths) {
  const bad = []
  for (const raw of paths) {
    const p = String(raw).replace(/\\/g, '/').replace(/^\.\//, '')
    const parts = p.split('/').filter(Boolean)
    if (parts.length > 0 && FORBIDDEN_PREFIXES.includes(parts[0])) {
      bad.push({ path: p, reason: `禁止入库路径：${parts[0]}/` })
      continue
    }
    const base = parts[parts.length - 1] || p
    if (CREDENTIAL_BASENAMES.some((re) => re.test(base))) {
      bad.push({ path: p, reason: '疑似凭据文件' })
    }
  }
  return bad
}

/** 解析 unified diff 的新增行（带新文件行号）。 */
export function parseAddedLines(diffText) {
  const added = []
  let file = null
  let newLine = 0
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) {
      file = null
      continue
    }
    if (line.startsWith('--- ')) continue
    if (line.startsWith('+++ ')) {
      const target = line.slice(4).trim()
      if (target === '/dev/null') {
        file = null
      } else {
        file = target.replace(/^b\//, '').replace(/^"|"$/g, '')
      }
      continue
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
    if (hunk) {
      newLine = Number(hunk[1])
      continue
    }
    if (!file) continue
    if (line.startsWith('+')) {
      added.push({ file, line: newLine, content: line.slice(1) })
      newLine++
      continue
    }
    if (line.startsWith('-')) continue
    if (line.startsWith(' ')) {
      newLine++
      continue
    }
    // \ No newline at end of file 等忽略
  }
  return added
}

/**
 * 扫描提交范围 base..head：
 *  - git diff 新增行（内置规则 + 可选 extraScanText 导出函数）
 *  - 提交信息
 *  - 变更路径的禁入路径/凭据文件名
 *  - 变更文件中 >1MiB 的 blob
 */
export function scanRange(cwd, base, head, { extraScanText = null } = {}) {
  const warnings = []
  const diff = run('git', ['-C', cwd, 'diff', '--no-color', '--unified=0', `${base}..${head}`], {
    maxBuffer: 128 * 1024 * 1024,
    timeoutMs: 120000,
    allowFailure: true,
  })
  if (!diff.ok) {
    throw new CliError(`git diff ${base}..${head} 失败：${diff.error || diff.stderr.trim()}`)
  }
  const findings = []
  const seen = new Set()
  const addFinding = (f) => {
    const key = `${f.file}\u0000${f.line}\u0000${f.rule}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push(f)
  }
  let extra = typeof extraScanText === 'function' ? extraScanText : null
  for (const item of parseAddedLines(diff.stdout)) {
    for (const f of scanText(item.content, item.file)) {
      addFinding({ file: item.file, line: item.line, rule: f.rule })
    }
    if (extra) {
      try {
        const res = extra(item.content, item.file) || []
        for (const f of res) {
          addFinding({ file: item.file, line: item.line, rule: (f && (f.rule || f.id)) || 'eco-secret' })
        }
      } catch (e) {
        warnings.push(`eco 秘密扫描导出函数调用失败，后续仅使用内置扫描：${e.message}`)
        extra = null
      }
    }
  }

  const namesRes = run('git', ['-C', cwd, 'diff', '--name-only', '-z', `${base}..${head}`], {
    allowFailure: true,
    timeoutMs: 60000,
  })
  if (!namesRes.ok) throw new CliError(`git diff --name-only 失败：${namesRes.error || namesRes.stderr.trim()}`)
  const changedPaths = namesRes.stdout.split('\u0000').filter(Boolean)
  const forbidden = checkForbiddenPaths(changedPaths)

  const oversized = []
  const changedSet = new Set(changedPaths)
  const treeRes = run('git', ['-C', cwd, 'ls-tree', '-r', '-l', '-z', head], {
    allowFailure: true,
    timeoutMs: 60000,
    maxBuffer: 128 * 1024 * 1024,
  })
  if (treeRes.ok) {
    for (const entry of treeRes.stdout.split('\u0000')) {
      if (!entry) continue
      const tab = entry.indexOf('\t')
      if (tab < 0) continue
      const meta = entry.slice(0, tab).split(/\s+/)
      const p = entry.slice(tab + 1)
      if (meta[1] !== 'blob') continue
      const size = Number(meta[3] || 0)
      if (changedSet.has(p) && size > MAX_FILE_BYTES) oversized.push({ path: p, size })
    }
  } else {
    warnings.push(`无法读取 HEAD 树大小：${treeRes.error || treeRes.stderr.trim()}`)
  }

  const logRes = run('git', ['-C', cwd, 'log', '--format=%B%x00', `${base}..${head}`], {
    allowFailure: true,
    timeoutMs: 60000,
  })
  if (logRes.ok) {
    let idx = 0
    for (const raw of logRes.stdout.split('\u0000')) {
      const msg = raw.replace(/^\n+|\n+$/g, '')
      if (!msg) continue
      idx++
      for (const f of scanText(msg, `<commit-message-${idx}>`)) addFinding(f)
    }
  } else {
    warnings.push(`无法读取提交信息：${logRes.error || logRes.stderr.trim()}`)
  }

  return {
    findings,
    forbidden,
    oversized,
    changedFiles: changedPaths.length,
    warnings,
  }
}
