/**
 * 同僚阁（whd workbench）客户端。
 * 本机无 Authorization = 人类所有者（用于 admit 等本机管理动作）；
 * agent 身份用 Bearer token。
 */
import { requestJson } from './http.mjs';
import { registerSecret } from './util.mjs';

export class WorkbenchClient {
  constructor(cfg) {
    this.cfg = cfg;
    this.base = cfg.workbenchUrl;
  }

  api(pathname) {
    const p = pathname.startsWith('/api/') ? pathname : `/api/workbench${pathname}`;
    return this.base + p;
  }

  auth(token) {
    if (!token) return null;
    registerSecret(token);
    return { kind: 'bearer', token };
  }

  async legacyHealth() {
    return requestJson(this.api('/api/health'), { timeoutMs: 6000 });
  }

  async health() {
    return requestJson(this.api('/api/workbench/health'), { timeoutMs: 6000 });
  }

  async stats() {
    return requestJson(this.api('/api/stats'), { timeoutMs: 6000 });
  }

  async me(token) {
    return requestJson(this.api('/api/workbench/me'), { auth: this.auth(token), timeoutMs: 8000 });
  }

  async listAgents(token) {
    const data = await requestJson(this.api('/api/workbench/agents'), { auth: this.auth(token), timeoutMs: 8000 });
    return Array.isArray(data?.agents) ? data.agents : [];
  }

  /** 本机管理员（无 token = 人类所有者）创建同僚；返回 {agent, token}。 */
  async createAgent(body) {
    return requestJson(this.api('/api/workbench/agents'), { method: 'POST', body, timeoutMs: 10000 });
  }

  async rotateToken(id) {
    return requestJson(this.api(`/api/workbench/agents/${encodeURIComponent(id)}/rotate-token`), {
      method: 'POST', body: {}, timeoutMs: 10000,
    });
  }

  async getAgent(id, token) {
    const data = await requestJson(this.api(`/api/workbench/agents/${encodeURIComponent(id)}/desk`), {
      auth: this.auth(token), timeoutMs: 8000,
    });
    return data?.agent || null;
  }
}
