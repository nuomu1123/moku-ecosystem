/**
 * eco verify 本地门禁（纯函数 + 子进程）：
 *   - 秘密扫描 / 禁止入库路径 / 大文件 / JSON 解析 / 受保护路径 / 登记校验 / 测试
 *   - 返回 { ok, checks:[{id,ok,summary,details,skipped?}], ownerApprovalRequired, errors, warnings }
 * 退出码 0/1 由 CLI 决定。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { scanTextForSecrets } from './secrets.mjs';
import {
  collectFiles, checkBannedPath, findProtectedPaths, MAX_FILE_BYTES, isProbablyBinary,
} from './policy.mjs';
import { redactSecrets } from '../util.mjs';

function tailLines(text, n = 20, maxChars = 4000) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim() !== '');
  let out = lines.slice(-n).join('\n');
  if (out.length > maxChars) out = out.slice(-maxChars);
  return redactSecrets(out);
}

function parseNodeTestSummary(output) {
  const text = String(output || '');
  const num = (label) => {
    const m = text.match(new RegExp(`^(?:#|ℹ)\\s*${label}\\s+(\\d+)\\s*$`, 'm'));
    return m ? Number(m[1]) : null;
  };
  return { tests: num('tests'), pass: num('pass'), fail: num('fail'), skipped: num('skipped') };
}

/** 子进程环境：清除外层 node:test 注入的协议变量，避免嵌套测试运行器互相干扰。 */
function childEnv() {
  const env = { ...process.env, NO_COLOR: '1' };
  for (const k of Object.keys(env)) {
    if (/^NODE_TEST/i.test(k) || /^NODE_CHANNEL/i.test(k)) delete env[k];
  }
  return env;
}

/**
 * @param {{root?:string, ci?:boolean, skipTests?:boolean, skipRegistry?:boolean, testTimeoutMs?:number}} options
 */
