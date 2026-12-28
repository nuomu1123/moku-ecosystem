/**
 * 配置发现：
 *   - 默认从脚本位置推导工作区（<workspace>/ecosystem/tools/eco/src → ../../../../）
 *   - 读 <workspace>/.moku/forge/FORGE.json（forge 队友生成；容忍缺失/字段差异）
 *   - 环境变量可覆盖：ECO_FORGE_URL / ECO_FORGE_TOKENS / ECO_AGENT / ECO_FORGE_TOKEN /
 *     ECO_WORKSPACE / ECO_WORKBENCH_URL / ECO_WORK_DIR / ECO_MOKU_DIR / ECO_WELCOME_DIR /
 *     ECO_FORGE_ACCOUNTS / ECO_FORGE_ADMIN_USER / ECO_FORGE_ADMIN_PASSWORD / ECO_FORGE_ADMIN_TOKEN
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonFileIfExists } from './util.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ECO_ROOT = path.resolve(HERE, '..');
export const ECOSYSTEM_ROOT = path.resolve(HERE, '../../..');
export const DEFAULT_WORKSPACE = path.resolve(HERE, '../../../..');

function str(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function resolveMaybe(workspace, p) {
  const s = str(p);
  if (!s) return null;
  return path.isAbsolute(s) ? s : path.resolve(workspace, s);
}

function normalizeBaseUrl(url) {
  return String(url).trim().replace(/\/+$/, '');
}

export function loadConfig({ env = process.env } = {}) {
  const workspace = resolveMaybe(process.cwd(), env.ECO_WORKSPACE) || DEFAULT_WORKSPACE;
  const mokuDir = resolveMaybe(workspace, env.ECO_MOKU_DIR) || path.join(workspace, '.moku');
  const forgeInfoPath = path.join(mokuDir, 'forge', 'FORGE.json');
  const forgeFile = readJsonFileIfExists(forgeInfoPath);
  const info = forgeFile.value && typeof forgeFile.value === 'object' ? forgeFile.value : {};
  const secretsDir = resolveMaybe(workspace, info.secretsDir) || path.join(mokuDir, 'secrets');

  const tokensFile = resolveMaybe(workspace, env.ECO_FORGE_TOKENS)
    || resolveMaybe(workspace, info.tokensFile || info.forgeTokens || info.tokensPath)
    || path.join(secretsDir, 'forge-tokens.json');
  const accountsFile = resolveMaybe(workspace, env.ECO_FORGE_ACCOUNTS)
    || resolveMaybe(workspace, info.accountsFile || info.forgeAccounts || info.accountsPath)
    || path.join(secretsDir, 'forge-accounts.json');
  const welcomeDir = resolveMaybe(workspace, env.ECO_WELCOME_DIR)
    || resolveMaybe(workspace, env.WELCOME_DIR)
    || resolveMaybe(workspace, info.welcomeDir)
    || path.join(secretsDir, 'welcome');

  const forgeUrl = normalizeBaseUrl(
    str(env.ECO_FORGE_URL)
    || str(info.url) || str(info.forgeUrl) || str(info.baseUrl) || str(info.base_url)
    || 'http://127.0.0.1:3300',
  );
  const workbenchUrl = normalizeBaseUrl(str(env.ECO_WORKBENCH_URL) || 'http://127.0.0.1:8720');
  const org = str(env.ECO_FORGE_ORG) || str(info.org) || str(info.organization) || 'moku';

  return {
    env,
    workspace,
    mokuDir,
    secretsDir,
    forgeInfoPath,
    forgeInfoExists: forgeFile.exists,
    forgeInfoError: forgeFile.error ? String(forgeFile.error.message || forgeFile.error) : null,
    forgeInfo: info,
    ecoRoot: ECO_ROOT,
    ecosystemRoot: ECOSYSTEM_ROOT,
    tokensFile,
    accountsFile,
    welcomeDir,
    forgeUrl,
    workbenchUrl,
    org,
    spaceReadmeTemplate: path.join(ECO_ROOT, 'forge', 'templates', 'space-README.md'),
    registryValidator: path.join(ECO_ROOT, 'registry', 'validate.mjs'),
    testDir: path.join(ECO_ROOT, 'test'),
    agent: str(env.ECO_AGENT) || null,
    hasEnvForgeToken: Boolean(str(env.ECO_FORGE_TOKEN)),
    dshProfilePackage: str(env.ECO_DSH_PROFILE_PACKAGE) || 'C:\\Users\\nuomu\\.dsh\\profiles\\desktop\\package.json',
    dsBotStateFile: str(env.ECO_DSBOT_STATE_FILE) || 'C:\\Users\\nuomu\\.dsh\\bot\\state.json',
    ghRepo: str(env.ECO_GH_REPO) || 'nuomu1123/moku-ecosystem',
  };
}

export function workDirFor(cfg, agentId) {
  const explicit = str(cfg.env.ECO_WORK_DIR);
  if (explicit) return resolveMaybe(cfg.workspace, explicit);
  return path.join(cfg.mokuDir, 'work', agentId);
}

export function forgeCloneUrl(cfg, fullName) {
  return `${cfg.forgeUrl}/${fullName}.git`;
}

export function forgeWebUrl(cfg, fullName) {
  return `${cfg.forgeUrl}/${fullName}`;
}

export function existsSyncSafe(p) {
  try { return fs.existsSync(p); } catch { return false; }
}
