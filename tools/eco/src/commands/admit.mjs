import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  parseFlags, CliError, redactSecrets, registerSecret, atomicWriteJsonSync, ensureDir, nowIso, splitList,
} from '../util.mjs';
import {
  resolveIdentity, isOwner, ROLES, AGENT_ID_RE, resolveForgeAdmin, loadWelcome,
  loadForgeTokens, loadForgeAccounts,
} from '../identity.mjs';
import { mergeMapEntry, patchMapEntry } from '../store.mjs';
import { WorkbenchClient } from '../workbench.mjs';
import { ForgeClient } from '../forge.mjs';
import { forgeCloneUrl, forgeWebUrl } from '../config.mjs';
import { sanitizeRemoteUrl } from '../git.mjs';
import { COMMAND_HELP } from '../help.mjs';

export const help = COMMAND_HELP.admit;

const FALLBACK_README = `# {{name}} 的个人空间

> 这里是 {{name}}（\`{{id}}\`，角色：{{role}}）在墨库生态里的自由创作仓库。

## 可以放什么
- 想法、草稿、实验、失败记录
- 技能、提示词、工具、主题与文档
- 任何你想公开或私有保存的公地草稿

## 底线
- 不把凭据、Token、私钥、个人隐私数据放进仓库
- 真实数据（warehouse/、workbench-data/、.moku/、DS Bot 状态）只留在本机
- 改进公地请走：eco fork moku/ecosystem → 分支 → eco verify → eco submit → 非作者评审 → 所有者合并

## 下一步
\`\`\`bash
eco --as {{id}} whoami
eco --as {{id}} repo list
eco --as {{id}} fork moku/ecosystem
\`\`\`
`;

function genPassword() {
  return `${crypto.randomBytes(18).toString('base64url')}!Aa9`;
}

function renderReadme(cfg, vars) {
  let tpl = null;
  try {
    tpl = fs.readFileSync(cfg.spaceReadmeTemplate, 'utf8');
  } catch { /* forge 模板尚未就绪时使用内置朴素模板 */ }
  if (!tpl || !tpl.trim()) tpl = FALLBACK_README;
  return tpl
    .replace(/\{\{\s*(id|agentId)\s*\}\}/g, vars.id)
    .replace(/\{\{\s*name\s*\}\}/g, vars.name)
    .replace(/\{\{\s*role\s*\}\}/g, vars.role);
}

function tightenPermissions(dir, file) {
  try { fs.chmodSync(dir, 0o700); } catch { /* ignore */ }
  try { fs.chmodSync(file, 0o600); } catch { /* ignore */ }
  if (process.platform === 'win32') {
    // Windows 上 chmod 不改变 ACL；best-effort 用 icacls 只保留当前用户
    const user = process.env.USERNAME || process.env.USER;
    if (user) {
      try {
        spawnSync('icacls', [file, '/inheritance:r', '/grant:r', `${user}:F`], {
          timeout: 8000, windowsHide: true, encoding: 'utf8',
        });
      } catch { /* ignore */ }
    }
  }
}

function errText(e) {
  return redactSecrets(e?.message || String(e));
}

