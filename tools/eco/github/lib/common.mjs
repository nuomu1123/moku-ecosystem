// 墨库生态 · GitHub 桥公共工具（零第三方依赖；Node 内置 + git + 官方 gh CLI）。
// 安全约定：令牌只经子进程 env 传给 git（GIT_CONFIG_* 注入 http.extraHeader），不写盘、不进 argv、不打印。

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const VERSION = '1.0.0'
export const DEFAULT_REPO = 'nuomu1123/moku-ecosystem'
export const DEFAULT_BRANCH = 'main'

export class CliError extends Error {
  constructor(message, exitCode = 1, extra = {}) {
    super(message)
    this.name = 'CliError'
    this.exitCode = exitCode
    this.extra = extra
  }
}

export class UsageError extends CliError {
  constructor(message) {
    super(message, 2)
    this.name = 'UsageError'
  }
}

/** 解析 --flag / --opt value / --opt=value；未知选项报错。 */
export function parseCli(argv, spec = {}) {
  const { flags = [], options = [], aliases = {} } = spec
  const flagSet = new Set(flags)
  const optSet = new Set(options)
  const out = { positionals: [], flags: {}, options: {} }
  let afterDashDash = false
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i]
    if (afterDashDash) {
      out.positionals.push(arg)
      continue
    }
    if (arg === '--') {
      afterDashDash = true
      continue
    }
    if (aliases[arg]) arg = aliases[arg]
    if (!arg.startsWith('-') || arg === '-') {
      out.positionals.push(arg)
      continue
    }
    if (!arg.startsWith('--')) throw new UsageError(`未知选项：${arg}`)
    let name = arg.slice(2)
    let value
    const eq = name.indexOf('=')
    if (eq >= 0) {
      value = name.slice(eq + 1)
      name = name.slice(0, eq)
    }
    if (flagSet.has(name)) {
      if (value !== undefined) throw new UsageError(`选项 --${name} 不接受取值`)
      out.flags[name] = true
    } else if (optSet.has(name)) {
      if (value === undefined) {
        if (i + 1 >= argv.length) throw new UsageError(`选项 --${name} 需要取值`)
        value = argv[++i]
      }
      out.options[name] = value
    } else {
      throw new UsageError(`未知选项：--${name}（用 --help 查看用法）`)
    }
  }
  return out
}

/** 把文本中的令牌及其常见编码形式替换为 [REDACTED]。 */
export function redact(text, secrets = []) {
  let s = String(text ?? '')
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret.length < 6) continue
    const forms = new Set([
      secret,
      encodeURIComponent(secret),
      Buffer.from(secret, 'utf8').toString('base64'),
    ])
    for (const form of forms) {
      if (form && form.length >= 6) s = s.split(form).join('[REDACTED]')
    }
  }
  return s
}

/** 同步执行子进程并收集输出（默认关闭交互提示）。 */
export function run(cmd, args, opts = {}) {
  const {
    cwd,
    env,
    input,
    timeoutMs = 180000,
    maxBuffer = 64 * 1024 * 1024,
    redactValues = [],
    allowFailure = false,
  } = opts
  const mergedEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(env || {}) }
  const res = spawnSync(cmd, args, {
    cwd,
    env: mergedEnv,
    input,
    encoding: 'utf8',
    shell: false,
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer,
  })
  const out = {
    ok: false,
    status: res.status,
    signal: res.signal || null,
    stdout: res.stdout || '',
    stderr: res.stderr || '',
    error: null,
    cmd,
    args,
  }
  if (res.error) {
    out.error =
      res.error.code === 'ENOENT'
        ? `未找到命令：${cmd}`
        : res.error.code === 'ETIMEDOUT'
          ? `命令超时（${timeoutMs}ms）：${cmd}`
          : `${res.error.code || 'ERROR'}: ${res.error.message}`
  } else {
    out.ok = res.status === 0
  }
  if (redactValues.length) {
    out.stdout = redact(out.stdout, redactValues)
    out.stderr = redact(out.stderr, redactValues)
    if (out.error) out.error = redact(out.error, redactValues)
  }
  if (!out.ok && !allowFailure) {
    const detail = out.error || (out.stderr.trim().split(/\r?\n/).slice(-4).join('\n') || `exit ${out.status}`)
    throw new CliError(`命令失败：${cmd} ${args.join(' ')}\n${detail}`)
  }
  return out
}

export function git(cwd, args, opts = {}) {
  const full = cwd ? ['-C', cwd, ...args] : args
  return run('git', full, opts)
}

export function gitText(cwd, args, opts = {}) {
  const r = git(cwd, args, { ...opts, allowFailure: true })
  return r.ok ? r.stdout.trim() : null
}

