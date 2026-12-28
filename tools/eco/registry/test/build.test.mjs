import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  BUILD_SCRIPT,
  REPO_ROOT,
  makeFixture,
  modulesDir,
  overwriteCardFile,
  readCardFile,
  writeCard,
} from "./helpers.mjs";
import { buildRegistry } from "../lib/registry.mjs";

function cleanEnv() {
  return { ...process.env, ECO_WORKSPACE: "" };
}

test("build：生成 index.json 与 MAP.md，重复执行逐字节一致", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  writeCard(fx, "host.demo", {
    name: "演示宿主",
    kind: "host",
    layer: "host",
    home: { kind: "repo-path", value: "tools/demo" },
    related: ["tool.demo"],
  });

  const first = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(first.ok, true, JSON.stringify(first.errors, null, 2));
  assert.equal(first.wrote, true);
  assert.equal(first.count, 2);
  assert.deepEqual(first.files, ["registry/index.json", "MAP.md"]);

  const indexFile = path.join(fx.repoRoot, "registry", "index.json");
  const mapFile = path.join(fx.repoRoot, "MAP.md");
  const index1 = fs.readFileSync(indexFile);
  const map1 = fs.readFileSync(mapFile);

  // 同输入再跑：逐字节相同
  const second = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(second.ok, true, JSON.stringify(second.errors, null, 2));
  assert.equal(Buffer.compare(index1, fs.readFileSync(indexFile)), 0);
  assert.equal(Buffer.compare(map1, fs.readFileSync(mapFile)), 0);

  // 换输入的写法（缩进/键顺序）不改变输出：渲染只依赖对象语义
  const cardFile = path.join(modulesDir(fx), "tool.demo.json");
  const card = readCardFile(fx, "tool.demo.json");
  fs.writeFileSync(cardFile, JSON.stringify({ ...card, name: card.name }, null, 4), "utf8");
  const third = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(third.ok, true, JSON.stringify(third.errors, null, 2));
  assert.equal(Buffer.compare(index1, fs.readFileSync(indexFile)), 0);
  assert.equal(Buffer.compare(map1, fs.readFileSync(mapFile)), 0);

  // index 结构：按层顺序 + 层内 id 序；interfaces 数等
  const index = JSON.parse(index1.toString("utf8"));
  assert.equal(index.count, 2);
  assert.deepEqual(
    index.modules.map((m) => m.id),
    ["host.demo", "tool.demo"],
  );
  assert.equal(index.modules[0].layer, "host");
  assert.equal(index.modules[0].interfaceCount, 1);
  assert.equal(index.modules[0].capabilityCount, 1);
  assert.deepEqual(index.modules[0].related, ["tool.demo"]);
  // LF only
  assert.equal(index1.includes("\r"), false);
  assert.equal(map1.includes("\r"), false);
});

test("build：index.json 不带时间等非确定性字段", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  const result = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));
  const text = fs.readFileSync(path.join(fx.repoRoot, "registry", "index.json"), "utf8");
  const index = JSON.parse(text);
  assert.deepEqual(Object.keys(index), [
    "schemaVersion",
    "generatedBy",
    "doNotEdit",
    "source",
    "schemaRef",
    "about",
    "layerOrder",
    "count",
    "modules",
  ]);
  const moduleKeys = Object.keys(index.modules[0]);
  for (const forbidden of ["generatedAt", "builtAt", "timestamp", "date", "updatedAt"]) {
    assert.equal(moduleKeys.includes(forbidden), false);
    assert.equal(text.includes(forbidden), false);
  }
  assert.equal(index.generatedBy, "tools/eco/registry/build.mjs");
  assert.equal(index.doNotEdit, true);
});

test("build：校验不通过时不写任何生成物，错误带文件路径", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { home: { kind: "workspace-path", value: "tools/building" } });
  const result = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(result.ok, false);
  assert.equal(result.wrote, false);
  const error = result.errors.find((item) => item.code === "path-missing");
  assert.ok(error, JSON.stringify(result.errors, null, 2));
  assert.equal(error.file, "registry/modules/tool.demo.json");
  assert.match(error.message, /tools\/building/);
  assert.equal(fs.existsSync(path.join(fx.repoRoot, "registry", "index.json")), false);
  assert.equal(fs.existsSync(path.join(fx.repoRoot, "MAP.md")), false);
});

test("build：已存在的生成物在校验失败时保持原样", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  const first = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(first.ok, true, JSON.stringify(first.errors, null, 2));
  const indexFile = path.join(fx.repoRoot, "registry", "index.json");
  const before = fs.readFileSync(indexFile);

  const card = readCardFile(fx, "tool.demo.json");
  delete card.owner;
  overwriteCardFile(fx, "tool.demo.json", card);

  const second = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(second.ok, false);
  assert.equal(second.wrote, false);
  assert.ok(second.errors.some((item) => item.code === "schema"));
  assert.equal(Buffer.compare(before, fs.readFileSync(indexFile)), 0);
});

test("build：--allow-missing 让并行建设中的缺失路径降级为警告并生成产物", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { home: { kind: "workspace-path", value: "tools/building" } });
  const strict = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(strict.ok, false);
  const relaxed = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot, allowMissing: true });
  assert.equal(relaxed.ok, true, JSON.stringify(relaxed.errors, null, 2));
  assert.equal(relaxed.warnings.length, 1);
  assert.equal(relaxed.warnings[0].code, "path-missing");
  assert.equal(fs.existsSync(path.join(fx.repoRoot, "registry", "index.json")), true);
});

test("build CLI：--root 调用可用，--json 输出 {ok, errors, warnings, count}", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  const result = spawnSync(process.execPath, [BUILD_SCRIPT, "--root", fx.repoRoot, "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(result.status, 0, `stdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  const payload = JSON.parse(result.stdout);
  assert.deepEqual(Object.keys(payload).sort(), ["count", "errors", "ok", "warnings"]);
  assert.deepEqual(payload, { ok: true, errors: [], warnings: [], count: 1 });
  assert.equal(fs.existsSync(path.join(fx.repoRoot, "registry", "index.json")), true);
  assert.equal(fs.existsSync(path.join(fx.repoRoot, "MAP.md")), true);
});

test("build CLI：人读输出成功退出 0；坏卡片退出 1 且说明未写入", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { kind: "banana" });
  const result = spawnSync(process.execPath, [BUILD_SCRIPT, "--root", fx.repoRoot], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /✗ 构建失败/);
  assert.match(result.stdout, /registry\/modules\/tool\.demo\.json/);
  assert.match(result.stdout, /未写入任何生成物/);
  assert.equal(fs.existsSync(path.join(fx.repoRoot, "MAP.md")), false);
});

test("build CLI：未知参数退出 1 并给出用法", (t) => {
  const result = spawnSync(process.execPath, [BUILD_SCRIPT, "--no-such-flag"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /未知参数：--no-such-flag/);
  assert.match(result.stderr, /用法：/);
});
