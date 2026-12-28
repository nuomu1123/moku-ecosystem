/**
 * registry.mjs — 墨库生态登记表的核心纯逻辑：加载、校验、渲染索引与地图、构建产物。
 * 零第三方依赖，只用 Node 内置模块；输出对同一输入逐字节确定（不含时间戳、不依赖目录枚举顺序）。
 */
import fs from "node:fs";
import path from "node:path";
import { assertSupportedSchema, validateAgainstSchema } from "./schema-lite.mjs";
import { scanStructured, scanText } from "./secrets.mjs";

export const MODULES_DIR = "registry/modules";
export const SCHEMA_PATH = "registry/schema.json";
export const INDEX_PATH = "registry/index.json";
export const MAP_PATH = "MAP.md";

export const MODULE_ID_PATTERN = /^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9-]*)*$/;

export const BUILD_COMMAND = "node tools/eco/registry/build.mjs";
export const VALIDATE_COMMAND = "node tools/eco/registry/validate.mjs";

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function finding(code, file, message) {
  return { code, file, message };
}

/* ---------------------------------- schema ---------------------------------- */

/**
 * 读取并自检 <root>/registry/schema.json。
 * @returns {{schema: object|null, error: string|null}}
 */
export function loadSchema(root) {
  const file = path.join(root, SCHEMA_PATH);
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    return {
      schema: null,
      error: `登记卡 schema 读取失败（${SCHEMA_PATH}）：${error && error.code ? error.code : error.message}`,
    };
  }
  try {
    const schema = JSON.parse(text);
    assertSupportedSchema(schema);
    return { schema, error: null };
  } catch (error) {
    return { schema: null, error: `登记卡 schema 无效（${SCHEMA_PATH}）：${error.message}` };
  }
}

/* ------------------------------- workspace root ------------------------------ */

export function isWorkspaceRoot(dir) {
  try {
    return (
      fs.statSync(path.join(dir, "warehouse")).isDirectory() &&
      fs.statSync(path.join(dir, "tools", "whd")).isDirectory()
    );
  } catch {
    return false;
  }
}

/**
 * 从 repoRoot 起向上找「工作区根」：同时含 warehouse/ 与 tools/whd/ 的目录。
 * 这样在 ecosystem 根、fork 目录（.moku/work/<agent>/ecosystem）里都能找到本机工作区。
 */
