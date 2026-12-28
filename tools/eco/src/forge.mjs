/**
 * Moku Forge（Gitea）REST 客户端。
 * 只发请求与做响应归一化；权限/业务判断在 commands 里。
 */
import { requestJson, ApiError } from './http.mjs';
import { forgeCloneUrl, forgeWebUrl } from './config.mjs';
import { registerSecret } from './util.mjs';

function enc(s) {
  return encodeURIComponent(String(s));
}

function userLogin(u) {
  return u?.login || u?.username || u?.user_name || '';
}

/** 归一化 Gitea PR 对象（兼容 fork PR 的 head.label / head.repo）。 */
export function normalizePull(pr) {
  if (!pr || typeof pr !== 'object') return null;
  const head = pr.head || {};
  const base = pr.base || {};
  const headOwner = head.repo?.owner?.username || head.repo?.owner?.login || head.repo_owner || '';
  const headRepoName = head.repo?.name || '';
  return {
    number: pr.number ?? pr.index ?? null,
    title: pr.title || '',
    state: pr.state || '',
    merged: Boolean(pr.merged),
    mergeable: pr.mergeable,
    hasMerged: Boolean(pr.has_merged) || Boolean(pr.merged),
    body: pr.body || '',
    author: userLogin(pr.user) || pr.poster?.login || '',
    head: {
      ref: head.ref || pr.head_branch || '',
      sha: head.sha || pr.head_sha || '',
      label: head.label || pr.head_label || (headOwner && head.ref ? `${headOwner}:${head.ref}` : (head.ref || '')),
      owner: headOwner,
      repo: headRepoName,
    },
    base: {
      ref: base.ref || pr.base_branch || '',
      sha: base.sha || pr.base_sha || '',
    },
    html_url: pr.html_url || pr.url || '',
    created_at: pr.created_at || '',
    updated_at: pr.updated_at || '',
    raw: pr,
  };
}

export function prHeadMatches(pr, owner, branch) {
  const p = pr.head ? pr : normalizePull(pr);
  if (!p || !p.head || p.head.ref !== branch) return false;
  if (p.head.label) {
    const prefix = p.head.label.split(':')[0];
    if (prefix && prefix === owner) return true;
  }
  if (p.head.owner && p.head.owner === owner) return true;
  // 某些 Gitea 版本 head.label 是 "owner:branch"，owner 用不同大小写
  return String(p.head.label || '').toLowerCase() === `${owner}:${branch}`.toLowerCase();
}

export class ForgeClient {
  constructor(cfg) {
    this.cfg = cfg;
    this.base = cfg.forgeUrl;
  }

  url(pathname) {
    return `${this.base}/api/v1${pathname}`;
  }

  authOf(auth) {
    if (!auth) return null;
    if (auth.kind === 'bearer') registerSecret(auth.token);
    if (auth.kind === 'basic') registerSecret(auth.password);
    return auth;
  }

  async req(method, pathname, { auth, body, timeoutMs = 15000, expectEmpty = false } = {}) {
    registerSecret(auth?.token);
    registerSecret(auth?.password);
    // Gitea 28.5 在 Windows/MSYS 下偶发 500（NtCreateDirectoryObject）；仅对幂等/可安全重试的请求重试 1 次。
    // 创建用户、开 PR、创建评审、签发 token、建仓库等非幂等 POST 绝不自动重试。
    const retryable = method === 'GET' || method === 'HEAD' || method === 'PUT'
      || (method === 'POST' && /\/(merge|forks)$/.test(pathname));
    return requestJson(this.url(pathname), {
      method, auth: this.authOf(auth), body, timeoutMs, expectEmpty,
      retries: retryable ? 1 : 0,
    });
  }

  async version() {
    return this.req('GET', '/version', { timeoutMs: 5000 });
  }

  async healthz() {
    return requestJson(`${this.base}/api/healthz`, { timeoutMs: 5000 });
  }

  async getUserByToken(auth) {
    return this.req('GET', '/user', { auth });
  }

  async getUser(username, auth = null) {
    // 注意：Gitea 中 visibility=private 的用户对匿名 GET /users/{name} 返回 404，
    // 管理/续跑场景必须带管理员凭据查询，否则会把已存在用户误判为不存在（admit --resume 409）。
    return this.req('GET', `/users/${enc(username)}`, { auth });
  }

  async listMyRepos(auth) {
    const data = await this.req('GET', '/user/repos?limit=50&page=1', { auth });
    return Array.isArray(data) ? data : [];
  }

  async getRepo(owner, repo, auth) {
    return this.req('GET', `/repos/${enc(owner)}/${enc(repo)}`, { auth });
  }

  async createRepo(auth, body) {
    return this.req('POST', '/user/repos', { auth, body });
  }

  async forkRepo(owner, repo, auth) {
    return this.req('POST', `/repos/${enc(owner)}/${enc(repo)}/forks`, { auth, body: { name: repo } });
  }