/** 通过 env 的 GIT_CONFIG_* 注入 HTTP Basic 头：不写文件、不出现在 argv、不打印。 */
export function gitAuthEnv({ username, password }) {
  if (!password) throw new CliError('缺少访问令牌，无法执行需要认证的 git 操作')
  if (!username || /[\r\n:]/.test(username)) throw new CliError('git 认证用户名不合法')
  const basic = Buffer.from(`${username}:${password}`, 'utf8').toString('base64')
  const baseCount = Number.parseInt(process.env.GIT_CONFIG_COUNT || '0', 10) || 0
  const env = {
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
  }
  env.GIT_CONFIG_COUNT = String(baseCount + 2)
  env[`GIT_CONFIG_KEY_${baseCount}`] = 'credential.helper'
  env[`GIT_CONFIG_VALUE_${baseCount}`] = ''
  env[`GIT_CONFIG_KEY_${baseCount + 1}`] = 'http.extraHeader'
  env[`GIT_CONFIG_VALUE_${baseCount + 1}`] = `Authorization: basic ${basic}`
  return env
}

export function gh(args, opts = {}) {
  return run('gh', args, { timeoutMs: 60000, ...opts })
}

/** 用官方 gh CLI 取当前账号令牌；调用方不得打印返回值。 */
export function getGhToken() {
  const r = gh(['auth', 'token'], { timeoutMs: 20000, allowFailure: true })
  if (!r.ok) {
    const detail = r.error || r.stderr.trim().split(/\r?\n/)[0] || `exit ${r.status}`
    throw new CliError(`无法取得 GitHub 令牌：请确认已安装 gh CLI 并已运行 \`gh auth login\`（${detail}）`)
  }
  const token = r.stdout.trim().split(/\r?\n/)[0] || ''
  if (!token) throw new CliError('`gh auth token` 返回为空：请先运行 `gh auth login`')
  return token
}

export function ghApiJson(endpoint, opts = {}) {
  const { method = 'GET', headers = [], input, secrets = [], ...rest } = opts
  const args = ['api', endpoint]
  if (method !== 'GET') args.push('--method', method)
  for (const h of headers) args.push('-H', h)
  if (input !== undefined) args.push('--input', '-')
  const r = gh(args, { ...rest, input, redactValues: secrets, allowFailure: true })
  if (!r.ok) {
    const detail = r.error || r.stderr.trim() || `exit ${r.status}`
    throw new CliError(`GitHub API 请求失败：${endpoint}\n${redact(detail, secrets)}`, 1, { endpoint })
  }
  const text = r.stdout.trim()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new CliError(`GitHub API 返回了无法解析的 JSON：${endpoint}`, 1, { endpoint })
  }
}

/** 从脚本位置找仓库根（tools/eco/github/*.mjs -> 仓库根）。 */
export function findRepoRootFromScript(metaUrl) {
  return path.resolve(path.dirname(fileURLToPath(metaUrl)), '../../..')
}

export function isMain(metaUrl) {
  const entry = process.argv[1]
  if (!entry) return false
  const a = fileURLToPath(metaUrl)
  const b = path.resolve(entry)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

export function normalizeDir(input) {
  const abs = path.resolve(input)
  if (!existsSync(abs)) throw new CliError(`目录不存在：${abs}`)
  return abs
}

export function gitTopLevel(dir) {
  const r = git(dir, ['rev-parse', '--show-toplevel'], { allowFailure: true, timeoutMs: 20000 })
  if (!r.ok) {
    throw new CliError(`不是 git 仓库或无法访问：${dir}\n${r.error || r.stderr.trim()}`)
  }
  return path.resolve(r.stdout.trim())
}

export function currentBranch(cwd) {
  const r = git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'], { allowFailure: true })
  return r.ok ? r.stdout.trim() : null
}

export function porcelainStatus(cwd) {
  const r = git(cwd, ['status', '--porcelain', '--untracked-files=all'], { allowFailure: true })
  if (!r.ok) throw new CliError(`git status 失败：${r.error || r.stderr.trim()}`)
  return r.stdout.split(/\r?\n/).filter((l) => l.length > 0)
}

export function revParse(cwd, ref) {
  const r = git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { allowFailure: true })
  return r.ok ? r.stdout.trim() : null
}

export function parseGitHubSlug(url) {
  if (!url) return null
  const s = String(url).trim().replace(/\/+$/, '')
  const m = s.match(/^(?:https?:\/\/|ssh:\/\/|git:\/\/)?(?:[^@/]+@)?github\.com[:/](.+)$/i)
  if (!m) return null
  const rest = m[1].replace(/\.git$/i, '')
  const parts = rest.split('/').filter(Boolean)
  if (parts.length < 2) return null
  return `${parts[0]}/${parts[1]}`
}

