import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  REPO_ROOT,
  VALIDATE_SCRIPT,
  makeFixture,
  overwriteCardFile,
  readCardFile,
  writeCard,
  writeRaw,
} from "./helpers.mjs";
import { buildRegistry, inferWorkspaceRoot, validateRegistry } from "../lib/registry.mjs";

function cleanEnv() {
  return { ...process.env, ECO_WORKSPACE: "" };
}

/** 负例单测不关心生成物新鲜度，默认关掉它，只聚焦被测规则。 */
function validate(fx, overrides = {}) {
  return validateRegistry({
    root: fx.repoRoot,
    workspaceRoot: fx.workspaceRoot,
    checkFreshness: false,
    ...overrides,
  });
}

function freshFixture(t, cards = [{ id: "tool.demo" }]) {
  const fx = makeFixture(t);
  for (const item of cards) writeCard(fx, item.id, item.overrides ?? {});
  const built = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(built.ok, true, JSON.stringify(built.errors, null, 2));
  return fx;
}

test("validate：合法登记表通过；--json 输出严格为 {ok, errors, warnings, count}", (t) => {
  const fx = freshFixture(t);
  const result = validateRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.count, 1);
  assert.equal(result.modules[0].id, "tool.demo");

  const cli = spawnSync(process.execPath, [VALIDATE_SCRIPT, "--root", fx.repoRoot, "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(cli.status, 0, `stdout:\n${cli.stdout}\nstderr:\n${cli.stderr}`);
  const payload = JSON.parse(cli.stdout);
  assert.deepEqual(Object.keys(payload).sort(), ["count", "errors", "ok", "warnings"]);
  assert.deepEqual(payload, { ok: true, errors: [], warnings: [], count: 1 });
});

test("validate：缺必填字段（owner）被拒绝，错误带文件路径与字段路径", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  const card = readCardFile(fx, "tool.demo.json");
  delete card.owner;
  overwriteCardFile(fx, "tool.demo.json", card);

  const result = validate(fx);
  assert.equal(result.ok, false);
  const error = result.errors.find((item) => item.code === "schema" && item.message.includes("$.owner"));
  assert.ok(error, JSON.stringify(result.errors, null, 2));
  assert.equal(error.file, "registry/modules/tool.demo.json");
  assert.match(error.message, /缺少必填字段/);
});

test("validate：坏枚举（kind / layer / stability）被拒绝", (t) => {
  for (const [field, bad] of [
    ["kind", "banana"],
    ["layer", "nowhere"],
    ["stability", "forever"],
  ]) {
    const fx = makeFixture(t);
    writeCard(fx, "tool.demo", { [field]: bad });
    const result = validate(fx);
    assert.equal(result.ok, false, `${field}=${bad} 应被拒绝`);
    const error = result.errors.find(
      (item) => item.code === "schema" && item.message.includes(`$.${field}`),
    );
    assert.ok(error, `${field}: ${JSON.stringify(result.errors, null, 2)}`);
    assert.match(error.message, /不在允许的枚举内/);
  }
});

test("validate：重复 id（不同文件名）被拒绝", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  // 文件名按码点排序在 tool.demo.json 之后，因此重复 id 会在 z-copy.json 上被报出
  writeRaw(fx, "z-copy.json", readCardFile(fx, "tool.demo.json"));

  const result = validate(fx);
  assert.equal(result.ok, false);
  const error = result.errors.find((item) => item.code === "duplicate-id");
  assert.ok(error, JSON.stringify(result.errors, null, 2));
  assert.equal(error.file, "registry/modules/z-copy.json");
  assert.match(error.message, /id 重复/);
  assert.match(error.message, /tool\.demo/);
});

test("validate：文件名与卡片 id 必须一致", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  writeRaw(fx, "wrong-name.json", readCardFile(fx, "tool.demo.json"));

  const result = validate(fx);
  const error = result.errors.find((item) => item.code === "filename-mismatch");
  assert.ok(error, JSON.stringify(result.errors, null, 2));
  assert.equal(error.file, "registry/modules/wrong-name.json");
  assert.match(error.message, /应为 tool\.demo\.json/);
});