  // ── 管理接口（Basic 管理员或 admin token）──────────────────────────────
  async adminCreateUser(admin, { username, email, password }) {
    return this.req('POST', '/admin/users', {
      auth: admin,
      body: {
        username, email, password,
        login_name: username,
        must_change_password: false,
        send_notify: false,
        source_id: 0,
        visibility: 'private',
      },
    });
  }

  async adminUpdateUser(admin, username, patch) {
    return this.req('PATCH', `/admin/users/${enc(username)}`, {
      auth: admin,
      body: { login_name: username, source_id: 0, must_change_password: false, ...patch },
    });
  }

  /**
   * 为指定用户签发 PAT（Gitea: POST /users/{username}/tokens，管理员可代签）。
   * 返回完整 token（只存在于内存/秘密文件）。
   */
  async createUserToken(admin, username, { name, scopes = ['write:repository', 'write:user', 'read:organization', 'write:organization'] }) {
    const data = await this.req('POST', `/users/${enc(username)}/tokens`, {
      auth: admin,
      body: { name, scopes },
    });
    const token = data?.sha1 || data?.token || data?.token_value || data?.access_token;
    if (!token || typeof token !== 'string') {
      throw new ApiError('签发 PAT 的响应里没有找到 token 字段（可能是 Gitea 版本差异；查看 /swagger.v1.json）', { status: 500, code: 'token_missing' });
    }
    registerSecret(token);
    return { token, raw: data };
  }

  async listOrgTeams(admin, org) {
    const data = await this.req('GET', `/orgs/${enc(org)}/teams?limit=50`, { auth: admin });
    return Array.isArray(data) ? data : [];
  }

  async addTeamMember(admin, teamId, username) {
    return this.req('PUT', `/teams/${enc(teamId)}/members/${enc(username)}`, { auth: admin, expectEmpty: true });
  }

  // ── 文件内容（模板 README）─────────────────────────────────────────────
  async getContents(auth, owner, repo, file, ref) {
    const q = ref ? `?ref=${enc(ref)}` : '';
    return this.req('GET', `/repos/${enc(owner)}/${enc(repo)}/contents/${enc(file)}${q}`, { auth });
  }

  async putContents(auth, owner, repo, file, { content, message, sha, branch }) {
    const body = { content: Buffer.from(content, 'utf8').toString('base64'), message, branch };
    if (sha) body.sha = sha;
    return this.req(sha ? 'PUT' : 'POST', `/repos/${enc(owner)}/${enc(repo)}/contents/${enc(file)}`, { auth, body });
  }

  // ── PR / 评审 / 合并 ─────────────────────────────────────────────────────
  async listPulls(owner, repo, { auth, state = 'open', limit = 50 } = {}) {
    const data = await this.req('GET', `/repos/${enc(owner)}/${enc(repo)}/pulls?state=${enc(state)}&limit=${limit}&page=1`, { auth });
    return (Array.isArray(data) ? data : []).map(normalizePull);
  }

  async getPull(owner, repo, number, auth) {
    const data = await this.req('GET', `/repos/${enc(owner)}/${enc(repo)}/pulls/${enc(number)}`, { auth });
    return normalizePull(data);
  }

  async getPullCommits(owner, repo, number, auth) {
    const data = await this.req('GET', `/repos/${enc(owner)}/${enc(repo)}/pulls/${enc(number)}/commits`, { auth });
    return Array.isArray(data) ? data : [];
  }

  async getPullReviews(owner, repo, number, auth) {
    const data = await this.req('GET', `/repos/${enc(owner)}/${enc(repo)}/pulls/${enc(number)}/reviews`, { auth });
    return Array.isArray(data) ? data : [];
  }

  async createPull(owner, repo, auth, { head, base, title, body }) {
    const data = await this.req('POST', `/repos/${enc(owner)}/${enc(repo)}/pulls`, { auth, body: { head, base, title, body } });
    return normalizePull(data);
  }

  async createReview(owner, repo, number, auth, { event, body, commit_id }) {
    const payload = { event, body };
    if (commit_id) payload.commit_id = commit_id;
    return this.req('POST', `/repos/${enc(owner)}/${enc(repo)}/pulls/${enc(number)}/reviews`, { auth, body: payload });
  }

  async mergePull(owner, repo, number, auth, { Do = 'merge', deleteBranch = false, headCommitId } = {}) {
    // 对齐 Gitea 28.5.0 swagger 的 MergePullRequestOption：字段名是小写 do
    const payload = { do: Do, delete_branch_after_merge: Boolean(deleteBranch) };
    if (headCommitId) payload.head_commit_id = headCommitId;
    // Gitea 28.5.0 的合并端点只接受 POST（PUT 会 405）；2xx（200/201/202/204）都由 http.requestJson 视为成功
    return this.req('POST', `/repos/${enc(owner)}/${enc(repo)}/pulls/${enc(number)}/merge`, { auth, body: payload });
  }

  // ── URL 辅助 ────────────────────────────────────────────────────────────
  cloneUrlOf(repo, fullName) {
    return repo?.clone_url || forgeCloneUrl(this.cfg, fullName);
  }

  webUrlOf(repo, fullName) {
    return repo?.html_url || forgeWebUrl(this.cfg, fullName);
  }
}
