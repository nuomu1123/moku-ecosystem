#!/usr/bin/env node
/**
 * 墨库同僚仓（Moku Forge）· 本地配置引导
 *
 * 只做幂等准备，不联网：
 *   1. 建目录（.moku/forge/**、.moku/secrets/**、.moku/work）
 *   2. 首次生成 .moku/secrets/forge-accounts.json（9 个账号，随机强密码）
 *      —— 已存在则原样保留，绝不覆盖/泄露密码
 *   3. 首次生成 app.ini（每次随机 SECRET_KEY / INTERNAL_TOKEN / JWT_SECRET）
 *      —— 已存在则原样保留
 *   4. 收紧 .moku/secrets 与 app.ini 的 NTFS 权限（仅当前用户）
 *
 * 用法：node ecosystem/tools/eco/forge/bootstrap-config.mjs
 * 输出永远不含密码/密钥。
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const WORKSPACE = path.resolve(HERE, '../../../..');
export const MOKU_DIR = path.join(WORKSPACE, '.moku');
export const FORGE_DIR = path.join(MOKU_DIR, 'forge');
export const SECRETS_DIR = path.join(MOKU_DIR, 'secrets');
export const WELCOME_DIR = path.join(SECRETS_DIR, 'welcome');
export const ACCOUNTS_FILE = path.join(SECRETS_DIR, 'forge-accounts.json');
export const TOKENS_FILE = path.join(SECRETS_DIR, 'forge-tokens.json');
export const BIN_PATH = path.join(FORGE_DIR, 'bin', 'gitea.exe');
export const CONF_DIR = path.join(FORGE_DIR, 'custom', 'conf');
export const APP_INI = path.join(CONF_DIR, 'app.ini');

export const GITEA_VERSION = '28.5.0';
export const GITEA_URL = 'https://dl.gitea.com/gitea/28.5.0/gitea-28.5.0-windows-amd64.exe';
export const GITEA_SHA256 = 'e7234d9aacaa93c1802d898eaad750cc28384b71199b4884637df882a170d10f';
export const FORGE_URL = 'http://127.0.0.1:3300';
export const FORGE_PORT = 3300;
export const ORG = 'moku';
export const OWNERS = ['nuomu', 'lead'];
export const ADMIN = 'nuomu';
export const MAINTAINERS = ['backend-scout', 'wheels-scout', 'verifier'];
export const CONTRIBUTORS = ['projects-dev', 'chat-dev', 'steward-dev', 'ui-scout'];
export const USERS = [...OWNERS, ...MAINTAINERS, ...CONTRIBUTORS];

/** 账号角色：owner 为组织所有者；maintainer 进 maintainers 团队；collaborator 进 contributors 团队。 */
export const ACCOUNT_ROLES = {
  nuomu: { role: 'owner', admin: true },
  lead: { role: 'owner', admin: false },
  'backend-scout': { role: 'maintainer', admin: false },
  'wheels-scout': { role: 'maintainer', admin: false },
  verifier: { role: 'maintainer', admin: false },
  'projects-dev': { role: 'collaborator', admin: false },
  'chat-dev': { role: 'collaborator', admin: false },
  'steward-dev': { role: 'collaborator', admin: false },
  'ui-scout': { role: 'collaborator', admin: false },
};

const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGIT = '23456789';
const SYMBOL = '!@#%+-_=';

function pick(alphabet) {
  return alphabet[crypto.randomInt(0, alphabet.length)];
}

