/**
 * 极简 JSON HTTP 客户端：内置 fetch、超时、错误归一化与敏感值脱敏。
 */
import { CliError, redactSecrets } from './util.mjs';

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', details = null, url = '' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.url = url;
  }
}

function netReason(e) {
  const code = e?.cause?.code || e?.code || '';
  if (e?.name === 'TimeoutError' || code === 'UND_ERR_CONNECT_TIMEOUT' || e?.name === 'AbortError') return '请求超时';
  if (code === 'ECONNREFUSED') return '连接被拒绝（服务未启动？）';
  if (code === 'ENOTFOUND') return '域名无法解析';
  if (code === 'ECONNRESET') return '连接被重置';
  return code || e?.message || String(e);
}

export function buildAuthHeader(auth) {
  if (!auth) return {};
  if (auth.kind === 'bearer' || auth.token) return { authorization: `Bearer ${auth.token}` };
  if (auth.kind === 'basic' || auth.password !== undefined) {
    const b64 = Buffer.from(`${auth.username || ''}:${auth.password || ''}`, 'utf8').toString('base64');
    return { authorization: `Basic ${b64}` };
  }
  return {};
}

/**
 * @param {string} url
 * @param {{method?:string, headers?:object, body?:any, auth?:object, timeoutMs?:number, expectEmpty?:boolean}} opts
 */
export async function requestJson(url, opts = {}) {
  const { method = 'GET', headers = {}, body, auth, timeoutMs = 20000, retries = 0, retryDelayMs = 400 } = opts;
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await requestOnce(url, { method, headers, body, auth, timeoutMs, expectEmpty: opts.expectEmpty });
    } catch (e) {
      lastErr = e;
      // 只在明确可重试的 5xx 上重试（最多 1 次，由调用方设置 retries）；网络错误/4xx/非幂等请求不重试
      const retryable = e instanceof ApiError && e.status >= 500 && attempt < retries;
      if (!retryable) throw e;
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }
  throw lastErr;
}

async function requestOnce(url, opts = {}) {
  const { method = 'GET', headers = {}, body, auth, timeoutMs = 20000 } = opts;
  const h = { accept: 'application/json', ...headers, ...buildAuthHeader(auth) };
  const init = { method, headers: h, signal: AbortSignal.timeout(timeoutMs) };
  if (body !== undefined) {
    h['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (e) {
    const reason = netReason(e);
    throw new ApiError(`连不上 ${safeUrl(url)}：${reason}`, { url: safeUrl(url), code: 'network_error' });
  }
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = null; }
  }
  if (!res.ok) {
    let code = '';
    let msg = '';
    if (data && typeof data === 'object') {
      if (data.error && typeof data.error === 'object') {
        code = data.error.code || '';
        msg = data.error.message || '';
      } else if (typeof data.error === 'string') {
        code = data.error;
        msg = data.message || '';
      }
      if (!msg && typeof data.message === 'string') msg = data.message;
      if (!msg && Array.isArray(data.errors) && data.errors.length) {
        msg = data.errors.map((x) => (typeof x === 'string' ? x : x?.message || JSON.stringify(x))).join('; ');
      }
    }
    if (!msg) msg = (text || res.statusText || '').slice(0, 300);
    const message = redactSecrets(`HTTP ${res.status}${code ? ` ${code}` : ''}：${msg}`);
    throw new ApiError(message, { status: res.status, code, details: data, url: safeUrl(url) });
  }
  if (data === null && text && text.trim()) {
    // 成功但返回非 JSON（例如纯文本）
    return { _raw: redactSecrets(text), _status: res.status };
  }
  return data ?? (opts.expectEmpty ? null : null);
}

export function safeUrl(url) {
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    return u.toString();
  } catch {
    return String(url).replace(/\/\/[^/@]+@/, '//');
  }
}

export function isNetworkError(e) {
  return e instanceof ApiError && (e.code === 'network_error' || e.status === 0);
}

export function requireOk(condition, message) {
  if (!condition) throw new CliError(message);
}
