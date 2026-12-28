/**
 * 本地秘密文件的“合并写”工具：
 *   forge-tokens.json / forge-accounts.json 的既有结构可能是扁平 map，
 *   也可能包在 { tokens: {...} } / { accounts: {...} } 里；两种都兼容并保持原结构。
 * 永远原子写、权限 0600；解析失败时拒绝覆盖（不静默清空）。
 */
import { CliError, atomicWriteFileSync, readJsonFileIfExists, ensureDir } from './util.mjs';

function locateContainer(file, containerKeys) {
  const r = readJsonFileIfExists(file);
  if (!r.exists) return { exists: false, root: {}, container: null, containerKey: null, error: null };
  if (r.error || !r.value || typeof r.value !== 'object' || Array.isArray(r.value)) {
    return { exists: true, root: null, container: null, containerKey: null, error: r.error || new Error('文件不是 JSON 对象') };
  }
  for (const k of containerKeys) {
    if (r.value[k] && typeof r.value[k] === 'object' && !Array.isArray(r.value[k])) {
      return { exists: true, root: r.value, container: r.value[k], containerKey: k, error: null };
    }
  }
  return { exists: true, root: r.value, container: r.value, containerKey: null, error: null };
}

export function readMapFile(file, containerKeys) {
  const loc = locateContainer(file, containerKeys);
  if (loc.error) {
    throw new CliError(`无法读取 ${file}：${loc.error.message}（为避免破坏已有秘密，已停止写入）`, { code: 'secrets_file_corrupt' });
  }
  return loc;
}

/**
 * 合并写入一个键值到秘密 map 文件。
 * @returns {{file:string, created:boolean, updatedContainer:string|null}}
 */
export function mergeMapEntry(file, containerKeys, key, value, { mode = 0o600 } = {}) {
  ensureDir(requireDirname(file), 0o700);
  const fresh = !readJsonFileIfExists(file).exists;
  const loc = readMapFile(file, containerKeys);
  const root = loc.root || {};
  const target = loc.containerKey ? root[loc.containerKey] : root;
  target[key] = value;
  atomicWriteFileSync(file, `${JSON.stringify(root, null, 2)}\n`, { mode });
  return { file, created: fresh, containerKey: loc.containerKey };
}

/**
 * 原地更新已存在条目（不存在则新建）。
 */
export function patchMapEntry(file, containerKeys, key, patch) {
  ensureDir(requireDirname(file), 0o700);
  const loc = readMapFile(file, containerKeys);
  const root = loc.root || {};
  const target = loc.containerKey ? root[loc.containerKey] : root;
  const prev = target[key];
  target[key] = prev && typeof prev === 'object' ? { ...prev, ...patch } : { ...patch };
  atomicWriteFileSync(file, `${JSON.stringify(root, null, 2)}\n`, { mode: 0o600 });
  return { file, value: target[key] };
}

function requireDirname(file) {
  return file.replace(/[\\/][^\\/]+$/, '') || '.';
}

export function safeParseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return { ok: false, error: e };
  }
}