/** 24 位强密码：保证大小写、数字、符号各至少一个，再洗牌。 */
export function strongPassword(len = 24) {
  const all = LOWER + UPPER + DIGIT + SYMBOL;
  const chars = [pick(LOWER), pick(UPPER), pick(DIGIT), pick(SYMBOL)];
  while (chars.length < len) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function ensureDirs() {
  for (const d of [
    FORGE_DIR, path.join(FORGE_DIR, 'bin'), path.join(FORGE_DIR, 'data'),
    path.join(FORGE_DIR, 'log'), path.join(FORGE_DIR, 'run'), path.join(FORGE_DIR, 'tmp'),
    CONF_DIR, SECRETS_DIR, WELCOME_DIR, path.join(MOKU_DIR, 'work'),
  ]) fs.mkdirSync(d, { recursive: true });
}

function ensureAccounts() {
  const existing = readJson(ACCOUNTS_FILE);
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    const missing = USERS.filter((u) => !existing[u]);
    if (missing.length === 0) return { created: false, added: [] };
    for (const u of missing) {
      const meta = ACCOUNT_ROLES[u];
      existing[u] = {
        username: u,
        email: `${u}@moku.local`,
        password: strongPassword(),
        role: meta.role,
        admin: meta.admin,
      };
    }
    writeFileAtomic(ACCOUNTS_FILE, `${JSON.stringify(existing, null, 2)}\n`);
    return { created: false, added: missing };
  }
  const accounts = {};
  for (const u of USERS) {
    const meta = ACCOUNT_ROLES[u];
    accounts[u] = {
      username: u,
      email: `${u}@moku.local`,
      password: strongPassword(),
      role: meta.role,
      admin: meta.admin,
    };
  }
  writeFileAtomic(ACCOUNTS_FILE, `${JSON.stringify(accounts, null, 2)}\n`);
  return { created: true, added: USERS };
}

function ensureTokensFile() {
  if (!fs.existsSync(TOKENS_FILE)) writeFileAtomic(TOKENS_FILE, '{}\n');
}

function giteaSecret(kind) {
  const r = spawnSync(BIN_PATH, ['generate', 'secret', kind], {
    env: { ...process.env, GITEA_WORK_DIR: FORGE_DIR },
    encoding: 'utf8',
    timeout: 30000,
  });
  const out = String(r.stdout || '').trim().split(/\r?\n/).pop()?.trim();
  if (r.status !== 0 || !out) {
    throw new Error(`gitea generate secret ${kind} 失败（exit=${r.status}）：${(r.stderr || '').trim().slice(0, 400)}`);
  }
  return out;
}

function appIniText() {
  const p = (s) => path.join(FORGE_DIR, s);
  return [
    '# 墨库同僚仓（Moku Forge）运行配置 —— 由 tools/eco/forge/bootstrap-config.mjs 生成',
    '# 本文件含密钥，仅存本机 .moku/forge/custom/conf/，永不入 Git、永不上报。',
    'APP_NAME = 墨库同僚仓',
    `WORK_PATH = ${FORGE_DIR}`,
    'RUN_USER = nuomu',
    'RUN_MODE = prod',
    '',
    '[repository]',
    `ROOT = ${p('data\\gitea-repositories')}`,
    'DEFAULT_BRANCH = main',
    'FORCE_PRIVATE = false',
    'DISABLE_HTTP_GIT = false',
    'ENABLE_PUSH_CREATE_USER = false',
    'ENABLE_PUSH_CREATE_ORG = false',
    'DEFAULT_PRIVATE = private',
    '',
    '[server]',
    'PROTOCOL = http',
    'DOMAIN = 127.0.0.1',
    'HTTP_ADDR = 127.0.0.1',
    'HTTP_PORT = 3300',
    'ROOT_URL = http://127.0.0.1:3300/',
    'LOCAL_ROOT_URL = http://127.0.0.1:3300/',
    'DISABLE_SSH = true',
    'START_SSH_SERVER = false',
    'LFS_START_SERVER = false',
    `APP_DATA_PATH = ${p('data')}`,
    'ENABLE_GZIP = true',
    'LANDING_PAGE = home',
    'REDIRECT_OTHER_PORT = false',
    '',
    '[database]',
    'DB_TYPE = sqlite3',
    `PATH = ${p('data\\gitea.db')}`,
    'LOG_SQL = false',
    '',
    '[security]',
    'INSTALL_LOCK = true',
    `SECRET_KEY = ${giteaSecret('SECRET_KEY')}`,
    `INTERNAL_TOKEN = ${giteaSecret('INTERNAL_TOKEN')}`,
    'MIN_PASSWORD_LENGTH = 12',
    'PASSWORD_COMPLEXITY = lower,upper,digit,symbol',
    '',
    '[service]',
    'DISABLE_REGISTRATION = true',
    'ALLOW_ONLY_EXTERNAL_REGISTRATION = false',
    'ALLOW_ONLY_INTERNAL_REGISTRATION = false',
    'REGISTER_EMAIL_CONFIRM = false',
    'ENABLE_NOTIFY_MAIL = false',
    'REQUIRE_SIGNIN_VIEW = false',
    'DEFAULT_ALLOW_CREATE_ORGANIZATION = false',
    'DEFAULT_USER_IS_RESTRICTED = false',
    '',
    '[openid]',
    'ENABLE_OPENID_SIGNIN = false',
    'ENABLE_OPENID_SIGNUP = false',
    '',
    '[oauth2]',
    'ENABLED = true',
    `JWT_SECRET = ${giteaSecret('JWT_SECRET')}`,
    '',
    '[mailer]',
    'ENABLED = false',
    '',
    '[picture]',
    `AVATAR_UPLOAD_PATH = ${p('data\\avatars')}`,
    '',
    '[attachment]',
    'ENABLED = true',
    `PATH = ${p('data\\attachments')}`,
    '',
    '[log]',
    'MODE = file',
    'LEVEL = Info',
    `ROOT_PATH = ${p('log')}`,
    '',
    '[cron.update_checker]',
    'ENABLED = false',
    '',
    '[actions]',
    'ENABLED = false',
    '',
    '[federation]',
    'ENABLED = false',
    '',
    '[indexer]',
    'REPO_INDEXER_ENABLED = false',
    'ISSUE_INDEXER_TYPE = bleve',
    '',
  ].join('\n');
}

