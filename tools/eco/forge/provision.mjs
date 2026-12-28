#!/usr/bin/env node
/**
 * 墨库同僚仓（Moku Forge）· 幂等供给脚本
 *
 * 前置：deploy.ps1 已下载校验 exe、bootstrap-config.mjs 已生成 app.ini、Gitea 已在本机 3300 运行。
 * 本脚本只经官方 REST API（+ 首次用官方 CLI 建管理员）+ git 推送，收敛到目标状态：
 *   账号（nuomu/lead/7 位同僚）→ PAT（存 .moku/secrets/forge-tokens.json）
 *   → 组织 moku + owners/maintainers/contributors 团队
 *   → 仓库 moku/ecosystem、moku/workbench（首推本地 main）+ 本地 remote `moku`
 *   → 每位同僚的私有个人仓库 <id>/space（本人 token 初始化 README）
 *   → main 分支保护（禁直推、需 1 批准、拒审阻断、仅所有者合并、禁强推、过期批准作废）
 *   → .moku/forge/FORGE.json 契约
 *
 * 秘密只在内存与 .moku/secrets/ 中流转，输出永不打印密码/PAT。
 * 用法：node ecosystem/tools/eco/forge/provision.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  WORKSPACE, FORGE_DIR, SECRETS_DIR, WELCOME_DIR, ACCOUNTS_FILE, TOKENS_FILE,
  BIN_PATH, APP_INI, FORGE_URL, FORGE_PORT, ORG, OWNERS, ADMIN, MAINTAINERS,
  CONTRIBUTORS, USERS, ACCOUNT_ROLES, GITEA_VERSION,
} from './bootstrap-config.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = `${FORGE_URL}/api/v1`;
const SPACE_USERS = ['lead', ...MAINTAINERS, ...CONTRIBUTORS];
const TEAM_MAINTAINERS = [...MAINTAINERS, 'lead'];
const AGENT_SCOPES = ['write:repository', 'write:organization', 'read:organization', 'read:user', 'write:user', 'read:issue', 'write:issue'];
const ADMIN_SCOPES = ['all'];
const PROTECTION_WHITELIST = ['nuomu', 'lead', ...MAINTAINERS];
const REPO_ECOSYSTEM = `${ORG}/ecosystem`;
const REPO_WORKBENCH = `${ORG}/workbench`;
const EXPECTED_URLS = {
  [REPO_ECOSYSTEM]: 'http://127.0.0.1:3300/moku/ecosystem.git',
  [REPO_WORKBENCH]: 'http://127.0.0.1:3300/moku/workbench.git',
};

class ApiError extends Error {
  constructor(method, pathname, status, message) {
    super(`${method} ${pathname} → HTTP ${status}：${message}`);
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeJsonAtomic(file, value, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode });
  fs.renameSync(tmp, file);
}

function bodyMessage(data, status) {
  if (data && typeof data === 'object') {
    return String(data.message || data.error || data.url || JSON.stringify(data)).slice(0, 400);
  }
  return String(data || '').slice(0, 300) || `HTTP ${status}`;
}

/** 调 Gitea REST API：网络错误/5xx 最多重试 1 次，其余立刻失败。 */
async function api(method, pathname, { token, basic, body, ok = [200, 201, 204], timeoutMs = 30000 } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (basic) headers.Authorization = `Basic ${Buffer.from(`${basic.username}:${basic.password}`, 'utf8').toString('base64')}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let res;
    let text;
    try {
      res = await fetch(`${API}${pathname}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await res.text();
    } catch (e) {
      lastErr = new Error(`${method} ${pathname} 网络失败：${e.message}`);
      if (attempt === 0) { await sleep(500); continue; }
      throw lastErr;
    }
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = text; } }
    if (ok.includes(res.status)) return { status: res.status, data };
    if (res.status >= 500 && attempt === 0) { lastErr = new ApiError(method, pathname, res.status, bodyMessage(data, res.status)); await sleep(500); continue; }
    throw new ApiError(method, pathname, res.status, bodyMessage(data, res.status));
  }
  throw lastErr;
}

