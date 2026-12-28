/**
 * helpers.mjs — node:test 用的临时夹具（不碰真实登记表/真实数据；只在 os.tmpdir() 下读写）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 本工具所在 ecosystem 仓库根（test → registry → eco → tools → repo） */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
/** registry 目录（build.mjs / validate.mjs 所在处） */
export const REGISTRY_TOOL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BUILD_SCRIPT = path.join(REGISTRY_TOOL_DIR, "build.mjs");
export const VALIDATE_SCRIPT = path.join(REGISTRY_TOOL_DIR, "validate.mjs");

export const REAL_SCHEMA = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "registry", "schema.json"), "utf8"),
);

/**
 * 建一个临时「工作区 + ecosystem 仓库」夹具：
 *   <base>/warehouse/ 与 <base>/tools/whd/ 让工作区根可被自动推断；
 *   repoRoot 是 <base>/ecosystem（带 registry/schema.json 副本）；
 *   workspace-path "tools/demo" 解析到 <base>/tools/demo，
 *   repo-path "tools/demo" 解析到 <base>/ecosystem/tools/demo（两者刻意不同，便于测区分）。
 */
export function makeFixture(t, { workspaceMarkers = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "moku-registry-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repoRoot = path.join(base, "ecosystem");
  fs.mkdirSync(path.join(repoRoot, "registry", "modules"), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, "registry", "schema.json"),
    `${JSON.stringify(REAL_SCHEMA, null, 2)}\n`,
    "utf8",
  );
  if (workspaceMarkers) {
    fs.mkdirSync(path.join(base, "warehouse"), { recursive: true });
    fs.mkdirSync(path.join(base, "tools", "whd"), { recursive: true });
    fs.mkdirSync(path.join(base, "tools", "demo"), { recursive: true });
    fs.mkdirSync(path.join(repoRoot, "tools", "demo"), { recursive: true });
  }
  return { base, repoRoot, workspaceRoot: base };
}

export function baseCard(overrides = {}) {
  return {
    schemaVersion: 1,
    id: "tool.demo",
    name: "演示工具",
    kind: "tool",
    layer: "tool",
    owner: "lead",
    stability: "experimental",
    home: { kind: "workspace-path", value: "tools/demo" },
    summary: "测试夹具里的演示成员卡片，不对应真实模块。",
    interfaces: [{ type: "cli", name: "demo-cli", entry: "tools/demo/cli.mjs" }],
    contracts: ["docs/ARCHITECTURE.md"],
    capabilities: ["演示一项能力"],
    permissions: { tier: "read-only", notes: "夹具：不接触任何真实数据。" },
    verifiedWith: [],
    contribute: "改这张卡后运行 build 与 validate。",
    related: [],
    tags: ["demo"],
    sources: ["测试夹具（不是真实成员）"],
    ...overrides,
  };
}

export function modulesDir(fixture) {
  return path.join(fixture.repoRoot, "registry", "modules");
}

/** 写一张合法结构的卡（内容可被 overrides 覆盖）。 */
export function writeCard(fixture, id, overrides = {}) {
  const card = baseCard({ ...overrides, id: overrides.id ?? id });
  const file = path.join(modulesDir(fixture), `${id}.json`);
  fs.writeFileSync(file, `${JSON.stringify(card, null, 2)}\n`, "utf8");
  return { card, file };
}

/** 写任意对象/字符串到指定文件名。 */
export function writeRaw(fixture, fileName, value) {
  const file = path.join(modulesDir(fixture), fileName);
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return file;
}

export function readCardFile(fixture, fileName) {
  return JSON.parse(fs.readFileSync(path.join(modulesDir(fixture), fileName), "utf8"));
}

export function overwriteCardFile(fixture, fileName, card) {
  fs.writeFileSync(path.join(modulesDir(fixture), fileName), `${JSON.stringify(card, null, 2)}\n`, "utf8");
}
