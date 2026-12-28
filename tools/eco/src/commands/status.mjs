import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { parseFlags, redactSecrets, fmtTable } from '../util.mjs';
import { WorkbenchClient } from '../workbench.mjs';
import { ForgeClient } from '../forge.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.status;

function errMsg(e) {
  return redactSecrets(e?.message || String(e));
}

function readJsonSafe(file) {
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    return { ok: true, value: JSON.parse(text), error: null };
  } catch (e) {
    return { ok: false, value: null, error: errMsg(e) };
  }
}

function ghBinary() {
  return process.platform === 'win32' ? 'gh.exe' : 'gh';
}

function runGh(args, timeoutMs = 20000) {
  const r = spawnSync(ghBinary(), args, {
    encoding: 'utf8', timeout: timeoutMs, windowsHide: true,
    env: { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1' }, maxBuffer: 4 * 1024 * 1024,
  });
  if (r.error && r.error.code === 'ENOENT' && process.platform === 'win32') {
    const r2 = spawnSync('gh', args, {
      encoding: 'utf8', timeout: timeoutMs, windowsHide: true,
      env: { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1' }, maxBuffer: 4 * 1024 * 1024,
    });
    return { ...r2, error: r2.error, notFound: r2.error?.code === 'ENOENT' };
  }
  return { ...r, notFound: r.error?.code === 'ENOENT' };
}

function classifyGhFailure(text) {
  const t = String(text || '');
  const netRe = /dial tcp|i\/o timeout|connection reset|connection refused|EOF|TLS handshake|proxyconnect|Could not resolve host|network is unreachable|no such host|Client\.Timeout|context deadline exceeded|Timeout/i;
  if (netRe.test(t)) return { reachable: false, reason: 'GitHub 出口不可达' };
  const first = t.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || '未知错误';
  return { reachable: false, reason: `gh 命令失败：${redactSecrets(first).slice(0, 160)}` };
}

/**
 * 墨库 warehouse 健康判定：服务可达 ≠ 健康；审计契约失败（audit.ok=false）必须让 ok=false，
 * 否则会出现"仓库 ✓ OK"却实际停线的假绿灯。
 */
export function evaluateWarehouseHealth(h, stats, base = {}) {
  const auditOk = h?.audit?.ok ?? null;
  const healthy = Boolean(h?.ok) && auditOk !== false;
  return {
    ...base,
    ok: healthy,
    count: h?.count ?? stats?.total ?? null,
    version: h?.version ?? null,
    audit: auditOk,
    byStatus: stats?.byStatus ?? null,
    ...(healthy ? {} : {
      error: h?.ok
        ? '审计未通过（/api/health audit=false；运行 node tools/whd/src/cli.mjs audit 查看停线项）'
        : '健康检查返回 ok=false',
    }),
  };
}

function probeGitHub(cfg) {
  const auth = runGh(['auth', 'status'], 15000);
  if (auth.notFound) {
    return { ok: false, ghInstalled: false, auth: { ok: false, reason: '未安装 gh CLI' }, repo: { ok: false, reachable: false, reason: '未安装 gh CLI' } };
  }
  const authText = `${auth.stdout || ''}\n${auth.stderr || ''}`;
  const loginMatch = authText.match(/Logged in to \S+ account (\S+)/);
  const authOk = auth.status === 0;
  const authInfo = {
    ok: authOk,
    login: loginMatch ? loginMatch[1] : null,
    reason: authOk ? '已登录' : (auth.error ? `gh auth status 失败：${auth.error.message}` : 'gh 未登录或凭据无效'),
  };
  if (!authOk) {
    return { ok: false, ghInstalled: true, auth: authInfo, repo: { ok: false, reachable: false, reason: '未登录，未探测仓库' } };
  }
  const r = runGh(['repo', 'view', cfg.ghRepo, '--json', 'nameWithOwner,url,visibility'], 20000);
  if (r.status === 0) {
    let data = null;
    try { data = JSON.parse(r.stdout); } catch { data = null; }
    return {
      ok: Boolean(data),
      ghInstalled: true,
      auth: authInfo,
      repo: {
        ok: Boolean(data),
        reachable: Boolean(data),
        name: cfg.ghRepo,
        ...(data ? { nameWithOwner: data.nameWithOwner, url: data.url, visibility: data.visibility } : {}),
        reason: data ? '可达' : 'gh repo view 返回无法解析的输出',
      },
    };
  }
  const cls = classifyGhFailure(`${r.stderr || ''}\n${r.stdout || ''}`);
  return {
    ok: false,
    ghInstalled: true,
    auth: authInfo,
    repo: { ok: false, reachable: cls.reachable, name: cfg.ghRepo, reason: cls.reason },
  };
}

function probeDsh(cfg) {
  const r = readJsonSafe(cfg.dshProfilePackage);
  if (!r.ok) return { ok: false, path: cfg.dshProfilePackage, version: null, error: r.error };
  const pkg = r.value || {};
  const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
  const candidates = Object.entries(deps)
    .filter(([name, ver]) => name.startsWith('@deepseek-ai/') && typeof ver === 'string' && ver !== 'link:' && !ver.startsWith('link:'))
    .map(([name, ver]) => ({ name, version: ver.replace(/^[\^~]/, '') }));
  const version = candidates.length ? candidates[0].version : null;
  const bundles = Array.isArray(pkg.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles.length : 0;
  return {
    ok: Boolean(version),
    path: cfg.dshProfilePackage,
    profile: pkg.name || null,
    version,
    bundles,
    packages: candidates.map((c) => `${c.name}@${c.version}`),
    error: version ? null : 'package.json 里没有找到 @deepseek-ai/* 版本字段',
  };
}

function probeDsBot(cfg) {
  const r = readJsonSafe(cfg.dsBotStateFile);
  if (!r.ok) return { ok: false, path: cfg.dsBotStateFile, version: null, error: r.error };
  const state = r.value || {};
  let pkgVersion = null;
  const pr = readJsonSafe(cfg.dshProfilePackage);
  if (pr.ok && pr.value?.dependencies?.['ds-bot']) {
    const v = pr.value.dependencies['ds-bot'];
    if (typeof v === 'string') pkgVersion = v.replace(/^[\^~]/, '');
  }
  const bots = Array.isArray(state.bots) ? state.bots.length : (state.bots && typeof state.bots === 'object' ? Object.keys(state.bots).length : 0);
  return {
    ok: Boolean(pkgVersion || state.version),
    path: cfg.dsBotStateFile,
    version: pkgVersion || (state.version !== undefined ? String(state.version) : null),
    stateVersion: state.version ?? null,
    bots,
    error: null,
  };
}

export async function run(args, ctx) {
  const { positionals } = parseFlags(args, { flags: {} });
  if (positionals.length) throw new Error(`status 不接受位置参数`);
  const { cfg } = ctx;
  const wb = new WorkbenchClient(cfg);
  const forge = new ForgeClient(cfg);

  const [wbHealthR, whHealthR, whStatsR, forgeVersionR, forgeHealthR] = await Promise.allSettled([
    wb.health(), wb.legacyHealth(), wb.stats(), forge.version(), forge.healthz(),
  ]);

  const workbench = (() => {
    if (wbHealthR.status !== 'fulfilled') return { ok: false, url: cfg.workbenchUrl, error: errMsg(wbHealthR.reason) };
    const d = wbHealthR.value || {};
    const plugins = Array.isArray(d.plugins) ? d.plugins : [];
    return {
      ok: Boolean(d.ok),
      url: cfg.workbenchUrl,
      apiVersion: d.apiVersion ?? null,
      plugins: {
        total: plugins.length,
        active: plugins.filter((p) => p.status === 'active').length,
        error: plugins.filter((p) => p.status === 'error').length,
      },
    };
  })();

  const warehouse = (() => {
    const base = { url: cfg.workbenchUrl };
    if (whHealthR.status === 'fulfilled') {
      const h = whHealthR.value || {};
      const stats = whStatsR.status === 'fulfilled' ? whStatsR.value : null;
      return evaluateWarehouseHealth(h, stats, base);
    }
    if (whStatsR.status === 'fulfilled') {
      return { ...base, ok: true, count: whStatsR.value?.total ?? null, degraded: true };
    }
    return { ...base, ok: false, error: errMsg(whHealthR.reason) };
  })();

  const forgeInfo = (() => {
    const versionOk = forgeVersionR.status === 'fulfilled';
    const healthOk = forgeHealthR.status === 'fulfilled';
    const out = {
      ok: versionOk,
      url: cfg.forgeUrl,
      version: versionOk ? (forgeVersionR.value?.version ?? null) : null,
      healthz: healthOk ? (forgeHealthR.value ?? null) : null,
      error: versionOk ? null : errMsg(forgeVersionR.reason),
    };
    if (!healthOk) out.healthzError = errMsg(forgeHealthR.reason);
    return out;
  })();

  const github = probeGitHub(cfg);
  const dsh = probeDsh(cfg);
  const dsBot = probeDsBot(cfg);

  const components = { workbench, warehouse, forge: forgeInfo, github, dsh, dsBot };
  const healthy = Boolean(workbench.ok && warehouse.ok && forgeInfo.ok && github.ok && dsh.ok && dsBot.ok);
  const data = { ok: true, healthy, components };

  if (ctx.json) {
    ctx.printJson(data);
    return 0;
  }
  const rows = [];
  rows.push(['同僚阁', workbench.ok ? '✓ OK' : '✗ DOWN', workbench.ok
    ? `apiVersion=${workbench.apiVersion} 插件 ${workbench.plugins.active}/${workbench.plugins.total} active${workbench.plugins.error ? `, ${workbench.plugins.error} error` : ''}`
    : workbench.error]);
  rows.push(['墨库 warehouse', warehouse.ok ? '✓ OK' : '✗ DOWN', warehouse.ok
    ? `count=${warehouse.count}${warehouse.version ? `, v${warehouse.version}` : ''}${warehouse.audit !== null ? `, audit=${warehouse.audit ? 'ok' : 'FAIL'}` : ''}`
    : warehouse.error]);
  rows.push(['Forge', forgeInfo.ok ? '✓ OK' : '✗ DOWN', forgeInfo.ok
    ? `version=${forgeInfo.version}${forgeInfo.healthz ? `, healthz=${forgeInfo.healthz.ok === false ? 'unhealthy' : 'ok'}` : ', healthz 未探测'}` + (forgeInfo.healthzError ? `（${forgeInfo.healthzError}）` : '')
    : forgeInfo.error]);
  rows.push(['GitHub', github.ok ? '✓ OK' : '⚠ WARN', github.ghInstalled
    ? `${github.auth.ok ? `登录 ${github.auth.login || '未知账号'}` : github.auth.reason}；${github.repo.reason}`
    : '未安装 gh CLI']);
  rows.push(['DSH', dsh.ok ? '✓ OK' : '⚠ WARN', dsh.ok ? `v${dsh.version}（profile ${dsh.profile || '?'}, ${dsh.bundles} bundles）` : dsh.error]);
  rows.push(['DS Bot', dsBot.ok ? '✓ OK' : '⚠ WARN', dsBot.ok ? `v${dsBot.version}（state 版本 ${dsBot.stateVersion ?? '?'}, ${dsBot.bots} bots）` : dsBot.error]);
  ctx.print(fmtTable(rows, ['组件', '状态', '详情']));
  return 0;
}