export function isGitHubUrl(url) {
  return /(^|[@/])github\.com[:/]/i.test(String(url || ''))
}

/** 从给定仓库向上找含 .moku 的工作区根；找不到则退化到仓库父目录。 */
export function resolveWorkspaceRoot(repoRoot) {
  if (process.env.ECO_WORKSPACE) return path.resolve(process.env.ECO_WORKSPACE)
  let dir = path.resolve(repoRoot)
  for (;;) {
    if (existsSync(path.join(dir, '.moku'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return path.resolve(repoRoot, '..')
}

/** 读取 Forge 设置（FORGE.json + 环境变量 + 命令行覆盖）；绝不打印令牌。 */
export function loadForgeSettings({ workspace, overrides = {} }) {
  const forgeFile = path.join(workspace, '.moku', 'forge', 'FORGE.json')
  let raw = {}
  if (existsSync(forgeFile)) {
    try {
      raw = JSON.parse(readFileSync(forgeFile, 'utf8'))
    } catch (e) {
      throw new CliError(`读取 ${forgeFile} 失败：${e.message}`)
    }
  }
  const url = String(overrides.url || process.env.ECO_FORGE_URL || raw.url || 'http://127.0.0.1:3300').replace(/\/+$/, '')
  const org = String(overrides.org || raw.org || 'moku')
  let repoName = overrides.repoName
  if (!repoName) {
    const entry = raw.repos && raw.repos.ecosystem
    repoName = typeof entry === 'string' ? entry : (entry && entry.name) || 'ecosystem'
    // FORGE.json 的 repos.ecosystem 可能是 "moku/ecosystem" 全名，只取仓库名
    if (typeof repoName === 'string' && repoName.includes('/')) repoName = repoName.split('/').pop()
  }
  const tokensFileRaw = raw.tokensFile || '.moku/secrets/forge-tokens.json'
  const tokensFile = path.isAbsolute(tokensFileRaw)
    ? tokensFileRaw
    : path.join(workspace, tokensFileRaw)
  return {
    url,
    org,
    repoName,
    tokensFile,
    forgeFile: existsSync(forgeFile) ? forgeFile : null,
    raw,
  }
}

/** 读取 Forge PAT：扁平 JSON { "<agentId>": "<pat>" }（兼容 tokens.<id> 与 .token）。 */
export function getForgeToken(settings, owner) {
  if (process.env.ECO_FORGE_TOKEN) return process.env.ECO_FORGE_TOKEN.trim()
  if (!existsSync(settings.tokensFile)) {
    throw new CliError(
      `Forge 令牌文件不存在：${settings.tokensFile}\n` +
        '请确认本地 Forge 已部署完成（FORGE.json + forge-tokens.json），或临时设置环境变量 ECO_FORGE_TOKEN。',
    )
  }
  let data
  try {
    data = JSON.parse(readFileSync(settings.tokensFile, 'utf8'))
  } catch (e) {
    throw new CliError(`读取 Forge 令牌文件失败（${settings.tokensFile}）：${e.message}`)
  }
  let token = data && data[owner]
  if (typeof token !== 'string') token = data && data.tokens && data.tokens[owner]
  if (typeof token !== 'string') token = data && data[owner] && data[owner].token
  if (typeof token !== 'string' || !token.trim()) {
    const keys = data && typeof data === 'object' ? Object.keys(data).join(', ') : ''
    throw new CliError(`Forge 令牌文件中没有账号 "${owner}" 的令牌（现有键：${keys || '空'}）`)
  }
  return token.trim()
}

export function printJson(obj) {
  process.stdout.write(`${JSON.stringify(obj, null, 2)}\n`)
}

export function writeLine(text = '') {
  process.stdout.write(`${text}\n`)
}

export function writeErr(text = '') {
  process.stderr.write(`${text}\n`)
}

/** 统一入口错误处理：--json 时 stdout 只输出一份错误 JSON。 */
export function cliErrorExit(err, { json = false } = {}) {
  const code = err instanceof CliError ? err.exitCode : 1
  const message = err instanceof Error ? err.message : String(err)
  if (json) {
    printJson({ ok: false, error: message, exitCode: code, ...(err && err.extra ? err.extra : {}) })
  } else {
    writeErr(`✗ ${message}`)
    if (err instanceof UsageError) writeErr('  使用 --help 查看本工具用法。')
  }
  process.exitCode = code
}
