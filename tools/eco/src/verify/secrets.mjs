/**
 * 秘密扫描（纯函数 + 目录辅助）。
 * 只返回命中位置与脱敏预览，绝不回显完整秘密。
 */
import fs from 'node:fs';
import path from 'node:path';
import { maskValue } from '../util.mjs';

const GH_TOKEN_RE = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;
const SK_KEY_RE = /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g;
const AWS_KEY_RE = /\bAKIA[0-9A-Z]{16}\b/g;
const PEM_RE = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/;
const BEARER_RE = /\bAuthorization\s*:\s*Bearer\s+([A-Za-z0-9._~+/=-]{20,})/gi;
const CRED_ASSIGN_RE = /\b(password|passwd|pwd|secret|token|api[_-]?key|apikey|access[_-]?token)\b\s*[:=]\s*["']?([^\s"'`,;)}\]]{8,})/gi;

export function looksLikePlaceholder(value) {
  const v = String(value ?? '').trim().replace(/^["']|["']$/g, '');
  if (!v) return true;
  if (/^[$<{%]/.test(v)) return true;
  if (/^<.*>$/.test(v) || /^\{\{.*\}\}$/.test(v)) return true;
  const lower = v.toLowerCase();
  if (['todo', 'redacted', 'changeme', 'placeholder', 'example', 'sample', 'dummy', 'fake', 'none', 'null', 'undefined', 'xxx', '***'].includes(lower)) return true;
  if (lower.includes('xxx') || lower.includes('redacted') || lower.includes('placeholder')
    || lower.includes('example') || lower.includes('sample') || lower.includes('dummy') || lower.includes('fake')
    || lower.includes('your_') || lower.includes('your-') || lower.includes('changeme') || lower.includes('todo')
    || lower.includes('...') || lower.includes('***')) return true;
  if (/^(.)\1+$/.test(v)) return true; // 全是同一字符
  if (/^[A-Z][A-Z0-9_]{4,}$/.test(v)) return true; // 环境变量名形态：MY_TOKEN_ENV
  return false;
}

function ghTokenPlaceholder(token) {
  const tail = token.replace(/^(gh[pousr]_|github_pat_)/, '');
  if (/^(.)\1+$/.test(tail)) return true;
  const low = tail.toLowerCase();
  return low.includes('xxx') || low.includes('example') || low.includes('redacted') || low.includes('your') || low.includes('placeholder');
}

export function looksLikeRealSecret(value) {
  const v = String(value ?? '').trim().replace(/^["']|["']$/g, '');
  if (!v || looksLikePlaceholder(v)) return false;
  // 非 ASCII（中文注释/文案）与代码表达式不是硬编码秘密
  if (/[^\x21-\x7E]/.test(v)) return false;
  if (/[(){}[\]`]/.test(v) || v.includes('=>')) return false;
  if (v.includes('?.') || v.startsWith('.') || v.endsWith('(') || v.endsWith(',')) return false;
  if (/^(process\.env|import\.meta\.env|env\.|req\.|request\.|ctx\.|cfg\.|config\.|this\.)/.test(v)) return false;
  if (v.length < 8) return false;
  // 纯标识符/变量引用（无数字）不是字面量秘密，例如 token: forgeToken / password: strongPassword
  if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(v) && !/\d/.test(v)) return false;
  // 属性访问链（无数字），例如 welcome.value.forgeToken
  if (/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)+$/.test(v) && !/\d/.test(v)) return false;
  const hasDigit = /\d/.test(v);
  const hasLetter = /[A-Za-z]/.test(v);
  const hasSymbol = /[^A-Za-z0-9]/.test(v);
  const hasMixedCase = /[a-z]/.test(v) && /[A-Z]/.test(v);
  if (v.length >= 16) return hasLetter || hasDigit;
  if (v.length >= 10 && (hasDigit || hasSymbol || hasMixedCase)) return true;
  if (v.length >= 8 && hasDigit && hasLetter) return true;
  return false;
}

const RULES = [
  {
    rule: 'private-key',
    test: (line) => {
      const m = PEM_RE.exec(line);
      return m ? [{ index: m.index, secret: m[0] }] : [];
    },
  },
  {
    rule: 'github-token',
    test: (line) => {
      const out = [];
      GH_TOKEN_RE.lastIndex = 0;
      let m;
      while ((m = GH_TOKEN_RE.exec(line))) {
        if (!ghTokenPlaceholder(m[0])) out.push({ index: m.index, secret: m[0] });
      }
      return out;
    },
  },
  {
    rule: 'api-key-sk',
    test: (line) => {
      const out = [];
      SK_KEY_RE.lastIndex = 0;
      let m;
      while ((m = SK_KEY_RE.exec(line))) {
        const tail = m[0].slice(3);
        if (/^(.)\1+$/.test(tail) || tail.toLowerCase().includes('xxx')) continue;
        out.push({ index: m.index, secret: m[0] });
      }
      return out;
    },
  },
  {
    rule: 'aws-access-key',
    test: (line) => {
      const out = [];
      AWS_KEY_RE.lastIndex = 0;
      let m;
      while ((m = AWS_KEY_RE.exec(line))) {
        if (/AKIA(.)\1+$/.test(m[0]) || m[0].includes('EXAMPLE') || m[0].includes('XXXX')) continue;
        out.push({ index: m.index, secret: m[0] });
      }
      return out;
    },
  },
  {
    rule: 'bearer-token',
    test: (line) => {
      const out = [];
      BEARER_RE.lastIndex = 0;
      let m;
      while ((m = BEARER_RE.exec(line))) {
        const val = m[1];
        if (looksLikePlaceholder(val)) continue;
        if (/^(.)\1+$/.test(val) || val.toLowerCase().includes('xxx')) continue;
        out.push({ index: m.index + m[0].length - val.length, secret: val });
      }
      return out;
    },
  },
  {
    rule: 'hardcoded-credential',
    test: (line) => {
      const out = [];
      CRED_ASSIGN_RE.lastIndex = 0;
      let m;
      while ((m = CRED_ASSIGN_RE.exec(line))) {
        const val = m[2];
        if (!looksLikeRealSecret(val)) continue;
        out.push({ index: m.index + m[0].length - val.length, secret: val });
      }
      return out;
    },
  },
];

/**
 * 扫描一段文本。
 * @returns {{file:string,line:number,column:number,rule:string,preview:string}[]}
 */
export function scanTextForSecrets(text, file = '<text>') {
  const findings = [];
  const lines = String(text ?? '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    for (const r of RULES) {
      let hits;
      try { hits = r.test(line); } catch { hits = []; }
      for (const hit of hits) {
        findings.push({
          file,
          line: i + 1,
          column: hit.index + 1,
          rule: r.rule,
          preview: maskValue(hit.secret),
        });
      }
    }
  }
  return findings;
}

function isProbablyBinary(buf) {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i += 1) if (buf[i] === 0) return true;
  return false;
}

/**
 * 扫描目录下的文件（默认递归遍历，跳过 .git / node_modules / .moku 以及超大/二进制文件）。
 * 也可传入显式文件列表（相对 root 的 POSIX 路径）。
 */
export function scanDirForSecrets(root, files = null) {
  const absRoot = path.resolve(root);
  const list = files || walkFiles(absRoot);
  const findings = [];
  for (const rel of list) {
    const abs = path.join(absRoot, rel);
    let st;
    try { st = fs.statSync(abs); } catch { continue; }
    if (!st.isFile() || st.size > 1024 * 1024) continue;
    let buf;
    try { buf = fs.readFileSync(abs); } catch { continue; }
    if (isProbablyBinary(buf)) continue;
    const text = buf.toString('utf8');
    findings.push(...scanTextForSecrets(text, rel.replace(/\\/g, '/')));
  }
  return findings;
}

export function walkFiles(root) {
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

export function scanSecretsInText(text) {
  return scanTextForSecrets(text, '<text>');
}