function giteaCli(args) {
  const home = path.join(FORGE_DIR, 'data', 'home');
  fs.mkdirSync(home, { recursive: true });
  return spawnSync(BIN_PATH, ['--config', APP_INI, ...args], {
    env: { ...process.env, GITEA_WORK_DIR: FORGE_DIR, USERPROFILE: home, HOME: home },
    encoding: 'utf8',
    timeout: 60000,
    maxBuffer: 16 * 1024 * 1024,
  });
}

function git(repoDir, args, extraEnv = {}, timeout = 180000) {
  return spawnSync('git', ['-C', repoDir, ...args], {
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', ...extraEnv },
    encoding: 'utf8',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function gitAuthEnv(username, token) {
  const basic = Buffer.from(`${username}:${token}`, 'utf8').toString('base64');
  return {
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'http.extraHeader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}`,
  };
}

/** 直接执行的 CLI 报错文本，确保不含密码。 */
function cliErrText(r, secret) {
  let t = `${r.stderr || ''}\n${r.stdout || ''}`.trim();
  if (secret) t = t.split(secret).join('***');
  return t.replace(/\s+/g, ' ').slice(0, 500);
}

const summary = {
  users: {}, tokens: {}, org: null, teams: {}, repos: {}, remotes: {}, pushes: {},
  spaces: {}, protection: {}, forgeJson: null, warnings: [],
};

async function verifyToken(token, login) {
  if (!token) return false;
  try {
    const me = await api('GET', '/user', { token, ok: [200] });
    return me.data?.login === login;
  } catch { return false; }
}

async function createTokenViaBasic(login, password, scopes, name) {
  const r = await api('POST', `/users/${encodeURIComponent(login)}/tokens`, {
    basic: { username: login, password },
    body: { name, scopes },
    ok: [201],
  });
  const t = r.data?.sha1 || r.data?.token;
  if (!t) throw new Error(`为 ${login} 签发 PAT 的响应中缺少 token 字段`);
  return t;
}

async function createTokenViaAdmin(adminToken, login, scopes, name) {
  const r = await api('POST', `/users/${encodeURIComponent(login)}/tokens`, {
    token: adminToken,
    body: { name, scopes },
    ok: [201],
  });
  const t = r.data?.sha1 || r.data?.token;
  if (!t) throw new Error(`管理员为 ${login} 代签 PAT 的响应中缺少 token 字段`);
  return t;
}

async function ensureAdminAndAccounts(accounts, tokens) {
  // 1) 站点管理员 nuomu（首个用户走官方 CLI；已存在则跳过）
  const accN = accounts[ADMIN];
  const lookup = await api('GET', `/users/${encodeURIComponent(ADMIN)}`, { ok: [200, 404] });
  if (lookup.status === 404) {
    let r = giteaCli(['admin', 'user', 'create', '--username', ADMIN, '--password', accN.password,
      '--email', accN.email, '--admin', '--must-change-password=false', '--fullname', '墨库所有者（人类）']);
    if (r.status !== 0) {
      r = giteaCli(['admin', 'user', 'create', '--username', ADMIN, '--password', accN.password,
        '--email', accN.email, '--admin', '--must-change-password=false', '--fullname', '墨库所有者（人类）']);
    }
    if (r.status !== 0) throw new Error(`创建管理员 ${ADMIN} 失败：${cliErrText(r, accN.password)}`);
    summary.users[ADMIN] = 'created';
  } else summary.users[ADMIN] = 'kept';

  // 2) nuomu 的 PAT（all：站点管理员运维 + eco admit 等管理接口）
  if (!(await verifyToken(tokens[ADMIN], ADMIN))) {
    tokens[ADMIN] = await createTokenViaBasic(ADMIN, accN.password, ADMIN_SCOPES, `moku-admin-${Date.now()}`);
    writeJsonAtomic(TOKENS_FILE, tokens);
    summary.tokens[ADMIN] = 'created';
  } else summary.tokens[ADMIN] = 'kept';
  const adminToken = tokens[ADMIN];

  // 3) 其余账号：先 admin API 建号，再各自签发 PAT
  for (const login of USERS) {
    if (login === ADMIN) continue;
    const acc = accounts[login];
    if (!acc?.password) throw new Error(`accounts 文件缺少 ${login} 的密码`);
    if (login !== ADMIN) {
      const u = await api('GET', `/users/${encodeURIComponent(login)}`, { token: adminToken, ok: [200, 404] });
      if (u.status === 404) {
        await api('POST', '/admin/users', {
          token: adminToken,
          body: {
            username: login, email: acc.email || `${login}@moku.local`, password: acc.password,
            login_name: login, must_change_password: false, send_notify: false, source_id: 0,
            visibility: 'public', full_name: login,
          },
          ok: [201],
        });
        summary.users[login] = 'created';
      } else summary.users[login] = 'kept';
    }
    if (await verifyToken(tokens[login], login)) {
      summary.tokens[login] = 'kept';
      continue;
    }
    const scopes = login === ADMIN ? ADMIN_SCOPES : AGENT_SCOPES;
    let tok;
    try {
      tok = await createTokenViaBasic(login, acc.password, scopes, `moku-forge-${Date.now()}`);
    } catch (e) {
      // 本地密码与服务器不一致时，用管理员代签（Gitea 支持管理员为他人建 PAT）
      if (![401, 403].includes(e.status)) throw e;
      summary.warnings.push(`${login}: 本地保存的密码不能用于签发 PAT，改由管理员代签`);
      tok = await createTokenViaAdmin(adminToken, login, scopes, `moku-forge-${Date.now()}`);
    }
    tokens[login] = tok;
    writeJsonAtomic(TOKENS_FILE, tokens);
    summary.tokens[login] = 'created';
  }
  return adminToken;
}

async function ensureOrgAndTeams(adminToken) {
  const org = await api('GET', `/orgs/${ORG}`, { token: adminToken, ok: [200, 404] });
  if (org.status === 404) {
    await api('POST', '/orgs', {
      token: adminToken,
      body: { username: ORG, full_name: '墨库', description: '墨库生态 · 同僚公地组织', visibility: 'public' },
      ok: [201],
    });
    summary.org = 'created';
  } else summary.org = 'kept';

  let teams = (await api('GET', `/orgs/${ORG}/teams?limit=50&page=1`, { token: adminToken, ok: [200] })).data;
  if (!Array.isArray(teams)) teams = [];
  const findTeam = (name) => teams.find((t) => String(t.name || '').toLowerCase() === name);

  const desiredTeams = {
    maintainers: {
      description: '同僚仓维护者：可写、可评审；公地 main 仍由所有者合并',
      permission: 'write',
      includes_all_repositories: true,
      can_create_org_repo: false,
      units: ['repo.code', 'repo.issues', 'repo.pulls', 'repo.releases', 'repo.wiki', 'repo.projects'],
    },
    contributors: {
      description: '同僚贡献者：可读、fork、提 PR',
      permission: 'read',
      includes_all_repositories: true,
      can_create_org_repo: false,
      units: ['repo.code', 'repo.issues', 'repo.pulls'],
    },
  };

  for (const [name, want] of Object.entries(desiredTeams)) {
    let team = findTeam(name);
    if (!team) {
      const r = await api('POST', `/orgs/${ORG}/teams`, {
        token: adminToken,
        body: { name, ...want },
        ok: [201],
      });
      team = r.data;
      summary.teams[name] = 'created';
    } else {
      const currentUnits = Array.isArray(team.units) ? team.units : [];
      const unitsOk = want.units.every((u) => currentUnits.includes(u));
      const drifted = team.permission !== want.permission
        || Boolean(team.includes_all_repositories) !== want.includes_all_repositories
        || !unitsOk;
      if (drifted) {
        const r = await api('PATCH', `/teams/${team.id}`, {
          token: adminToken,
          body: { name: team.name || name, ...want },
          ok: [200],
        });
        team = r.data;
        summary.teams[name] = 'updated';
      } else summary.teams[name] = 'kept';
    }
    if (!team?.id) throw new Error(`团队 ${name} 创建/查询返回缺少 id`);
  }

  // 重新拉取团队列表以获得 id（创建后的列表可能包含新团队）
  teams = (await api('GET', `/orgs/${ORG}/teams?limit=50&page=1`, { token: adminToken, ok: [200] })).data;
  const teamByName = (name) => teams.find((t) => String(t.name || '').toLowerCase() === name);
  const ownersTeam = teamByName('owners') || teams.find((t) => t.permission === 'owner');
  if (!ownersTeam) throw new Error('找不到 moku 的 Owners 团队');
  summary.teams.owners = { id: ownersTeam.id };
  summary.teams.maintainersId = teamByName('maintainers')?.id;
  summary.teams.contributorsId = teamByName('contributors')?.id;

  const memberships = [
    [ownersTeam.id, OWNERS, 'owners'],
    [teamByName('maintainers').id, TEAM_MAINTAINERS, 'maintainers'],
    [teamByName('contributors').id, CONTRIBUTORS, 'contributors'],
  ];
  for (const [teamId, logins, label] of memberships) {
    const current = (await api('GET', `/teams/${teamId}/members?limit=100&page=1`, { token: adminToken, ok: [200] })).data;
    const have = new Set((Array.isArray(current) ? current : []).map((u) => u.login));
    const added = [];
    for (const login of logins) {
      if (have.has(login)) continue;
      await api('PUT', `/teams/${teamId}/members/${encodeURIComponent(login)}`, { token: adminToken, ok: [204, 200] });
      added.push(login);
    }
    // 校验
    const after = (await api('GET', `/teams/${teamId}/members?limit=100&page=1`, { token: adminToken, ok: [200] })).data;
    const afterSet = new Set((Array.isArray(after) ? after : []).map((u) => u.login));
    const missing = logins.filter((l) => !afterSet.has(l));
    if (missing.length) throw new Error(`团队 ${label} 校验失败，缺少成员：${missing.join(', ')}`);
    summary.teams[`${label}Members`] = added.length ? `added:${added.join(',')}` : 'kept';
  }
}

async function ensureRepo(adminToken, name, description) {
  const full = `${ORG}/${name}`;
  const r = await api('GET', `/repos/${full}`, { token: adminToken, ok: [200, 404] });
  if (r.status === 404) {
    await api('POST', `/orgs/${ORG}/repos`, {
      token: adminToken,
      body: { name, private: false, auto_init: false, default_branch: 'main', description },
      ok: [201],
    });
    summary.repos[name] = 'created';
  } else {
    if (r.data?.default_branch && r.data.default_branch !== 'main') {
      summary.warnings.push(`${full} 的 default_branch 是 ${r.data.default_branch}，不是 main`);
    }
    summary.repos[name] = 'kept';
  }
}

function ensureRemote(repoDir, remoteName, url) {
  const get = git(repoDir, ['remote', 'get-url', remoteName]);
  if (get.status !== 0) {
    const add = git(repoDir, ['remote', 'add', remoteName, url]);
    if (add.status !== 0) throw new Error(`git remote add ${remoteName} 失败：${cliErrText(add)}`);
    return 'added';
  }
  const current = get.stdout.trim();
  if (current !== url) {
    const set = git(repoDir, ['remote', 'set-url', remoteName, url]);
    if (set.status !== 0) throw new Error(`git remote set-url ${remoteName} 失败：${cliErrText(set)}`);
    return `updated(from ${current.replace(/\/\/[^@/]+@/, '//***@')})`;
  }
  return 'kept';
}

async function ensureInitialPush(adminToken, repoDir, name, branch, login, token) {
  const full = `${ORG}/${name}`;
  const local = git(repoDir, ['rev-parse', '--verify', `refs/heads/${branch}`]);
  if (local.status !== 0) throw new Error(`本地 ${repoDir} 没有分支 ${branch}`);
  const localSha = local.stdout.trim();
  const branches = (await api('GET', `/repos/${full}/branches?limit=50&page=1`, { token: adminToken, ok: [200] })).data;
  const has = Array.isArray(branches) && branches.some((b) => b.name === branch);
  if (has) {
    summary.pushes[name] = 'kept(remote main already exists)';
    return;
  }
  const push = git(repoDir, ['push', 'moku', `${branch}:refs/heads/${branch}`], gitAuthEnv(login, token), 300000);
  if (push.status !== 0) throw new Error(`推送 ${full} 的 ${branch} 失败：${cliErrText(push)}`);
  const b = await api('GET', `/repos/${full}/branches/${branch}`, { token: adminToken, ok: [200] });
  const remoteSha = b.data?.commit?.id;
  if (remoteSha !== localSha) throw new Error(`${full} 推送后远端 sha(${remoteSha}) 与本地(${localSha}) 不一致`);
  summary.pushes[name] = `pushed:${localSha.slice(0, 12)}`;
}

function renderTemplate(tpl, vars) {
  return tpl
    .replace(/\{\{\s*(id|agentId)\s*\}\}/g, vars.id)
    .replace(/\{\{\s*name\s*\}\}/g, vars.name)
    .replace(/\{\{\s*role\s*\}\}/g, vars.role);
}

async function ensureSpaces(tokens) {
  const tplPath = path.join(HERE, 'templates', 'space-README.md');
  const tpl = fs.readFileSync(tplPath, 'utf8');
  const MARKER = 'moku-forge:space-readme';
  for (const id of SPACE_USERS) {
    const token = tokens[id];
    if (!token) throw new Error(`缺少 ${id} 的 PAT，无法初始化个人仓库`);
    const auth = { token, ok: [200, 201, 204, 404] };
    const role = ACCOUNT_ROLES[id]?.role || 'collaborator';
    const readme = renderTemplate(tpl, { id, name: id, role });
    const existing = await api('GET', `/repos/${encodeURIComponent(id)}/space`, { token, ok: [200, 404] });
    let created = false;
    if (existing.status === 404) {
      await api('POST', '/user/repos', {
        token,
        body: { name: 'space', private: true, auto_init: true, default_branch: 'main', description: `${id} 的个人自由仓库` },
        ok: [201],
      });
      created = true;
    } else if (existing.data?.private !== true) {
      await api('PATCH', `/repos/${encodeURIComponent(id)}/space`, { token, body: { private: true }, ok: [200] });
      summary.warnings.push(`${id}/space 原本不是 private，已改回 private`);
    }
    // README
    const cur = await api('GET', `/repos/${encodeURIComponent(id)}/space/contents/README.md?ref=main`, auth);
    let readmeAction;
    if (cur.status === 404) {
      await api('POST', `/repos/${encodeURIComponent(id)}/space/contents/README.md`, {
        token,
        body: { content: Buffer.from(readme, 'utf8').toString('base64'), message: 'docs: 初始化个人仓库 README', branch: 'main' },
        ok: [201],
      });
      readmeAction = 'README created';
    } else {
      const currentText = Buffer.from(String(cur.data?.content || '').replace(/\n/g, ''), 'base64').toString('utf8');
      if (currentText === readme) readmeAction = 'README kept';
      else if (created || !currentText.includes(MARKER)) {
        // 新建仓库里是 Gitea 自动生成的占位 README，或旧版无标记模板 → 用模板覆盖；
        // 已有本人自定义内容（无标记）绝不覆盖。
        if (created) {
          await api('PUT', `/repos/${encodeURIComponent(id)}/space/contents/README.md`, {
            token,
            body: { content: Buffer.from(readme, 'utf8').toString('base64'), message: 'docs: 初始化个人仓库 README', sha: cur.data.sha, branch: 'main' },
            ok: [200],
          });
          readmeAction = 'README initialized';
        } else {
          readmeAction = 'custom README kept';
          summary.warnings.push(`${id}/space 的 README 已被自定义，保留未覆盖`);
        }
      } else {
        await api('PUT', `/repos/${encodeURIComponent(id)}/space/contents/README.md`, {
          token,
          body: { content: Buffer.from(readme, 'utf8').toString('base64'), message: 'docs: 更新个人仓库 README 模板', sha: cur.data.sha, branch: 'main' },
          ok: [200],
        });
        readmeAction = 'README refreshed';
      }
    }
    summary.spaces[id] = `${created ? 'created' : 'kept'}; ${readmeAction}`;
  }
}

function protectionDesired() {
  return {
    enable_push: false,
    enable_push_whitelist: false,
    push_whitelist_usernames: [],
    push_whitelist_teams: [],
    push_whitelist_deploy_keys: false,
    enable_force_push: false,
    enable_force_push_allowlist: false,
    force_push_allowlist_usernames: [],
    force_push_allowlist_teams: [],
    force_push_allowlist_deploy_keys: false,
    enable_merge_whitelist: true,
    merge_whitelist_usernames: OWNERS,
    merge_whitelist_teams: [],
    required_approvals: 1,
    enable_approvals_whitelist: true,
    approvals_whitelist_username: PROTECTION_WHITELIST,
    approvals_whitelist_teams: [],
    block_on_rejected_reviews: true,
    dismiss_stale_approvals: true,
    ignore_stale_approvals: false,
    block_on_official_review_requests: false,
    block_on_codeowner_reviews: false,
    block_on_outdated_branch: false,
    block_admin_merge_override: true,
    enable_bypass_allowlist: false,
    bypass_allowlist_usernames: [],
    bypass_allowlist_teams: [],
    enable_status_check: false,
    status_check_contexts: [],
    require_signed_commits: false,
    protected_file_patterns: '',
    unprotected_file_patterns: '',
  };
}

async function ensureProtection(adminToken, repoName) {
  const full = `${ORG}/${repoName}`;
  const desired = protectionDesired();
  const list = (await api('GET', `/repos/${full}/branch_protections`, { token: adminToken, ok: [200] })).data;
  const existing = Array.isArray(list) ? list.find((p) => p.branch_name === 'main' || p.rule_name === 'main') : null;
  let action;
  if (!existing) {
    await api('POST', `/repos/${full}/branch_protections`, {
      token: adminToken,
      body: { branch_name: 'main', ...desired },
      ok: [201],
    });
    action = 'created';
  } else {
    await api('PATCH', `/repos/${full}/branch_protections/main`, {
      token: adminToken,
      body: { ...desired },
      ok: [200],
    });
    action = 'updated';
  }
  const got = (await api('GET', `/repos/${full}/branch_protections/main`, { token: adminToken, ok: [200] })).data;
  const mismatches = [];
  for (const k of ['enable_push', 'enable_force_push', 'enable_merge_whitelist', 'required_approvals', 'enable_approvals_whitelist', 'block_on_rejected_reviews', 'dismiss_stale_approvals', 'block_admin_merge_override']) {
    if (got[k] !== desired[k]) mismatches.push(`${k}: got ${JSON.stringify(got[k])} want ${JSON.stringify(desired[k])}`);
  }
  for (const k of ['merge_whitelist_usernames', 'approvals_whitelist_username']) {
    const g = Array.isArray(got[k]) ? [...got[k]].sort() : got[k];
    const w = [...desired[k]].sort();
    if (JSON.stringify(g) !== JSON.stringify(w)) mismatches.push(`${k}: got ${JSON.stringify(got[k])} want ${JSON.stringify(desired[k])}`);
  }
  if (mismatches.length) throw new Error(`${full} 分支保护校验不通过：${mismatches.join('；')}`);
  summary.protection[repoName] = { action, ...pickProtection(got) };
  return got;
}

function pickProtection(p) {
  return {
    branch_name: p.branch_name,
    enable_push: p.enable_push,
    enable_force_push: p.enable_force_push,
    enable_merge_whitelist: p.enable_merge_whitelist,
    merge_whitelist_usernames: p.merge_whitelist_usernames,
    required_approvals: p.required_approvals,
    enable_approvals_whitelist: p.enable_approvals_whitelist,
    approvals_whitelist_username: p.approvals_whitelist_username,
    block_on_rejected_reviews: p.block_on_rejected_reviews,
    dismiss_stale_approvals: p.dismiss_stale_approvals,
    block_admin_merge_override: p.block_admin_merge_override,
  };
}

async function main() {
  // 0) 健康检查
  let health;
  try {
    health = await api('GET', '/version', { ok: [200], timeoutMs: 5000 });
  } catch (e) {
    throw new Error(`Gitea 未就绪（${FORGE_URL}）：${e.message}。请先运行 deploy.ps1 或 start.ps1。`);
  }
  console.log(`[provision] Gitea ${health.data?.version} 健康检查通过（${FORGE_URL}）`);
  if (health.data?.version !== GITEA_VERSION) summary.warnings.push(`实例版本 ${health.data?.version} 与预期 ${GITEA_VERSION} 不同`);

  const accounts = readJson(ACCOUNTS_FILE, null);
  if (!accounts) throw new Error(`缺少 ${ACCOUNTS_FILE}，请先运行 bootstrap-config.mjs`);
  const tokens = readJson(TOKENS_FILE, {});
  if (!tokens || typeof tokens !== 'object' || Array.isArray(tokens)) throw new Error(`${TOKENS_FILE} 不是 JSON 对象`);
  for (const u of USERS) if (!accounts[u]?.password) throw new Error(`accounts 缺少 ${u}`);

  // 1) 账号 + PAT
  const adminToken = await ensureAdminAndAccounts(accounts, tokens);

  // 2) 组织与团队
  await ensureOrgAndTeams(adminToken);

  // 3) 仓库 + remote + 首推
  await ensureRepo(adminToken, 'ecosystem', '墨库生态公地：宪章、CLI、登记、模板');
  await ensureRepo(adminToken, 'workbench', '本机工程公地：白名单跟踪的工程代码');
  const ecoDir = path.join(WORKSPACE, 'ecosystem');
  summary.remotes.ecosystem = ensureRemote(ecoDir, 'moku', EXPECTED_URLS[REPO_ECOSYSTEM]);
  summary.remotes.workbench = ensureRemote(WORKSPACE, 'moku', EXPECTED_URLS[REPO_WORKBENCH]);
  await ensureInitialPush(adminToken, ecoDir, 'ecosystem', 'main', ADMIN, adminToken);
  await ensureInitialPush(adminToken, WORKSPACE, 'workbench', 'main', ADMIN, adminToken);
  const origin = git(ecoDir, ['remote', 'get-url', 'origin']);
  summary.warnings.push(...(origin.status === 0 ? [] : ['ecosystem 仓库没有 origin 远端（应在 GitHub）']));
  // 确认没有设置默认 push 到 moku
  const pushDefault = git(WORKSPACE, ['config', '--get', 'remote.pushDefault']);
  const branchPushRemote = git(WORKSPACE, ['config', '--get', 'branch.main.pushRemote']);
  summary.pushDefaults = {
    'remotes': 'untouched',
    rootPushDefault: pushDefault.status === 0 ? pushDefault.stdout.trim() : '(unset)',
    rootBranchPushRemote: branchPushRemote.status === 0 ? branchPushRemote.stdout.trim() : '(unset)',
  };
  if (summary.pushDefaults.rootPushDefault === 'moku' || summary.pushDefaults.rootBranchPushRemote === 'moku') {
    throw new Error('根仓库被设置了默认 push 到 moku，请检查 git 配置');
  }

  // 4) 个人仓库
  await ensureSpaces(tokens);

  // 5) 分支保护
  await ensureProtection(adminToken, 'ecosystem');
  await ensureProtection(adminToken, 'workbench');

  // 6) FORGE.json 契约（绝不含 token/密码）
  const forgeJson = {
    version: GITEA_VERSION,
    url: FORGE_URL,
    org: ORG,
    repos: { ecosystem: REPO_ECOSYSTEM, workbench: REPO_WORKBENCH },
    owners: OWNERS,
    admin: ADMIN,
    maintainers: TEAM_MAINTAINERS,
    contributors: CONTRIBUTORS,
    users: USERS,
    tokensFile: TOKENS_FILE,
    accountsFile: ACCOUNTS_FILE,
    welcomeDir: WELCOME_DIR,
  };
  writeJsonAtomic(path.join(FORGE_DIR, 'FORGE.json'), forgeJson, 0o644);
  summary.forgeJson = path.join(FORGE_DIR, 'FORGE.json');

  summary.accountsFile = ACCOUNTS_FILE;
  summary.tokensFile = TOKENS_FILE;
  summary.welcomeDir = WELCOME_DIR;
  summary.welcomeNote = 'welcomeDir 已建；欢迎包由 eco admit / eco 身份层按需写入，本脚本不复制秘密';
  summary.ok = true;
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => {
  console.error(`[provision] 失败：${e.message || e}`);
  process.exit(1);
});