test("validate：悬空 related 与自引用被拒绝", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { related: ["ghost.missing", "tool.demo"] });
  const result = validate(fx);
  assert.equal(result.ok, false);
  const missing = result.errors.find((item) => item.code === "related-missing");
  assert.ok(missing, JSON.stringify(result.errors, null, 2));
  assert.match(missing.message, /ghost\.missing/);
  const self = result.errors.find((item) => item.code === "related-self");
  assert.ok(self, JSON.stringify(result.errors, null, 2));

  // 引用存在时通过
  const fx2 = makeFixture(t);
  writeCard(fx2, "tool.demo", { related: ["host.demo"] });
  writeCard(fx2, "host.demo", {
    name: "演示宿主",
    kind: "host",
    layer: "host",
    home: { kind: "repo-path", value: "tools/demo" },
  });
  assert.equal(validate(fx2).ok, true, JSON.stringify(validate(fx2).errors, null, 2));
});

test("validate：秘密扫描拒绝 GitHub 令牌 / sk 形态密钥 / PEM 私钥，且不回显秘密", (t) => {
  const secrets = [
    { label: "api-key-sk", value: ["s", "k-", "Q7x".repeat(8)].join("") },
    { label: "github-token", value: ["ghp", "_", "A1b2".repeat(9)].join("") },
    {
      label: "private-key-pem",
      value: ["-----BEGIN ", "PRIVATE KEY-----", "\nMIIBfake\n-----END ", "PRIVATE KEY-----"].join(""),
    },
  ];
  for (const secret of secrets) {
    const fx = makeFixture(t);
    writeCard(fx, "tool.demo", { notes: `误放的凭据：${secret.value}` });
    const result = validate(fx);
    assert.equal(result.ok, false, `${secret.label} 应被拒绝`);
    const error = result.errors.find((item) => item.code === "secret");
    assert.ok(error, `${secret.label}: ${JSON.stringify(result.errors, null, 2)}`);
    assert.match(error.message, new RegExp(secret.label));
    assert.equal(error.message.includes(secret.value), false, "错误信息不得回显秘密原文");
    assert.equal(error.file, "registry/modules/tool.demo.json");
  }
});

test("validate：允许占位符（$VAR / <token> / TODO）", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", {
    notes: "凭据只写 $ECO_FORGE_TOKEN、<token> 或 TODO；Bearer <placeholder> 不算秘密。",
  });
  const result = validate(fx);
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));
});

test("validate：不存在的 workspace-path 与 repo-path 默认报错（路径信息带 kind）", (t) => {
  const fx1 = makeFixture(t);
  writeCard(fx1, "tool.demo", { home: { kind: "workspace-path", value: "tools/missing" } });
  const r1 = validate(fx1);
  assert.equal(r1.ok, false);
  const e1 = r1.errors.find((item) => item.code === "path-missing");
  assert.ok(e1, JSON.stringify(r1.errors, null, 2));
  assert.match(e1.message, /相对工作区根/);
  assert.match(e1.message, /tools\/missing/);
  assert.equal(e1.file, "registry/modules/tool.demo.json");

  const fx2 = makeFixture(t);
  writeCard(fx2, "tool.demo", { home: { kind: "repo-path", value: "tools/missing" } });
  const r2 = validate(fx2);
  assert.equal(r2.ok, false);
  const e2 = r2.errors.find((item) => item.code === "path-missing");
  assert.ok(e2, JSON.stringify(r2.errors, null, 2));
  assert.match(e2.message, /相对ecosystem 仓库根/);

  // 两种 kind 的“存在”各自相对正确的根：夹具里刻意把两者放成不同目录
  const fx3 = makeFixture(t);
  fs.rmSync(path.join(fx3.repoRoot, "tools", "demo"), { recursive: true, force: true });
  writeCard(fx3, "tool.demo", { home: { kind: "workspace-path", value: "tools/demo" } });
  assert.equal(validate(fx3).ok, true, JSON.stringify(validate(fx3).errors, null, 2));

  const fx4 = makeFixture(t);
  fs.rmSync(path.join(fx4.base, "tools", "demo"), { recursive: true, force: true });
  writeCard(fx4, "tool.demo", { home: { kind: "workspace-path", value: "tools/demo" } });
  const r4 = validate(fx4);
  assert.equal(r4.ok, false);
  assert.ok(r4.errors.some((item) => item.code === "path-missing"));
  // 换成 repo-path 则存在
  writeCard(fx4, "tool.demo", { home: { kind: "repo-path", value: "tools/demo" } });
  assert.equal(validate(fx4).ok, true, JSON.stringify(validate(fx4).errors, null, 2));
});