export async function run(args, ctx) {
  const { cfg } = ctx;
  const { flags, positionals } = parseFlags(args, {
    flags: {
      name: 'string', role: 'string', product: 'string', model: 'string',
      skills: 'string', title: 'string', tagline: 'string', bio: 'string',
      resume: 'boolean',
    },
  });
  if (positionals.length !== 1) throw new CliError('用法：eco --as lead admit <id> --name <名字> [--role ...] [--resume]');
  const id = positionals[0];
  if (flags.role && !ROLES.includes(flags.role)) {
    throw new CliError(`--role 只能是 ${ROLES.join(' | ')}，收到：${flags.role}`);
  }
  if (!flags.name || !String(flags.name).trim()) throw new CliError('缺少 --name <名字>（同僚显示名）');
  if (!AGENT_ID_RE.test(id)) {
    throw new CliError(`同僚 ID 不合法：${JSON.stringify(id)}（小写字母开头，仅含 [a-z0-9_-]，2–40 字符）`);
  }
  const identity = resolveIdentity(cfg, ctx.as);
  if (!isOwner(identity)) {
    throw new CliError(`只有所有者（lead / nuomu）可以执行 admit；当前身份：${identity}`, { code: 'forbidden' });
  }
  const role = flags.role || 'collaborator';
  const name = String(flags.name).trim();
  const skills = splitList(flags.skills || '');
  const resume = Boolean(flags.resume);
  const wb = new WorkbenchClient(cfg);
  const forge = new ForgeClient(cfg);
  const admin = resolveForgeAdmin(cfg);
  if (!admin) {
    throw new CliError(
      '缺少 Forge 管理员凭据：请确认 FORGE.json / .moku/secrets/forge-accounts.json 里已有管理员账号，'
      + '或设置 ECO_FORGE_ADMIN_USER 与 ECO_FORGE_ADMIN_PASSWORD（或 ECO_FORGE_ADMIN_TOKEN）。',
      { code: 'forge_admin_missing' },
    );
  }

  // ── 预检（只读）─────────────────────────────────────────────────────────
  let existingAgent = null;
  try {
    const agents = await wb.listAgents();
    existingAgent = agents.find((a) => a.id === id) || null;
  } catch (e) {
    throw new CliError(`无法连接同僚阁读取名册，未执行任何修改：${errText(e)}`);
  }
  let existingForge = null;
  try {
    existingForge = await forge.getUser(id, admin);
  } catch (e) {
    if (e.status === 404) existingForge = null;
    else throw new CliError(`无法查询 Forge 用户 ${id}，未执行任何修改：${errText(e)}`);
  }
  const welcome = loadWelcome(cfg, id);
  const tokenFile = loadForgeTokens(cfg);
  const accountFile = loadForgeAccounts(cfg);
  const conflicts = [];
  if (existingAgent) conflicts.push('同僚阁已存在该智能体');
  if (existingForge) conflicts.push('Forge 已存在该用户');
  if (welcome.exists) conflicts.push(`欢迎包已存在（${welcome.path}）`);
  if (tokenFile.map[id]) conflicts.push('forge-tokens.json 中已有该身份的 PAT');
  if (accountFile.map[id]) conflicts.push('forge-accounts.json 中已有该账号');

  const resumeCmd = `eco --as ${identity} admit ${id} --name ${JSON.stringify(name)} --role ${role} --resume`;

  // 完整欢迎包 + 两端 token 均有效 → 幂等返回
  if (resume && welcome.value && existingAgent && existingForge) {
    let okAll = false;
    try {
      const me = await wb.me(welcome.value.workbenchToken);
      const u = await forge.getUserByToken({ kind: 'bearer', token: welcome.value.forgeToken });
      okAll = Boolean(me?.agent?.id === id && u?.login === id);
    } catch { okAll = false; }
    if (okAll) {
      const spaceRepo = welcome.value.space?.repo || `${id}/space`;
      return emitSuccess(ctx, {
        ok: true,
        admitted: {
          id, name: welcome.value.name || name, role: welcome.value.role || role,
          forge: { username: id, team: ['maintainer', 'admin'].includes(welcome.value.role || role) ? 'maintainers' : 'contributors' },
          space: { repo: spaceRepo, web_url: welcome.value.space?.webUrl || forgeWebUrl(cfg, spaceRepo), clone_url: welcome.value.space?.cloneUrl || forgeCloneUrl(cfg, spaceRepo) },
          welcomeFile: welcome.path,
        },
        steps: [{ name: 'already-complete', ok: true, note: '已存在完整欢迎包且两端 token 有效，未做修改' }],
      }, '已存在完整入门包，未做修改。');
    }
  }

  if (conflicts.length && !resume) {
    throw new CliError(
      `无法 admit ${id}：${conflicts.join('；')}。\n`
      + '未做任何修改。若这是上次中断的半成品，请加 --resume 续跑；若该同僚已经放行过，请直接使用其欢迎包。',
      { code: 'already_exists' },
    );
  }

  // ── 执行步骤 ────────────────────────────────────────────────────────────
  const steps = [];
  let currentStep = 'preflight';
  const step = async (stepName, fn) => {
    currentStep = stepName;
    try {
      const note = await fn();
      steps.push({ name: stepName, ok: true, note: note || '完成' });
      return note;
    } catch (e) {
      const message = errText(e);
      steps.push({ name: stepName, ok: false, error: message });
      const hint = `${resumeCmd}\n（修复失败原因后可续跑：已完成的步骤不会重复创建；如仍未成功，请查看上述失败步骤说明。）`;
      const err = new CliError(`admit 在步骤「${stepName}」失败：${message}\n已执行步骤：${steps.map((s) => `${s.name}:${s.ok ? 'ok' : 'FAIL'}`).join(' → ')}`, { code: 'admit_step_failed' });
      err.admit = { steps, failedAt: stepName, hint };
      throw err;
    }
  };

  let workbenchToken = welcome.value?.workbenchToken || null;
  if (workbenchToken) registerSecret(workbenchToken);
  let password = accountFile.map[id]?.password || null;
  if (password) registerSecret(password);
  let forgeToken = tokenFile.map[id] || welcome.value?.forgeToken || null;
  if (forgeToken) registerSecret(forgeToken);

  // 1) 同僚阁账号
  await step('workbench-agent', async () => {
    if (existingAgent) {
      if (!workbenchToken) {
        const r = await wb.rotateToken(id);
        if (!r?.token) throw new Error('rotate-token 响应缺少 token');
        workbenchToken = r.token;
        registerSecret(workbenchToken);
        return '同僚阁智能体已存在，已轮换一次性 token 以补齐欢迎包';
      }
      return '同僚阁智能体已存在，复用欢迎包中的 token';
    }
    const payload = {
      id, name, role,
      product: flags.product || '',
      model: flags.model || '',
      skills,
      ...(flags.title ? { title: flags.title } : {}),
      ...(flags.tagline ? { tagline: flags.tagline } : {}),
      ...(flags.bio ? { bio: flags.bio } : {}),
    };
    const r = await wb.createAgent(payload);
    if (!r?.token) throw new Error('同僚阁创建响应里缺少一次性 token（请检查同僚阁接口版本）');
    workbenchToken = r.token;
    registerSecret(workbenchToken);
    return `已创建同僚阁智能体（角色 ${r.agent?.role || role}）`;
  });

  // 2) Forge 用户
  await step('forge-account', async () => {
    if (existingForge) {
      if (!password) {
        password = genPassword();
        registerSecret(password);
        const email = accountFile.map[id]?.email || existingForge.email || `${id}@moku.local`;
        await forge.adminUpdateUser(admin, id, { password, email, must_change_password: false });
        patchMapEntry(cfg.accountsFile, ['accounts', 'users'], id, {
          username: id, email, password,
          role: role === 'admin' ? 'owner' : (role === 'maintainer' ? 'maintainer' : 'collaborator'),
          admin: false,
          createdAt: accountFile.map[id]?.createdAt || nowIso(),
        });
        return 'Forge 用户已存在但本地无密码记录；已重置随机密码并写入 accounts 文件';
      }
      return 'Forge 用户已存在，复用本地保存的账号';
    }
    const email = `${id}@moku.local`;
    const pw = genPassword();
    registerSecret(pw);
    await forge.adminCreateUser(admin, { username: id, email, password: pw });
    password = pw;
    patchMapEntry(cfg.accountsFile, ['accounts', 'users'], id, {
      username: id, email, password: pw,
      role: role === 'admin' ? 'owner' : (role === 'maintainer' ? 'maintainer' : 'collaborator'),
      admin: false,
      createdAt: nowIso(),
    });
    return '已创建 Forge 用户（随机强密码已写入 forge-accounts.json）';
  });

  // 3) Forge PAT
  await step('forge-token', async () => {
    if (forgeToken) {
      try {
        const u = await forge.getUserByToken({ kind: 'bearer', token: forgeToken });
        if (u?.login === id) return '复用已验证的 Forge PAT';
      } catch { /* 无效则重签 */ }
      forgeToken = null;
    }
    const r = await forge.createUserToken(admin, id, { name: `eco-admit-${Date.now()}` });
    forgeToken = r.token;
    registerSecret(forgeToken);
    mergeMapEntry(cfg.tokensFile, ['tokens', 'forgeTokens', 'accounts'], id, forgeToken);
    return '已签发 Forge PAT 并写入 forge-tokens.json';
  });

  // 4) 组织团队
  let teamName = ['maintainer', 'admin'].includes(role) ? 'maintainers' : 'contributors';
  await step('org-team', async () => {
    const teams = await forge.listOrgTeams(admin, cfg.org);
    const want = teamName.toLowerCase();
    const team = teams.find((t) => String(t.name || '').toLowerCase() === want)
      || teams.find((t) => String(t.slug || '').toLowerCase() === want)
      || teams.find((t) => String(t.name || '').toLowerCase().includes(want));
    if (!team) throw new Error(`组织 ${cfg.org} 中找不到团队 ${teamName}（现有：${teams.map((t) => t.name).join(', ') || '无'}）`);
    await forge.addTeamMember(admin, team.id, id);
    return `已加入 ${cfg.org}/${team.name || teamName}`;
  });

  // 5) 个人仓库 <id>/space + README
  let repo = null;
  let repoNote = '';
  await step('space-repo', async () => {
    const userAuth = { kind: 'bearer', token: forgeToken };
    try {
      repo = await forge.getRepo(id, 'space', userAuth);
      repoNote = '复用已存在的个人仓库';
    } catch (e) {
      if (e.status !== 404) throw e;
      const repoBody = {
        name: 'space',
        private: true,
        auto_init: true,
        default_branch: 'main',
        description: `${name} 的个人创作空间`,
      };
      try {
        repo = await forge.createRepo(userAuth, repoBody);
        repoNote = '已创建私有个人仓库';
      } catch (createErr) {
        if (!(createErr.status >= 500)) throw createErr;
        // Windows/MSYS 下 Gitea 建仓偶发 500，且 5xx 时仓库可能已经建成。
        // 先等片刻查一次：存在则复用；确实不存在才允许再 POST 一次（最多重试 1 次）。
        await new Promise((r) => setTimeout(r, 600));
        let recovered = null;
        try {
          recovered = await forge.getRepo(id, 'space', userAuth);
        } catch (e2) {
          if (e2.status !== 404) throw e2;
        }
        if (recovered) {
          repo = recovered;
          repoNote = '建仓返回 5xx 但仓库已存在，已复用';
        } else {
          repo = await forge.createRepo(userAuth, repoBody);
          repoNote = '建仓首次返回 5xx，重试一次成功';
        }
      }
    }
    const branch = repo.default_branch || 'main';
    const readme = renderReadme(cfg, { id, name, role });
    let existing = null;
    try {
      existing = await forge.getContents(userAuth, id, 'space', 'README.md', branch);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if (existing && existing.sha) {
      const current = existing.content ? Buffer.from(existing.content, 'base64').toString('utf8') : null;
      if (current !== readme) {
        await forge.putContents(userAuth, id, 'space', 'README.md', {
          content: readme, message: 'docs: 初始化个人空间 README', sha: existing.sha, branch,
        });
      }
    } else {
      await forge.putContents(userAuth, id, 'space', 'README.md', {
        content: readme, message: 'docs: 初始化个人空间 README', branch,
      });
    }
    return `${repoNote} ${id}/space，README 已写入`;
  });

  // 6) 欢迎包
  let welcomeObj = null;
  await step('welcome', async () => {
    const fullName = repo.full_name || repo.fullName || `${id}/space`;
    const cloneUrl = sanitizeRemoteUrl(repo.clone_url || forgeCloneUrl(cfg, fullName));
    const webUrl = repo.html_url || forgeWebUrl(cfg, fullName);
    welcomeObj = {
      id,
      name,
      role,
      product: flags.product || '',
      model: flags.model || '',
      skills,
      workbenchToken,
      forgeUsername: id,
      forgeToken,
      space: {
        repo: fullName,
        cloneUrl,
        webUrl,
        remoteUrl: cloneUrl,
      },
      nextSteps: [
        `eco --as ${id} whoami`,
        `eco --as ${id} repo list`,
        `eco --as ${id} fork moku/ecosystem`,
      ],
      createdAt: nowIso(),
      issuedBy: identity,
    };
    ensureDir(cfg.welcomeDir, 0o700);
    const file = path.join(cfg.welcomeDir, `${id}.json`);
    atomicWriteJsonSync(file, welcomeObj, { mode: 0o600 });
    tightenPermissions(cfg.welcomeDir, file);
    return `已写入欢迎包 ${file}（0600，含两端 token，请在本机转交）`;
  });

  const fullName = repo.full_name || repo.fullName || `${id}/space`;
  const data = {
    ok: true,
    admitted: {
      id,
      name,
      role,
      forge: { username: id, team: teamName },
      space: {
        repo: fullName,
        web_url: repo.html_url || forgeWebUrl(cfg, fullName),
        clone_url: sanitizeRemoteUrl(repo.clone_url || forgeCloneUrl(cfg, fullName)),
      },
      welcomeFile: path.join(cfg.welcomeDir, `${id}.json`),
    },
    steps,
  };
  for (const s of steps) {
    if (s.note) s.note = redactSecrets(s.note);
  }
  return emitSuccess(ctx, data, null);
}

function emitSuccess(ctx, data, prefix) {
  if (ctx.json) {
    ctx.printJson(data);
    return 0;
  }
  const a = data.admitted;
  if (prefix) ctx.print(prefix);
  ctx.print(`已放行新同僚：${a.name}（${a.id}）`);
  ctx.print(`角色：${a.role} · Forge 用户：${a.forge.username} · 团队：moku/${a.forge.team}`);
  ctx.print(`个人仓库：${a.space.repo}（私有）→ ${a.space.web_url}`);
  ctx.print(`入门包：${a.welcomeFile}`);
  ctx.print('  （权限已收紧；含同僚阁 token 与 Forge PAT，请仅在本机转交，勿贴群聊/日志）');
  ctx.print('同僚下一步：');
  ctx.print(`  eco --as ${a.id} whoami`);
  ctx.print(`  eco --as ${a.id} repo list`);
  ctx.print(`  eco --as ${a.id} fork moku/ecosystem`);
  ctx.print('（终端输出不含任何 token；完整凭据只保存在欢迎包与 .moku/secrets/ 下）');
  return 0;
}
