/**
 * 通用工具：错误、红action、参数解析、原子写、时间。
 * 零第三方依赖，仅 Node 内置模块。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export class CliError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'CliError';
    this.exitCode = options.exitCode ?? 1;
    this.code = options.code || 'cli_error';
    this.details = options.details;
  }
}

export class AdmitFailure extends CliError {
  constructor(step, cause, steps) {
    const msg = `admit 在步骤「${step}」失败：${cause?.message || String(cause)}`;
    super(msg, { code: 'admit_failed' });
    this.step = step;
    this.cause = cause;
    this.steps = steps;
  }
}

/** 已登记的敏感值，任何对外文本都要先过一遍 redact。 */
const SECRETS = new Set();

export function registerSecret(value) {
  if (typeof value === 'string' && value.length >= 6) SECRETS.add(value);
}

export function registerSecrets(values) {
  for (const v of values || []) registerSecret(v);
}

export function redactSecrets(text) {
  let out = String(text ?? '');
  const list = [...SECRETS].filter((s) => s.length >= 6).sort((a, b) => b.length - a.length);
  for (const s of list) {
    // 同时屏蔽 URL 编码 / base64 编码形态（Basic 头等）
    const forms = new Set([s, encodeURIComponent(s)]);
    for (const f of forms) {
      if (f && out.includes(f)) out = out.split(f).join('***');
    }
    const b64 = Buffer.from(s, 'utf8').toString('base64');
    if (b64.length >= 8 && out.includes(b64)) out = out.split(b64).join('***');
  }
  // 兜底：屏蔽常见 token 形态（避免上游错误体带出未知秘密）
  out = out
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,})\b/g, '***')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, '$1***')
    .replace(/\b(wbk_)[A-Za-z0-9_-]{12,}/g, '$1***');
  return out;
}