test("validate：路径穿越 / 绝对路径 / 盘符 / 反斜杠 / . 段一律 path-invalid", (t) => {
  const badValues = [
    "../outside",
    "tools/../../outside",
    "/etc/passwd",
    "C:/Windows/System32",
    "tools\\demo",
    "tools/./demo",
    "./tools/demo",
    "tools//demo",
    "tools/demo/",
    "tools/..",
  ];
  for (const bad of badValues) {
    const fx = makeFixture(t);
    // 让「如果天真解析就会命中」的目录真实存在，确保是被规则挡下而不是碰巧不存在
    fs.mkdirSync(path.join(fx.base, "outside"), { recursive: true });
    writeCard(fx, "tool.demo", { home: { kind: "workspace-path", value: bad } });
    const result = validate(fx);
    assert.equal(result.ok, false, `${bad} 应被拒绝`);
    const error = result.errors.find((item) => item.code === "path-invalid");
    assert.ok(error, `${bad}: ${JSON.stringify(result.errors, null, 2)}`);
    assert.equal(error.file, "registry/modules/tool.demo.json");
  }

  // repo-path 同样受约束
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { home: { kind: "repo-path", value: "../outside" } });
  const result = validate(fx);
  assert.ok(result.errors.some((item) => item.code === "path-invalid"));
});

test("validate：url 只接受 http/https；upstream 不检查本机路径", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.good", {
    home: { kind: "url", value: "https://example.invalid/public" },
  });
  writeCard(fx, "ext.good", {
    name: "上游示例",
    kind: "mirror",
    layer: "external",
    home: { kind: "upstream", value: "@example/not-installed@9.9.9" },
  });
  assert.equal(validate(fx).ok, true, JSON.stringify(validate(fx).errors, null, 2));

  const fx2 = makeFixture(t);
  writeCard(fx2, "tool.bad", { home: { kind: "url", value: "ftp://example.invalid/x" } });
  const result = validate(fx2);
  assert.ok(result.errors.some((item) => item.code === "location-invalid"));
});

test("validate：--allow-missing 把缺失路径降级为警告；CLI 同样支持", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { home: { kind: "workspace-path", value: "tools/building" } });

  const strict = validate(fx);
  assert.equal(strict.ok, false);
  assert.ok(strict.errors.some((item) => item.code === "path-missing"));

  const relaxed = validate(fx, { allowMissing: true });
  assert.equal(relaxed.ok, true, JSON.stringify(relaxed.errors, null, 2));
  assert.deepEqual(relaxed.errors, []);
  assert.equal(relaxed.warnings.length, 1);
  assert.equal(relaxed.warnings[0].code, "path-missing");

  // 用 --allow-missing 构建出生成物后，CLI 带同样开关应通过（含新鲜度检查）
  const built = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot, allowMissing: true });
  assert.equal(built.ok, true, JSON.stringify(built.errors, null, 2));

  const cliStrict = spawnSync(process.execPath, [VALIDATE_SCRIPT, "--root", fx.repoRoot], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(cliStrict.status, 1);
  assert.match(cliStrict.stdout, /path-missing/);

  const cliRelaxed = spawnSync(
    process.execPath,
    [VALIDATE_SCRIPT, "--root", fx.repoRoot, "--allow-missing", "--json"],
    { cwd: REPO_ROOT, encoding: "utf8", env: cleanEnv() },
  );
  assert.equal(cliRelaxed.status, 0, `stdout:\n${cliRelaxed.stdout}\nstderr:\n${cliRelaxed.stderr}`);
  const payload = JSON.parse(cliRelaxed.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.warnings[0].code, "path-missing");
});

