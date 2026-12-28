/**
 * 门禁策略（纯函数）：禁止入库路径、受保护路径、文件清单。
 */
import fs from 'node:fs';
import path from 'node:path';
import { runGit } from '../git.mjs';

export const MAX_FILE_BYTES = 1024 * 1024;

/** 禁止进入仓库的路径（相对路径，POSIX 分隔符）。返回命中原因或 null。 */
export const BANNED_PATH_RULES = [
  { id: 'warehouse-dir', re: /(^|\/)warehouse\//, reason: '真实知识数据目录 warehouse/ 不得入库' },
  { id: 'workbench-data-dir', re: /(^|\/)workbench-data\//, reason: '协作真源 workbench-data/ 不得入库' },
  { id: 'moku-dir', re: /(^|\/)\.moku\//, reason: 'Forge 与秘密目录 .moku/ 不得入库' },
  { id: 'backup-dir', re: /(^|\/)backups?\//, reason: '备份目录不得入库' },
  { id: 'dsh-dir', re: /(^|\/)\.dsh\//, reason: 'DSH 状态/会话目录 .dsh/ 不得入库' },
  { id: 'node-modules', re: /(^|\/)node_modules\//, reason: 'node_modules/ 不得入库' },
  { id: 'pem-file', re: /\.pem$/i, reason: ' PEM 证书/私钥文件不得入库' },
  { id: 'key-file', re: /\.key$/i, reason: '密钥文件 *.key 不得入库' },
  { id: 'id-rsa', re: /(^|\/)id_rsa(\.\w+)?$/i, reason: 'SSH 私钥文件 id_rsa* 不得入库' },
  { id: 'credential-file', re: /(^|\/)(credentials|secrets?)(\.\w+)?\.(json|ya?ml|txt|ini)$/i, reason: '凭据文件不得入库' },
  {
    id: 'session-file',
    re: /(^|\/)(session[^/]*\.(jsonl|json|zst|zstd|db|sqlite)(\.[a-z0-9]+)*$|.*\.session$|sessions\/)/i,
    reason: '会话/状态文件不得入库',
  },
];

export function checkBannedPath(relPath) {
  const p = String(relPath).replace(/\\/g, '/').replace(/^\.\//, '');
  for (const rule of BANNED_PATH_RULES) {
    if (rule.re.test(p)) return { id: rule.id, path: p, reason: rule.reason.trim() };
  }
  return null;
}

/** 受保护路径：改动需所有者批准（不是失败，只标记）。 */
export const PROTECTED_PREFIXES = [
  { prefix: 'CONSTITUTION.md', exact: true, reason: '宪章' },
  { prefix: 'GOVERNANCE/', reason: '治理规则' },
  { prefix: 'LICENSE', exact: true, reason: '许可证' },
  { prefix: 'tools/eco/forge/', reason: 'Forge 身份桥' },
  { prefix: 'tools/eco/src/verify', prefixMatch: true, reason: '门禁实现' },
  { prefix: 'registry/schema.json', exact: true, reason: '模块登记 schema' },
  { prefix: '.github/', reason: 'GitHub 工作流与所有权配置' },
];

export function isProtectedPath(relPath) {
  const p = String(relPath).replace(/\\/g, '/').replace(/^\.\//, '');
  for (const rule of PROTECTED_PREFIXES) {
    if (rule.exact && p === rule.prefix) return { ...rule };
    if (!rule.exact && (rule.prefixMatch ? p.startsWith(rule.prefix) : p.startsWith(rule.prefix))) return { ...rule };
  }
  return null;
}

export function findProtectedPaths(files) {
  const hits = [];
  for (const f of files) {
    const rule = isProtectedPath(f);
    if (rule) hits.push({ path: f, reason: rule.reason });
  }
  return hits;
}

/**
 * 收集待检文件：
 *   优先 git（已跟踪 + 未跟踪但未忽略），避免把 .gitignore 忽略的本机秘密算进去；
 *   非 git 目录则递归遍历（跳过 .git / node_modules / .moku）。
 * 返回 { mode:'git'|'walk', files:[{path, exists, size}], note? }
 */
export function collectFiles(root) {
  const absRoot = path.resolve(root);
  const isDir = (() => { try { return fs.statSync(absRoot).isDirectory(); } catch { return false; } })();
  if (!isDir) return { mode: 'none', files: [], note: '路径不存在或不是目录' };
  const probe = runGit(['rev-parse', '--is-inside-work-tree'], { cwd: absRoot, allowFail: true, timeoutMs: 10000 });
  let rels = null;
  let mode = 'walk';
  if (probe.status === 0 && probe.stdout.trim() === 'true') {
    const listing = runGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: absRoot, allowFail: true, timeoutMs: 20000,
    });
    if (listing.status === 0) {
      mode = 'git';
      rels = listing.stdout.split('\u0000').filter(Boolean).map((p) => p.replace(/\\/g, '/'));
      // git 的路径相对 cwd；某些版本在子目录下仍相对仓库根，归一化保险
      const prefixProbe = runGit(['rev-parse', '--show-prefix'], { cwd: absRoot, allowFail: true, timeoutMs: 10000 });
      if (prefixProbe.status === 0) {
        const prefix = prefixProbe.stdout.trim().replace(/\\/g, '/');
        if (prefix && rels.every((r) => r.startsWith(prefix))) {
          rels = rels.map((r) => r.slice(prefix.length)).filter(Boolean);
        }
      }
    }
  }
  if (rels === null) rels = walkAll(absRoot);
  const seen = new Set();
  const files = [];
  for (const rel of rels) {
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    const abs = path.join(absRoot, rel);
    let st = null;
    try { st = fs.statSync(abs); } catch { /* 已删除的跟踪文件 */ }
    files.push({ path: rel, exists: Boolean(st && st.isFile()), size: st && st.isFile() ? st.size : 0 });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { mode, files };
}

function walkAll(root) {
  const out = [];
  const stack = [''];
  while (stack.length) {
    const relDir = stack.pop();
    const absDir = relDir ? path.join(root, relDir) : root;
    let entries;
    try { entries = fs.readdirSync(absDir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '.moku') continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isSymbolicLink()) continue;
      if (ent.isDirectory()) stack.push(rel);
      else if (ent.isFile()) out.push(rel);
    }
  }
  return out;
}

export function isProbablyBinary(buf) {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i += 1) if (buf[i] === 0) return true;
  return false;
}