export function inferWorkspaceRoot(repoRoot) {
  let dir = path.resolve(repoRoot);
  for (let depth = 0; depth < 64; depth += 1) {
    if (isWorkspaceRoot(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/* ------------------------------ location helpers ----------------------------- */

/**
 * 校验 home.value（workspace-path / repo-path）：必须是正斜杠相对路径，禁止盘符/绝对路径/反斜杠/..
 * @returns {string|null} 错误原因；null 表示合法
 */
export function checkRelativePathValue(value) {
  if (typeof value !== "string" || value.length === 0) return "路径为空";
  if (value.includes("\0")) return "路径包含 NUL 字符";
  if (value.includes("\\")) return "必须使用正斜杠 / 分隔（禁止反斜杠）";
  if (/^[A-Za-z]:/.test(value)) return "禁止盘符或绝对路径";
  if (value.startsWith("/")) return "禁止绝对路径（不得以 / 开头）";
  const segments = value.split("/");
  if (segments.some((segment) => segment === "")) {
    return "不允许空路径段（开头、结尾或连续的 /）";
  }
  if (segments.includes("..")) return "禁止路径穿越（不允许 .. 段）";
  if (segments.length > 1 && segments[0] === ".") {
    return "不允许以 ./ 开头；相对根目录的路径直接写 ./ 之后的部分";
  }
  if (segments.length > 1 && segments.includes(".")) return "不允许中间出现 . 段";
  if (segments.some((segment) => /[\u0000-\u001f<>:"|?*]/.test(segment))) {
    return '路径段包含非法字符（控制字符或 < > : " | ? *）';
  }
  return null;
}

function collectSecretFindings(raw, value) {
  const findings = [];
  const seenIds = new Set();
  if (value !== null && typeof value === "object") {
    for (const hit of scanStructured(value)) {
      if (seenIds.has(hit.id)) continue;
      seenIds.add(hit.id);
      findings.push({ id: hit.id, label: hit.label, where: `字段 ${hit.path}` });
    }
  }
  for (const hit of scanText(raw)) {
    if (seenIds.has(hit.id)) continue;
    seenIds.add(hit.id);
    findings.push({ id: hit.id, label: hit.label, where: "原文" });
  }
  return findings;
}

/* ---------------------------------- loading ---------------------------------- */

/**
 * 读取 registry/modules 下的 *.json 文件清单（只读一层；忽略点文件与非 .json 文件）。
 */
export function readModuleFiles(root) {
  const dir = path.join(root, MODULES_DIR);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    return { dir, files: [], ignored: [], missing: true, error: error.code || error.message };
  }
  const files = [];
  const ignored = [];
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (entry.isDirectory()) {
      ignored.push(`${entry.name}/`);
      continue;
    }
    if (!entry.name.endsWith(".json")) {
      ignored.push(entry.name);
      continue;
    }
    files.push(entry.name);
  }
  files.sort(compareText);
  ignored.sort(compareText);
  return { dir, files, ignored, missing: false, error: null };
}

/* -------------------------------- validation --------------------------------- */

/**
 * 校验登记表。纯只读，不写文件。
 *
 * @param {object} options
 * @param {string} options.root              ecosystem 仓库根（--root）
 * @param {string|null} [options.workspaceRoot] 工作区根（workspace-path 的解析基准）；省略则自动推断
 * @param {boolean} [options.allowMissing=false] 并行建设中缺失的本地路径降级为警告（默认严格失败）
 * @param {boolean} [options.checkFreshness=true] 检查 index.json / MAP.md 是否与 build 输出一致
 * @returns {{ok: boolean, errors: object[], warnings: object[], count: number, modules: object[], workspaceRoot: string|null}}
 */
export function validateRegistry({
  root,
  workspaceRoot = null,
  allowMissing = false,
  checkFreshness = true,
} = {}) {
  if (typeof root !== "string" || root.length === 0) {
    throw new TypeError("validateRegistry 需要 root（ecosystem 仓库根）");
  }
  const repoRoot = path.resolve(root);
  const resolvedWorkspace = workspaceRoot ? path.resolve(workspaceRoot) : inferWorkspaceRoot(repoRoot);

  const errors = [];
  const warnings = [];

  const schemaInfo = loadSchema(repoRoot);
  const schema = schemaInfo.schema;
  if (schemaInfo.error) {
    errors.push(finding("schema-invalid", SCHEMA_PATH, schemaInfo.error));
  }

  const listing = readModuleFiles(repoRoot);
  if (listing.missing) {
    errors.push(
      finding("modules-dir-missing", MODULES_DIR, `登记目录不存在或不可读：${listing.error}`),
    );
    return {
      ok: false,
      errors,
      warnings,
      count: 0,
      modules: [],
      workspaceRoot: resolvedWorkspace,
    };
  }
  for (const ignoredName of listing.ignored) {
    warnings.push(
      finding(
        "file-ignored",
        `${MODULES_DIR}/${ignoredName}`,
        "登记目录只读取 *.json 文件；此文件/目录被忽略",
      ),
    );
  }

  /** @type {{file: string, fileName: string, card: object|null}[]} */
  const records = [];

  for (const fileName of listing.files) {
    const rel = `${MODULES_DIR}/${fileName}`;
    const full = path.join(listing.dir, fileName);

    let raw;
    try {
      raw = fs.readFileSync(full, "utf8");
    } catch (error) {
      errors.push(finding("read-failed", rel, `读取失败：${error.code || error.message}`));
      continue;
    }

    let parsed;
    let parseOk = true;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      parseOk = false;
      errors.push(finding("json-parse", rel, `JSON 解析失败：${error.message}`));
    }

    for (const hit of collectSecretFindings(raw, parseOk ? parsed : null)) {
      errors.push(
        finding(
          "secret",
          rel,
          `疑似秘密：${hit.label}（规则 ${hit.id}，${hit.where}）——禁止把凭据写进登记卡，只写变量名/占位符`,
        ),
      );
    }

    if (!parseOk) {
      continue;
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      errors.push(finding("schema", rel, "$：登记卡必须是 JSON 对象"));
      continue;
    }

    records.push({ file: rel, fileName, card: parsed });

    if (schema) {
      for (const err of validateAgainstSchema(schema, parsed)) {
        errors.push(finding("schema", rel, `${err.path}：${err.message}`));
      }
    }

    if (typeof parsed.id === "string" && MODULE_ID_PATTERN.test(parsed.id) && fileName !== `${parsed.id}.json`) {
      errors.push(
        finding(
          "filename-mismatch",
          rel,
          `文件名 ${fileName} 与卡片 id "${parsed.id}" 不一致（应为 ${parsed.id}.json）`,
        ),
      );
    }
  }

  /** @type {{file: string, card: object}[]} */
  const validCards = [];
  for (const record of records) {
    const card = record.card;
    if (typeof card.id === "string" && MODULE_ID_PATTERN.test(card.id)) {
      validCards.push({ file: record.file, card });
    }
  }

  // id 唯一
  const firstFileById = new Map();
  for (const { file, card } of validCards) {
    if (firstFileById.has(card.id)) {
      errors.push(
        finding("duplicate-id", file, `id 重复："${card.id}" 已在 ${firstFileById.get(card.id)} 登记`),
      );
    } else {
      firstFileById.set(card.id, file);
    }
  }
  const ids = new Set(validCards.map(({ card }) => card.id));

  for (const { file, card } of validCards) {
    // related 引用
    if (Array.isArray(card.related)) {
      for (const ref of card.related) {
        if (typeof ref !== "string") continue;
        if (ref === card.id) {
          errors.push(finding("related-self", file, `related 不能引用自身："${ref}"`));
          continue;
        }
        if (!ids.has(ref)) {
          errors.push(finding("related-missing", file, `related 引用了未登记的 id："${ref}"`));
        }
      }
    }

    // home 语义校验
    const home = card.home;
    if (home === null || typeof home !== "object" || typeof home.kind !== "string" || typeof home.value !== "string") {
      continue; // 结构问题由 schema 校验报告
    }
    if (home.kind === "url") {
      if (!/^https?:\/\/\S+$/.test(home.value)) {
        errors.push(
          finding("location-invalid", file, `home.value 不是合法的 http/https URL：${JSON.stringify(home.value)}`),
        );
      }
      continue;
    }
    if (home.kind !== "workspace-path" && home.kind !== "repo-path") continue;

    const invalid = checkRelativePathValue(home.value);
    if (invalid) {
      errors.push(
        finding(
          "path-invalid",
          file,
          `home.value ${JSON.stringify(home.value)} 非法：${invalid}（home.kind=${home.kind}）`,
        ),
      );
      continue;
    }

    const isWorkspace = home.kind === "workspace-path";
    const base = isWorkspace ? resolvedWorkspace : repoRoot;
    if (!base) {
      // 不是「路径不存在」，而是「根本不在本机工作区里」（例如 GitHub Actions 的干净 checkout）：
      // 本机路径不在仓库内容里、无法核验，记警告并跳过；一旦能识别到工作区根，就按严格模式检查存在性。
      warnings.push(
        finding(
          "workspace-root-unknown",
          file,
          `无法推断工作区根（向上没有同时含 warehouse/ 与 tools/whd/ 的目录），跳过本机 ${home.kind} ${JSON.stringify(home.value)} 的存在性校验；在本机工作区里校验请用 --workspace <dir>（或环境变量 ECO_WORKSPACE）`,
        ),
      );
      continue;
    }
    const candidate =
      home.value === "." ? base : path.resolve(base, ...home.value.split("/"));
    const inside = candidate === base || candidate.startsWith(base + path.sep);
    if (!inside) {
      errors.push(
        finding(
          "path-traversal",
          file,
          `home.value ${JSON.stringify(home.value)} 解析后越出${isWorkspace ? "工作区" : "仓库"}根目录，禁止路径穿越`,
        ),
      );
      continue;
    }
    if (!fs.existsSync(candidate)) {
      const target = allowMissing ? warnings : errors;
      const baseName = isWorkspace ? "工作区根" : "ecosystem 仓库根";
      const hint = allowMissing
        ? "（已按 --allow-missing 降级为警告；路径就绪后请去掉该开关再验）"
        : "（并行建设中可先加 --allow-missing；就绪后务必去掉）";
      target.push(
        finding(
          "path-missing",
          file,
          `本地路径不存在：${home.kind} ${JSON.stringify(home.value)}（相对${baseName}）${hint}`,
        ),
      );
    }
  }

  const cards = validCards.map(({ card }) => card);
  const sorted = sortModules(cards, schema);

  // 生成物新鲜度：只有卡片无结构性/路径错误时才比较，避免把 build 的阻塞错误刷屏
  if (checkFreshness && schema && errors.length === 0) {
    const expectedIndex = renderIndex(sorted, schema);
    const expectedMap = renderMap(sorted, schema);
    checkGeneratedFile(repoRoot, INDEX_PATH, expectedIndex, errors, "stale-index", BUILD_COMMAND);
    checkGeneratedFile(repoRoot, MAP_PATH, expectedMap, errors, "stale-map", BUILD_COMMAND);
  }

  if (records.length === 0 && errors.length === 0) {
    warnings.push(finding("empty-registry", MODULES_DIR, "登记目录里还没有任何 *.json 登记卡"));
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    count: records.length,
    modules: sorted,
    workspaceRoot: resolvedWorkspace,
  };
}

function checkGeneratedFile(repoRoot, relPath, expected, errors, code, rebuildCommand) {
  const full = path.join(repoRoot, ...relPath.split("/"));
  let actual;
  try {
    actual = fs.readFileSync(full, "utf8");
  } catch {
    errors.push(
      finding(code, relPath, `生成物不存在；请运行 ${rebuildCommand} 生成（不要手写/手改）`),
    );
    return;
  }
  const normalize = (text) => text.replace(/\r\n/g, "\n");
  if (normalize(actual) !== normalize(expected)) {
    errors.push(
      finding(
        code,
        relPath,
        `生成物与 build 输出不一致（已过期或被手改）；请运行 ${rebuildCommand} 重新生成`,
      ),
    );
  }
}

/* --------------------------------- rendering --------------------------------- */

/**
 * 按 schema.x-layerOrder 的层顺序、层内按 id 码点序排序（确定性）。
 */
export function sortModules(cards, schema) {
  const order = Array.isArray(schema && schema["x-layerOrder"]) ? schema["x-layerOrder"] : [];
  const rank = (layer) => {
    const index = order.indexOf(layer);
    return index === -1 ? order.length : index;
  };
  return [...cards].sort((a, b) => {
    const diff = rank(a.layer) - rank(b.layer);
    if (diff !== 0) return diff;
    return compareText(a.id, b.id);
  });
}

/**
 * 渲染 registry/index.json 的文本（2 空格缩进、LF 换行、无时间戳）。
 */
export function renderIndex(sortedCards, schema) {
  const layerOrder = Array.isArray(schema && schema["x-layerOrder"]) ? [...schema["x-layerOrder"]] : [];
  const index = {
    schemaVersion: 1,
    generatedBy: "tools/eco/registry/build.mjs",
    doNotEdit: true,
    source: "registry/modules/*.json",
    schemaRef: SCHEMA_PATH,
    about:
      "墨库生态登记索引（生成物，请勿手改）。修改 registry/modules/<id>.json 后运行 node tools/eco/registry/build.mjs。",
    layerOrder,
    count: sortedCards.length,
    modules: sortedCards.map((card) => ({
      id: card.id,
      name: card.name,
      kind: card.kind,
      layer: card.layer,
      owner: card.owner,
      stability: card.stability,
      home: { kind: card.home.kind, value: card.home.value },
      summary: card.summary,
      interfaceCount: card.interfaces.length,
      capabilityCount: card.capabilities.length,
      related: [...card.related].sort(compareText),
      tags: [...card.tags].sort(compareText),
    })),
  };
  return `${JSON.stringify(index, null, 2)}\n`;
}

function escapeCell(text) {
  return String(text).replace(/\r?\n/g, " ").replace(/\|/g, "\\|").trim();
}

function inlineCode(text) {
  return `\`${escapeCell(text).replace(/`/g, "'")}\``;
}

/**
 * 渲染 MAP.md 的文本：全部模块清单来自卡片，层说明/图例来自 schema.json 的 x-* 字段。
 */
export function renderMap(sortedCards, schema) {
  const layers = (schema && schema["x-layers"]) || {};
  const layerOrder = Array.isArray(schema && schema["x-layerOrder"]) ? [...schema["x-layerOrder"]] : [];
  const stabilityLegend = (schema && schema["x-stability"]) || {};
  const locationLegend = (schema && schema["x-location"]) || {};

  const extraLayers = [...new Set(sortedCards.map((card) => card.layer))].filter(
    (layer) => !layerOrder.includes(layer),
  );
  const order = [...layerOrder, ...extraLayers];

  const lines = [];
  lines.push("# 墨库生态地图（MAP）");
  lines.push("");
  lines.push("> 由 `tools/eco/registry/build.mjs` 自动生成，**请勿手改**。");
  lines.push(
    `> 数据源：\`registry/modules/*.json\`（当前 ${sortedCards.length} 张登记卡）；机器可读索引：\`registry/index.json\`；字段定义与图例原文：\`registry/schema.json\`。`,
  );
  lines.push("");

  lines.push("## 图例");
  lines.push("");
  lines.push("### 层（layer）");
  lines.push("");
  lines.push("| 层 | 说明 |");
  lines.push("| --- | --- |");
  for (const layer of order) {
    const meta = layers[layer] || {};
    const title = meta.title ? `**${escapeCell(meta.title)}** · ` : "";
    const description = meta.description ? escapeCell(meta.description) : "（schema.json 的 x-layers 未提供说明）";
    lines.push(`| \`${layer}\` | ${title}${description} |`);
  }
  lines.push("");

  lines.push("### 稳定性（stability）");
  lines.push("");
  lines.push("| 值 | 含义 |");
  lines.push("| --- | --- |");
  for (const [key, value] of Object.entries(stabilityLegend)) {
    lines.push(`| \`${escapeCell(key)}\` | ${escapeCell(value)} |`);
  }
  lines.push("");

  lines.push("### 位置（home.kind）");
  lines.push("");
  lines.push("| 值 | 含义 |");
  lines.push("| --- | --- |");
  for (const [key, value] of Object.entries(locationLegend)) {
    lines.push(`| \`${escapeCell(key)}\` | ${escapeCell(value)} |`);
  }
  lines.push("");

  lines.push("### 表格列");
  lines.push("");
  lines.push("- **模块**：`id`，链接到登记卡 `registry/modules/<id>.json`。");
  lines.push("- **类型 / 稳定性 / 归属**：`kind` / `stability` / `owner`。");
  lines.push("- **位置**：`home.kind` + `home.value`。");
  lines.push("- **接口**：`interfaces` 的 `type：name`（具体 `entry` 见卡片）。");
  lines.push("- **说明**：`summary`；每层表格后的**备注**列表来自该层卡片的 `notes`（没有 `notes` 的卡片不出现）。");
  lines.push("");

  for (const layer of order) {
    const inLayer = sortedCards.filter((card) => card.layer === layer);
    if (inLayer.length === 0) continue;
    const meta = layers[layer] || {};
    lines.push(`## ${meta.title ? `${meta.title} · ` : ""}${layer}（${inLayer.length}）`);
    lines.push("");
    if (meta.description) {
      lines.push(escapeCell(meta.description));
      lines.push("");
    }
    lines.push("| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |");
    lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
    for (const card of inLayer) {
      const interfaces = card.interfaces
        .map((item) => `${item.type}：${item.name}`)
        .join("；");
      lines.push(
        [
          "",
          `[${inlineCode(card.id)}](registry/modules/${card.id}.json)`,
          escapeCell(card.name),
          escapeCell(card.kind),
          escapeCell(card.stability),
          escapeCell(card.owner),
          `${inlineCode(card.home.kind)} ${inlineCode(card.home.value)}`,
          escapeCell(interfaces),
          escapeCell(card.summary),
          "",
        ].join(" | ").trim(),
      );
    }
    lines.push("");
    const withNotes = inLayer.filter((card) => typeof card.notes === "string" && card.notes.length > 0);
    if (withNotes.length > 0) {
      lines.push("**备注（来自卡片 notes）**");
      lines.push("");
      for (const card of withNotes) {
        lines.push(`- \`${card.id}\`：${escapeCell(card.notes)}`);
      }
      lines.push("");
    }
  }

  lines.push("---");
  lines.push("");
  lines.push(
    `> 新增或修改成员：编辑 \`registry/modules/<id>.json\`，然后运行 \`${BUILD_COMMAND}\` 与 \`${VALIDATE_COMMAND}\`。字段解释与流程见 \`registry/README.md\`。`,
  );
  lines.push("");
  return lines.join("\n");
}

/* ---------------------------------- building --------------------------------- */

/**
 * 校验并生成 registry/index.json 与 MAP.md。校验不通过时不写任何文件。
 * @returns {{ok: boolean, errors: object[], warnings: object[], count: number, wrote: boolean, files: string[]}}
 */
export function buildRegistry({ root, workspaceRoot = null, allowMissing = false } = {}) {
  if (typeof root !== "string" || root.length === 0) {
    throw new TypeError("buildRegistry 需要 root（ecosystem 仓库根）");
  }
  const repoRoot = path.resolve(root);
  const result = validateRegistry({
    root: repoRoot,
    workspaceRoot,
    allowMissing,
    checkFreshness: false,
  });
  if (!result.ok) {
    return {
      ok: false,
      errors: result.errors,
      warnings: result.warnings,
      count: result.count,
      wrote: false,
      files: [],
    };
  }
  const schemaInfo = loadSchema(repoRoot);
  if (schemaInfo.error || !schemaInfo.schema) {
    return {
      ok: false,
      errors: [finding("schema-invalid", SCHEMA_PATH, schemaInfo.error || "登记卡 schema 不可用")],
      warnings: result.warnings,
      count: result.count,
      wrote: false,
      files: [],
    };
  }
  const sorted = sortModules(result.modules, schemaInfo.schema);
  const index = renderIndex(sorted, schemaInfo.schema);
  const map = renderMap(sorted, schemaInfo.schema);

  fs.mkdirSync(path.join(repoRoot, "registry"), { recursive: true });
  fs.writeFileSync(path.join(repoRoot, ...INDEX_PATH.split("/")), index, "utf8");
  fs.writeFileSync(path.join(repoRoot, ...MAP_PATH.split("/")), map, "utf8");
  return {
    ok: true,
    errors: [],
    warnings: result.warnings,
    count: result.count,
    wrote: true,
    files: [INDEX_PATH, MAP_PATH],
  };
}