export function maskValue(value, { head = 3, tail = 2 } = {}) {
  const s = String(value ?? '');
  if (s.length <= head + tail + 2) return '***';
  return `${s.slice(0, head)}…${s.slice(-tail)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function ensureDir(dir, mode = 0o700) {
  fs.mkdirSync(dir, { recursive: true, mode });
  try { fs.chmodSync(dir, mode); } catch { /* Windows 上 chmod 语义有限，忽略 */ }
}

/** 原子写：同目录临时文件 + rename；默认 0600。保留原文件权限位（若存在）。 */
export function atomicWriteFileSync(file, data, { mode = 0o600 } = {}) {
  const dir = path.dirname(file);
  ensureDir(dir, 0o700);
  let finalMode = mode;
  try {
    const st = fs.statSync(file);
    if (st && typeof st.mode === 'number') finalMode = st.mode & 0o777;
  } catch { /* 新文件 */ }
  const tmp = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(tmp, data, { mode: finalMode });
    try { fs.chmodSync(tmp, finalMode); } catch { /* ignore */ }
    try {
      fs.renameSync(tmp, file);
    } catch (e) {
      // Windows 某些杀软/句柄占用下 rename 覆盖失败：退回 unlink + rename（仍非完全原子，但不会留下半文件）
      if (fs.existsSync(file) && (e.code === 'EPERM' || e.code === 'EEXIST' || e.code === 'EACCES')) {
        fs.unlinkSync(file);
        fs.renameSync(tmp, file);
      } else {
        throw e;
      }
    }
  } catch (e) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch { /* ignore */ }
    throw e;
  }
}

export function atomicWriteJsonSync(file, value, options) {
  atomicWriteFileSync(file, `${JSON.stringify(value, null, 2)}\n`, options);
}

export function readJsonFileIfExists(file) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    return { exists: true, value: JSON.parse(text.replace(/^\uFEFF/, '')), error: null };
  } catch (e) {
    if (e.code === 'ENOENT') return { exists: false, value: null, error: null };
    return { exists: true, value: null, error: e };
  }
}

export function splitList(raw) {
  if (raw === undefined || raw === null) return [];
  return String(raw).split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * 命令参数解析：
 * spec.flags: { name: 'boolean' | 'string' | 'list' }
 * spec.aliases: { short: long }  （短参数形如 -m，长参数形如 --message）
 * 支持 --name value / --name=value；`--` 之后全部当位置参数。
 */
export function parseFlags(args, spec = {}) {
  const flags = {};
  const positionals = [];
  const flagSpec = spec.flags || {};
  const aliases = spec.aliases || {};
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === '--') {
      positionals.push(...args.slice(i + 1));
      break;
    }
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      let name = eq >= 0 ? a.slice(2, eq) : a.slice(2);
      if (Object.prototype.hasOwnProperty.call(aliases, `--${name}`)) name = aliases[`--${name}`];
      const type = flagSpec[name];
      if (!type) throw new CliError(`未知参数 --${name}（用 --help 查看用法）`);
      if (type === 'boolean') {
        if (eq >= 0) {
          const v = a.slice(eq + 1).toLowerCase();
          if (v === 'false' || v === '0' || v === 'no') flags[name] = false;
          else if (v === 'true' || v === '1' || v === 'yes') flags[name] = true;
          else throw new CliError(`参数 --${name} 是布尔开关，不接受取值 ${a.slice(eq + 1)}`);
        } else flags[name] = true;
      } else {
        let value;
        if (eq >= 0) value = a.slice(eq + 1);
        else {
          if (i + 1 >= args.length) throw new CliError(`参数 --${name} 缺少取值`);
          value = args[i += 1];
        }
        if (type === 'list') {
          flags[name] = [...(flags[name] || []), ...splitList(value)];
        } else flags[name] = value;
      }
    } else if (a.startsWith('-') && a.length > 1 && a !== '-') {
      const key = a;
      const name = aliases[key] || key.replace(/^-+/, '');
      const type = flagSpec[name];
      if (!type || (key.length > 2 && !a.includes('='))) {
        // 形如 -m说明 或未知短参数
        if (!type) throw new CliError(`未知参数 ${key}（用 --help 查看用法）`);
      }
      if (type === 'boolean') {
        flags[name] = true;
      } else {
        let value;
        const eq = a.indexOf('=');
        if (eq >= 0) value = a.slice(eq + 1);
        else {
          if (i + 1 >= args.length) throw new CliError(`参数 ${key} 缺少取值`);
          value = args[i += 1];
        }
        if (type === 'list') flags[name] = [...(flags[name] || []), ...splitList(value)];
        else flags[name] = value;
      }
    } else {
      positionals.push(a);
    }
  }
  return { flags, positionals };
}

/** 从整段 argv 中抽出全局参数（在 gh 子命令之前处理）。 */
export function extractGlobalArgs(argv) {
  const global = { json: false, as: null, help: false };
  const rest = [];
  // gh 之后的参数原样保留
  let ghIndex = -1;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === 'gh') { ghIndex = i; break; }
    if (a === '--json') { global.json = true; continue; }
    if (a === '--as') {
      if (i + 1 >= argv.length) throw new CliError('参数 --as 缺少身份 ID');
      global.as = argv[++i];
      continue;
    }
    if (a.startsWith('--as=')) { global.as = a.slice(5); continue; }
    if (a === '--help' || a === '-h') { global.help = true; continue; }
    rest.push(a);
  }
  if (ghIndex >= 0) {
    // 保留 gh 后的所有原始参数（包括其中可能出现的 --as/--json 等，它们属于 gh）
    return { global, rest: [...rest, ...argv.slice(ghIndex)] };
  }
  // 全局参数也可能写在命令之后：仅识别 --json/--as/--help（非 gh 命令）
  const cleaned = [];
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--json') { global.json = true; continue; }
    if (a === '--as') {
      if (i + 1 >= rest.length) throw new CliError('参数 --as 缺少身份 ID');
      global.as = rest[++i];
      continue;
    }
    if (a.startsWith('--as=')) { global.as = a.slice(5); continue; }
    if (a === '--help' && cleaned.length > 0 && !cleaned.includes('--')) { global.help = true; continue; }
    if (a === '-h' && cleaned.length > 0 && !cleaned.includes('--')) { global.help = true; continue; }
    cleaned.push(a);
  }
  return { global, rest: cleaned };
}

export function fmtTable(rows, headers) {
  const all = headers ? [headers, ...rows] : rows;
  const widths = [];
  for (const row of all) {
    row.forEach((cell, i) => {
      const s = String(cell ?? '');
      widths[i] = Math.max(widths[i] || 0, displayWidth(s));
    });
  }
  return all.map((row) => row.map((cell, i) => padDisplay(String(cell ?? ''), widths[i])).join('  ').replace(/\s+$/, '')).join('\n');
}

function displayWidth(s) {
  let w = 0;
  for (const ch of s) w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1;
  return w;
}

function padDisplay(s, width) {
  const diff = width - displayWidth(s);
  return diff > 0 ? s + ' '.repeat(diff) : s;
}
