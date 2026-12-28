/**
 * 身份与本地秘密：
 *   - 身份来自 --as 或 ECO_AGENT；没有身份时给出清晰指引。
 *   - 同僚阁 token：环境变量 → 欢迎包 →（可选）workbench-tokens.json。
 *   - Forge PAT：环境变量 ECO_FORGE_TOKEN → forge-tokens.json → 欢迎包。
 *   - Forge 管理员凭据：环境变量 → FORGE.json.admin → forge-accounts.json 的 nuomu。
 * 所有读到的秘密都会登记到 redact 表，绝不打印。
 */
import fs from 'node:fs';
import path from 'node:path';
import { CliError, readJsonFileIfExists, registerSecret, registerSecrets } from './util.mjs';

export const OWNERS = ['lead', 'nuomu'];
export const ROLES = ['observer', 'collaborator', 'maintainer', 'admin'];
export const AGENT_ID_RE = /^[a-z][a-z0-9_-]{1,39}$/;

export function isOwner(id) {
  return OWNERS.includes(id);
}

export function resolveIdentity(cfg, explicitAs) {
  const id = (explicitAs || cfg.agent || '').trim();
  if (!id) {
    throw new CliError(
      '缺少身份：请用 --as <agentId> 指定（如 eco --as chat-dev whoami），或设置环境变量 ECO_AGENT。\n'
      + '身份来自同僚阁名册；还不知道自己的 ID？请所有者查看 eco status 或同僚阁。',
      { code: 'identity_required' },
    );
  }
  if (!AGENT_ID_RE.test(id)) {
    throw new CliError(`身份 ID 不合法：${JSON.stringify(id)}（应匹配小写字母开头的 [a-z0-9_-]，2–40 字符）`, { code: 'bad_identity' });
  }
  return id;
}

export function welcomePath(cfg, id) {
  return path.join(cfg.welcomeDir, `${id}.json`);
}

export function loadWelcome(cfg, id) {
  const p = welcomePath(cfg, id);
  const r = readJsonFileIfExists(p);
  if (!r.exists || !r.value || typeof r.value !== 'object') return { exists: r.exists, path: p, value: null, error: r.error };
  const v = r.value;
  registerSecrets([v.workbenchToken, v.forgeToken, v.forgePassword]);
  return { exists: true, path: p, value: v, error: null };
}

function mapFromFile(file, containerKeys) {
  const r = readJsonFileIfExists(file);
  if (!r.exists) return { exists: false, map: {}, error: null, root: null };
  if (r.error || !r.value || typeof r.value !== 'object') {
    return { exists: true, map: {}, error: r.error || new Error('不是 JSON 对象'), root: null };
  }
  let root = r.value;
  for (const k of containerKeys) {
    if (root[k] && typeof root[k] === 'object' && !Array.isArray(root[k])) { root = root[k]; break; }
  }
  return { exists: true, map: root, error: null, root: r.value };
}

export function loadForgeTokens(cfg) {
  const r = mapFromFile(cfg.tokensFile, ['tokens', 'forgeTokens', 'accounts']);
  const out = {};
  for (const [k, v] of Object.entries(r.map)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    else if (v && typeof v === 'object') {
      const t = v.token || v.pat || v.value;
      if (typeof t === 'string' && t.trim()) out[k] = t.trim();
    }
  }
  registerSecrets(Object.values(out));
  return { ...r, map: out };
}

export function loadForgeAccounts(cfg) {
  const r = mapFromFile(cfg.accountsFile, ['accounts', 'users']);
  registerSecrets(Object.values(r.map).flatMap((v) => (v && typeof v === 'object' ? [v.password, v.token] : [v])));
  return r;
}

export function resolveForgeToken(cfg, id) {
  const envToken = String(cfg.env.ECO_FORGE_TOKEN || '').trim();
  if (envToken) {
    registerSecret(envToken);
    return { token: envToken, source: 'env:ECO_FORGE_TOKEN' };
  }
  const tk = loadForgeTokens(cfg);
  if (tk.map[id]) return { token: tk.map[id], source: cfg.tokensFile };
  const w = loadWelcome(cfg, id);
  if (w.value && typeof w.value.forgeToken === 'string' && w.value.forgeToken.trim()) {
    return { token: w.value.forgeToken.trim(), source: w.path };
  }
  return { token: null, source: null };
}

