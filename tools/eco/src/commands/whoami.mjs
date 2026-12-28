import { parseFlags, redactSecrets } from '../util.mjs';
import { resolveIdentity, resolveWorkbenchToken, resolveForgeToken, isOwner, loadWelcome } from '../identity.mjs';
import { WorkbenchClient } from '../workbench.mjs';
import { ForgeClient } from '../forge.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.whoami;

function normalizeRepo(r) {
  return {
    name: r.name,
    full_name: r.full_name || r.fullName,
    private: Boolean(r.private),
    clone_url: r.clone_url,
    html_url: r.html_url,
    default_branch: r.default_branch,
    updated_at: r.updated_at,
  };
}

export async function run(args, ctx) {
  const { positionals } = parseFlags(args, { flags: {} });
  if (positionals.length) throw new Error('whoami 不接受位置参数');
  const { cfg } = ctx;
  const id = resolveIdentity(cfg, ctx.as);
  const wb = new WorkbenchClient(cfg);
  const forge = new ForgeClient(cfg);
  const welcome = loadWelcome(cfg, id);

  // 同僚阁
  let workbench;
  const wt = resolveWorkbenchToken(cfg, id);
  try {
    if (wt.token) {
      const me = await wb.me(wt.token);
      workbench = { ok: true, source: 'workbench', principal: me.principal ?? null, agent: me.agent ?? null };
    } else if (isOwner(id)) {
      // 本机人类所有者：无 token 也可查询名册
      const me = await wb.me();
      workbench = {
        ok: true, source: 'local-owner', principal: me.principal ?? null, agent: null,
        note: `未找到 ${id} 的同僚阁 token，以本机人类所有者身份显示`,
      };
    } else {
      const agents = await wb.listAgents();
      const a = agents.find((x) => x.id === id) || null;
      if (a) workbench = { ok: true, source: 'roster', principal: null, agent: a, degraded: true, note: '未找到同僚阁 token，仅显示公开名册' };
      else throw new Error('名册里没有该 ID，且未找到同僚阁 token');
    }
  } catch (e) {
    const fallback = welcome.value
      ? { ok: true, degraded: true, source: 'welcome', principal: null, agent: { id: welcome.value.id || id, name: welcome.value.name || id, role: welcome.value.role || 'unknown' }, note: `同僚阁不可用：${redactSecrets(e.message || String(e))}` }
      : { ok: false, source: null, principal: null, agent: null, error: redactSecrets(e.message || String(e)) };
    workbench = fallback;
  }

  // Forge
  const ft = resolveForgeToken(cfg, id);
  let forgeInfo;
  if (!ft.token) {
    forgeInfo = { ok: false, user: null, repos: [], error: `未找到 Forge 令牌（${cfg.tokensFile} / 欢迎包 / ECO_FORGE_TOKEN）` };
  } else {
    try {
      const auth = { kind: 'bearer', token: ft.token };
      const [user, repos] = await Promise.all([forge.getUserByToken(auth), forge.listMyRepos(auth)]);
      forgeInfo = {
        ok: true,
        user: { login: user.login || user.username, full_name: user.full_name || '', email: user.email || '', is_admin: Boolean(user.is_admin) },
        repos: repos.map(normalizeRepo),
      };
    } catch (e) {
      forgeInfo = {
        ok: false, user: null, repos: [],
        error: e.status === 401 || e.status === 403
          ? `Forge 令牌无效或已过期（可请所有者运行 eco admit ${id} ... --resume 重新发放）`
          : redactSecrets(e.message || String(e)),
      };
    }
  }

  const data = {
    ok: true,
    identity: id,
    workbench,
    forge: forgeInfo,
    welcome: { exists: welcome.exists, path: welcome.path, owner: isOwner(id) },
  };

  if (ctx.json) {
    ctx.printJson(data);
    return 0;
  }
  ctx.print(`身份：${id}${isOwner(id) ? '（所有者）' : ''}`);
  if (workbench.ok) {
    const a = workbench.agent;
    const p = workbench.principal;
    if (a) {
      ctx.print(`同僚阁：${a.name || id}（${a.id || id}，角色 ${a.role || '?'}，状态 ${a.status || '?'}）${workbench.source !== 'workbench' ? `［来源：${workbench.source}］` : ''}`);
    } else if (p) {
      ctx.print(`同僚阁：${p.name || p.id || '本机人类'}（${p.kind || '?'}，角色 ${p.role || '?'}）［来源：${workbench.source}］`);
    }
    if (workbench.note) ctx.print(`  说明：${workbench.note}`);
  } else {
    ctx.print(`同僚阁：不可用 — ${workbench.error}`);
  }
  if (forgeInfo.ok) {
    ctx.print(`Forge 用户：${forgeInfo.user.login}（${forgeInfo.user.full_name || '未设显示名'}）`);
    if (forgeInfo.repos.length === 0) ctx.print('个人仓库：（暂无）');
    else {
      ctx.print(`个人仓库（${forgeInfo.repos.length}）：`);
      for (const r of forgeInfo.repos) {
        ctx.print(`  - ${r.full_name}${r.private ? '（私有）' : '（公开）'}${r.updated_at ? ` · ${r.updated_at}` : ''}`);
      }
    }
  } else {
    ctx.print(`Forge：不可用 — ${forgeInfo.error}`);
  }
  if (!welcome.exists) ctx.print(`欢迎包：未找到（${welcome.path}）`);
  return 0;
}