test("validate：推断不到工作区根（如 CI checkout）时跳过本机路径并警告；能推断或有 --workspace 时严格校验", (t) => {
  const fx = makeFixture(t, { workspaceMarkers: false });
  writeCard(fx, "tool.demo", { home: { kind: "workspace-path", value: "tools/demo" } });

  // 没有 warehouse/ + tools/whd/ 祖先：这是「不在本机工作区里」而非「路径缺失」，记警告跳过
  const implicit = validateRegistry({ root: fx.repoRoot, checkFreshness: false });
  assert.equal(implicit.ok, true, JSON.stringify(implicit.errors, null, 2));
  assert.equal(implicit.workspaceRoot, null);
  const warning = implicit.warnings.find((item) => item.code === "workspace-root-unknown");
  assert.ok(warning, JSON.stringify(implicit.warnings, null, 2));
  assert.match(warning.message, /--workspace/);

  // 显式给出工作区根后就是严格模式：路径不存在 → 报错
  const strictMissing = validateRegistry({
    root: fx.repoRoot,
    workspaceRoot: fx.base,
    checkFreshness: false,
  });
  assert.equal(strictMissing.ok, false);
  assert.ok(strictMissing.errors.some((item) => item.code === "path-missing"));
  const warnAfterExplicit = validateRegistry({ root: fx.repoRoot, checkFreshness: false });
  assert.equal(warnAfterExplicit.warnings.some((item) => item.code === "workspace-root-unknown"), true);

  // 真实创建 <fx.base>/tools/demo 后，显式 --workspace 通过
  fs.mkdirSync(path.join(fx.base, "tools", "demo"), { recursive: true });
  const explicit = validateRegistry({ root: fx.repoRoot, workspaceRoot: fx.base, checkFreshness: false });
  assert.equal(explicit.ok, true, JSON.stringify(explicit.errors, null, 2));
  assert.equal(explicit.warnings.some((item) => item.code === "workspace-root-unknown"), false);
});

test("validate：模拟 CI 干净 checkout（无工作区根）——workspace-path 记警告跳过，repo-path 与生成物仍严格校验", (t) => {
  const fx = makeFixture(t, { workspaceMarkers: false });
  writeCard(fx, "tool.demo", { home: { kind: "workspace-path", value: "tools/demo" } });
  writeCard(fx, "tool.repo", {
    name: "仓库内工具",
    kind: "tool",
    layer: "tool",
    home: { kind: "repo-path", value: "tools/demo" },
  });
  // 夹具里 repo-path "tools/demo" 存在；workspace 根推断不到
  fs.mkdirSync(path.join(fx.repoRoot, "tools", "demo"), { recursive: true });
  const built = buildRegistry({ root: fx.repoRoot });
  assert.equal(built.ok, true, JSON.stringify(built.errors, null, 2));
  assert.ok(built.warnings.some((item) => item.code === "workspace-root-unknown"));

  const result = validateRegistry({ root: fx.repoRoot });
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));
  assert.ok(result.warnings.some((item) => item.code === "workspace-root-unknown"));
  assert.equal(result.warnings.some((item) => item.code === "path-missing"), false);

  // repo-path 缺失在「无工作区根」的 CI 里仍然严格失败
  fs.rmSync(path.join(fx.repoRoot, "tools", "demo"), { recursive: true, force: true });
  const strict = validateRegistry({ root: fx.repoRoot });
  assert.equal(strict.ok, false);
  assert.ok(strict.errors.some((item) => item.code === "path-missing"));
});