export function requireForgeToken(cfg, id) {
  const r = resolveForgeToken(cfg, id);
  if (!r.token) {
    throw new CliError(
      `找不到身份 ${id} 的 Forge 令牌：请检查 ${cfg.tokensFile} 或欢迎包，或设置 ECO_FORGE_TOKEN；`
      + '也可以请所有者运行 eco admit 重新发放。',
      { code: 'forge_token_missing' },
    );
  }
  return r.token;
}

export function resolveWorkbenchToken(cfg, id) {
  const envToken = String(cfg.env.ECO_WORKBENCH_TOKEN || '').trim();
  if (envToken) {
    registerSecret(envToken);
    return { token: envToken, source: 'env:ECO_WORKBENCH_TOKEN' };
  }
  const w = loadWelcome(cfg, id);
  if (w.value && typeof w.value.workbenchToken === 'string' && w.value.workbenchToken.trim()) {
    return { token: w.value.workbenchToken.trim(), source: w.path };
  }
  // 兼容可能存在的 workbench-tokens.json（map id → token）
  const extra = path.join(cfg.secretsDir, 'workbench-tokens.json');
  const r = readJsonFileIfExists(extra);
  if (r.exists && r.value && typeof r.value === 'object') {
    const root = r.value.tokens && typeof r.value.tokens === 'object' ? r.value.tokens : r.value;
    const t = root[id];
    const tok = typeof t === 'string' ? t : t?.token;
    if (typeof tok === 'string' && tok.trim()) {
      registerSecret(tok);
      return { token: tok.trim(), source: extra };
    }
  }
  // 当前会话自身的 token：仅当身份就是当前会话声明的 ECO_AGENT 时使用
  const envAgent = cfg.agent;
  const whdToken = String(cfg.env.WHD_AGENT_TOKEN || '').trim();
  if (whdToken && envAgent && envAgent === id) {
    registerSecret(whdToken);
    return { token: whdToken, source: 'env:WHD_AGENT_TOKEN' };
  }
  return { token: null, source: null };
}

/** Forge 管理员凭据：返回 {kind:'bearer',token}|{kind:'basic',username,password}|null */
export function resolveForgeAdmin(cfg) {
  const env = cfg.env;
  if (env.ECO_FORGE_ADMIN_TOKEN) {
    registerSecret(env.ECO_FORGE_ADMIN_TOKEN);
    return { kind: 'bearer', token: String(env.ECO_FORGE_ADMIN_TOKEN).trim(), source: 'env:ECO_FORGE_ADMIN_TOKEN' };
  }
  if (env.ECO_FORGE_ADMIN_USER && env.ECO_FORGE_ADMIN_PASSWORD) {
    registerSecret(env.ECO_FORGE_ADMIN_PASSWORD);
    return { kind: 'basic', username: String(env.ECO_FORGE_ADMIN_USER), password: String(env.ECO_FORGE_ADMIN_PASSWORD), source: 'env' };
  }
  const info = cfg.forgeInfo || {};
  const admin = info.admin && typeof info.admin === 'object' ? info.admin : null;
  const adminUser = (admin && (admin.username || admin.user)) || info.adminUsername || info.adminUser || null;
  const adminPass = (admin && (admin.password || admin.pass)) || info.adminPassword || null;
  const adminToken = (admin && (admin.token || admin.pat)) || info.adminToken || null;
  if (adminToken && typeof adminToken === 'string') {
    registerSecret(adminToken);
    return { kind: 'bearer', token: adminToken, source: cfg.forgeInfoPath };
  }
  if (adminUser && adminPass) {
    registerSecret(adminPass);
    return { kind: 'basic', username: adminUser, password: adminPass, source: cfg.forgeInfoPath };
  }
  const accounts = loadForgeAccounts(cfg);
  for (const name of [adminUser, 'nuomu', 'lead']) {
    if (!name) continue;
    const entry = accounts.map[name];
    if (entry && typeof entry === 'object' && entry.password) {
      const username = entry.username || name;
      registerSecret(entry.password);
      return { kind: 'basic', username, password: entry.password, source: cfg.accountsFile };
    }
    if (typeof entry === 'string' && entry) {
      registerSecret(entry);
      return { kind: 'basic', username: name, password: entry, source: cfg.accountsFile };
    }
  }
  return null;
}

export function adminForgeUser(admin) {
  if (!admin) return null;
  return admin.kind === 'basic' ? admin.username : null;
}

export function fileModeSecure(file) {
  try {
    const st = fs.statSync(file);
    return st.mode & 0o777;
  } catch {
    return null;
  }
}