export function runVerify(options = {}) {
  const root = path.resolve(options.root || process.cwd());
  const checks = [];
  const warnings = [];
  const errors = [];

  const addCheck = (id, ok, summary, details, extra = {}) => {
    const c = { id, ok: Boolean(ok), summary, details: details ?? null, ...extra };
    checks.push(c);
    if (!c.ok) errors.push(`${id}: ${summary}`);
    return c;
  };

  let exists = false;
  try { exists = fs.statSync(root).isDirectory(); } catch { exists = false; }
  if (!exists) {
    addCheck('root', false, `路径不存在或不是目录：${root}`, null);
    return { ok: false, checks, ownerApprovalRequired: false, errors, warnings, root };
  }

  let collected;
  try {
    collected = collectFiles(root);
  } catch (e) {
    collected = { mode: 'none', files: [], note: String(e.message || e) };
  }
  const files = collected.files || [];
  const existingFiles = files.filter((f) => f.exists);
  const relPaths = files.map((f) => f.path);

  // 1) 秘密扫描
  {
    const findings = [];
    for (const f of existingFiles) {
      if (f.size > MAX_FILE_BYTES) continue;
      const abs = path.join(root, f.path);
      let buf;
      try { buf = fs.readFileSync(abs); } catch { continue; }
      if (isProbablyBinary(buf)) continue;
      const text = buf.toString('utf8');
      findings.push(...scanTextForSecrets(text, f.path));
    }
    addCheck(
      'secrets',
      findings.length === 0,
      findings.length === 0 ? `未发现疑似秘密（扫描 ${existingFiles.length} 个文件）` : `发现 ${findings.length} 处疑似秘密（已脱敏）`,
      findings.length ? findings.map((x) => `${x.file}:${x.line} [${x.rule}] ${x.preview}`) : [],
    );
  }

  // 2) 禁止入库路径
  {
    const hits = [];
    for (const rel of relPaths) {
      const hit = checkBannedPath(rel);
      if (hit) hits.push(hit);
    }
    addCheck(
      'forbidden-paths',
      hits.length === 0,
      hits.length === 0 ? '没有禁止入库的路径' : `发现 ${hits.length} 个禁止入库路径`,
      hits.map((h) => `${h.path} — ${h.reason}`),
    );
  }

  // 3) 大文件
  {
    const big = existingFiles.filter((f) => f.size > MAX_FILE_BYTES).sort((a, b) => b.size - a.size);
    addCheck(
      'large-files',
      big.length === 0,
      big.length === 0 ? '没有超过 1 MiB 的文件' : `发现 ${big.length} 个超过 1 MiB 的文件`,
      big.map((f) => `${f.path} (${f.size} 字节)`),
    );
  }

  // 4) JSON 可解析
  {
    const bad = [];
    let count = 0;
    for (const f of existingFiles) {
      if (!/\.json$/i.test(f.path)) continue;
      if (f.size > MAX_FILE_BYTES) continue;
      count += 1;
      const abs = path.join(root, f.path);
      try {
        const text = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
        JSON.parse(text);
      } catch (e) {
        bad.push(`${f.path} — ${String(e.message || e).slice(0, 160)}`);
      }
    }
    addCheck(
      'json-parse',
      bad.length === 0,
      bad.length === 0 ? `${count} 个 JSON 文件均可解析` : `${bad.length} 个 JSON 文件解析失败`,
      bad,
    );
  }

  // 5) 受保护路径（只标注，不失败）
  const protectedHits = findProtectedPaths(relPaths);
  const ownerApprovalRequired = protectedHits.length > 0;
  addCheck(
    'protected-paths',
    true,
    ownerApprovalRequired
      ? `仓内存在 ${protectedHits.length} 个受保护路径（详见 details）；若本次改动涉及它们，合并需所有者批准（ownerApprovalRequired=true）`
      : '未命中受保护路径',
    protectedHits.map((h) => `${h.path} — ${h.reason}`),
    { ownerApprovalRequired },
  );

  // 6) 模块登记校验（如果 registry 队友的 validate.mjs 已存在）
  {
    const validator = path.join(root, 'tools', 'eco', 'registry', 'validate.mjs');
    if (options.skipRegistry) {
      addCheck('registry', true, '已按 --skip-registry 跳过', [], { skipped: true });
    } else if (!fs.existsSync(validator)) {
      addCheck('registry', true, '未找到 tools/eco/registry/validate.mjs，跳过登记校验', [], { skipped: true });
      warnings.push('registry: 未找到 tools/eco/registry/validate.mjs，已跳过（registry 模块尚未合入？）');
    } else {
      const r = spawnSync(process.execPath, [validator, '--root', root], {
        cwd: root, encoding: 'utf8', timeout: 60000, windowsHide: true,
        env: childEnv(), maxBuffer: 8 * 1024 * 1024,
      });
      const ok = r.status === 0;
      const out = [r.stdout, r.stderr].filter(Boolean).join('\n');
      addCheck(
        'registry',
        ok,
        ok ? '登记校验通过（validate.mjs 退出码 0）' : `登记校验失败（validate.mjs 退出码 ${r.status}${r.error ? `，${r.error.message}` : ''}）`,
        out ? tailLines(out, 30) : [],
      );
    }
  }

  // 7) eco 测试（仅在当前目录是 eco 仓库/含 tools/eco/test 时）
  {
    const testDir = path.join(root, 'tools', 'eco', 'test');
    let testFiles = [];
    try {
      testFiles = fs.readdirSync(testDir).filter((n) => n.endsWith('.test.mjs')).sort();
    } catch { testFiles = []; }
    if (options.skipTests) {
      addCheck('tests', true, '已按 --skip-tests 跳过测试', [], { skipped: true });
    } else if (testFiles.length === 0) {
      addCheck('tests', true, '没有 tools/eco/test/*.test.mjs（非 eco 仓库），跳过 eco 测试', [], { skipped: true });
    } else {
      const relFiles = testFiles.map((n) => path.posix.join('tools', 'eco', 'test', n));
      const timeout = options.testTimeoutMs ?? 180000;
      const r = spawnSync(process.execPath, ['--test', ...relFiles], {
        cwd: root, encoding: 'utf8', timeout, windowsHide: true,
        env: childEnv(), maxBuffer: 32 * 1024 * 1024,
      });
      const ok = r.status === 0 && !r.error;
      const combined = `${r.stdout || ''}\n${r.stderr || ''}`;
      const summary = parseNodeTestSummary(combined);
      const stats = summary.tests !== null
        ? `tests=${summary.tests} pass=${summary.pass ?? '?'} fail=${summary.fail ?? '?'}`
        : '';
      addCheck(
        'tests',
        ok,
        ok
          ? `node --test 通过（${testFiles.length} 个文件${stats ? `，${stats}` : ''}）`
          : `node --test 失败（退出码 ${r.status}${r.error ? `，${r.error.message}` : ''}${stats ? `，${stats}` : ''}）`,
        { files: relFiles, output: tailLines(combined, 40), summary },
      );
    }
  }

  const ok = checks.every((c) => c.ok);
  return { ok, checks, ownerApprovalRequired, errors, warnings, root, mode: collected.mode };
}

export { scanTextForSecrets } from './secrets.mjs';
export { scanDirForSecrets } from './secrets.mjs';
export { isProtectedPath, checkBannedPath, collectFiles, MAX_FILE_BYTES } from './policy.mjs';