test("validate：工作区根自动推断（向上找同时含 warehouse/ 与 tools/whd/ 的祖先）", (t) => {
  const fx = makeFixture(t);
  assert.equal(inferWorkspaceRoot(fx.repoRoot), fx.workspaceRoot);
  // 模拟 .moku/work/<agent>/ecosystem 这样的 fork 嵌套目录
  const nested = path.join(fx.base, ".moku", "work", "alice", "ecosystem");
  fs.mkdirSync(path.join(nested, "registry", "modules"), { recursive: true });
  fs.copyFileSync(
    path.join(fx.repoRoot, "registry", "schema.json"),
    path.join(nested, "registry", "schema.json"),
  );
  assert.equal(inferWorkspaceRoot(nested), fx.workspaceRoot);
});

test("validate：拒绝未知字段（如生成时间戳），保证稳定字段", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { generatedAt: "2026-12-29T00:00:00Z", owner: "lead" });
  const result = validate(fx);
  assert.equal(result.ok, false);
  const error = result.errors.find(
    (item) => item.code === "schema" && item.message.includes("$.generatedAt"),
  );
  assert.ok(error, JSON.stringify(result.errors, null, 2));
  assert.match(error.message, /不允许的字段/);
});

test("validate：JSON 解析失败带文件路径；非 .json 文件只警告", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  writeRaw(fx, "broken.json", "{ not json");
  writeRaw(fx, "notes.md", "# 这不是卡片\n");
  const result = validate(fx);
  assert.equal(result.ok, false);
  const error = result.errors.find((item) => item.code === "json-parse");
  assert.ok(error, JSON.stringify(result.errors, null, 2));
  assert.equal(error.file, "registry/modules/broken.json");
  assert.match(error.message, /JSON 解析失败/);
  assert.equal(result.count, 1, "count 只数成功解析的卡片对象");
  assert.ok(result.warnings.some((item) => item.code === "file-ignored" && item.file.includes("notes.md")));
});

test("validate：生成物缺失/被篡改（index.json、MAP.md）报 stale 错误；重建后恢复", (t) => {
  const fx = freshFixture(t);
  const indexFile = path.join(fx.repoRoot, "registry", "index.json");
  const mapFile = path.join(fx.repoRoot, "MAP.md");

  let result = validateRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));

  fs.appendFileSync(indexFile, "\n", "utf8");
  result = validateRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.equal(result.ok, false);
  let error = result.errors.find((item) => item.code === "stale-index");
  assert.ok(error, JSON.stringify(result.errors, null, 2));
  assert.equal(error.file, "registry/index.json");
  assert.match(error.message, /build\.mjs/);

  assert.equal(buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot }).ok, true);
  assert.equal(validateRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot }).ok, true);

  fs.appendFileSync(mapFile, "手改的一行\n", "utf8");
  result = validateRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  const mapError = result.errors.find((item) => item.code === "stale-map");
  assert.ok(mapError, JSON.stringify(result.errors, null, 2));
  assert.equal(mapError.file, "MAP.md");

  fs.rmSync(mapFile);
  result = validateRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot });
  assert.ok(
    result.errors.some((item) => item.code === "stale-map" && /不存在/.test(item.message)),
    JSON.stringify(result.errors, null, 2),
  );
});

test("validate CLI：坏卡片退出 1，--json 的 ok=false 且 errors 非空", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", { name: "" });
  const cli = spawnSync(process.execPath, [VALIDATE_SCRIPT, "--root", fx.repoRoot, "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(cli.status, 1);
  const payload = JSON.parse(cli.stdout);
  assert.equal(payload.ok, false);
  assert.equal(payload.count, 1);
  assert.ok(payload.errors.length >= 1);
  assert.equal(payload.errors[0].file, "registry/modules/tool.demo.json");
  assert.ok(payload.errors[0].code);
  assert.ok(payload.errors[0].message);
});

test("validate CLI：--root= 等号形式可用；未知参数退出 1", (t) => {
  const fx = freshFixture(t);
  const ok = spawnSync(process.execPath, [VALIDATE_SCRIPT, `--root=${fx.repoRoot}`, "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.equal(JSON.parse(ok.stdout).ok, true);

  const bad = spawnSync(process.execPath, [VALIDATE_SCRIPT, "--wat"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: cleanEnv(),
  });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /未知参数：--wat/);
});