function ensureAppIni() {
  if (fs.existsSync(APP_INI)) return { created: false };
  const text = appIniText();
  writeFileAtomic(APP_INI, text);
  return { created: true };
}

function currentUserSid() {
  const r = spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' });
  const m = /"(S-1-[0-9-]+)"/.exec(String(r.stdout || ''));
  return m ? m[1] : null;
}

/** 收紧 ACL：去掉继承，仅当前用户完全控制。失败只警告（不阻断，不删数据）。 */
function tightenAcl() {
  const sid = currentUserSid();
  if (!sid) return { tightened: false, reason: 'cannot resolve current user SID' };
  const targets = [
    { path: SECRETS_DIR, grant: `*${sid}:(OI)(CI)F` },
    { path: APP_INI, grant: `*${sid}:F` },
  ];
  const results = [];
  for (const target of targets) {
    const r = spawnSync('icacls', [target.path, '/inheritance:r', '/grant:r', target.grant], { encoding: 'utf8' });
    results.push({ target: path.relative(WORKSPACE, target.path), ok: r.status === 0 });
  }
  tightenDataDirs(sid);
  return { tightened: results.every((r) => r.ok), results };
}

function tightenDataDirs(sid) {
  // gitea.db 存有口令哈希与 token 哈希，一并收紧（仅当前用户）。
  for (const name of ['data', 'run']) {
    const dir = path.join(FORGE_DIR, name);
    if (fs.existsSync(dir)) spawnSync('icacls', [dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], { encoding: 'utf8' });
  }
}

export function bootstrap() {
  ensureDirs();
  const accounts = ensureAccounts();
  ensureTokensFile();
  const ini = ensureAppIni();
  const acl = tightenAcl();
  return { accounts, ini, acl };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const r = bootstrap();
    console.log(JSON.stringify({
      ok: true,
      accounts: r.accounts.created ? 'created(9)' : (r.accounts.added.length ? `added(${r.accounts.added.join(',')})` : 'kept'),
      appIni: r.ini.created ? 'created' : 'kept',
      acl: r.acl.tightened ? 'tightened' : 'warning',
    }));
  } catch (e) {
    console.error(`[bootstrap-config] 失败：${e.message}`);
    process.exit(1);
  }
}
