import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { REAL_SCHEMA, makeFixture, writeCard } from "./helpers.mjs";
import { buildRegistry, sortModules } from "../lib/registry.mjs";

function buildOk(fx, options = {}) {
  const result = buildRegistry({ root: fx.repoRoot, workspaceRoot: fx.workspaceRoot, ...options });
  assert.equal(result.ok, true, JSON.stringify(result.errors, null, 2));
  return result;
}

function readMap(fx) {
  return fs.readFileSync(path.join(fx.repoRoot, "MAP.md"), "utf8");
}

test("MAP：按层分组，标题/图例/层说明来自 schema 的 x-* 字段，表格行来自卡片", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  buildOk(fx);
  const map = readMap(fx);

  assert.match(map, /^# 墨库生态地图（MAP）\n/);
  assert.match(map, /请勿手改/);
  assert.match(map, /`registry\/modules\/\*\.json`（当前 1 张登记卡）/);

  // 图例：层说明、稳定性、位置
  for (const [layer, meta] of Object.entries(REAL_SCHEMA["x-layers"])) {
    assert.ok(map.includes(`\`${layer}\``), `图例缺层 ${layer}`);
    assert.ok(map.includes(meta.description), `图例缺层说明 ${layer}`);
    assert.ok(map.includes(meta.title), `图例缺层标题 ${layer}`);
  }
  for (const key of Object.keys(REAL_SCHEMA["x-stability"])) {
    assert.ok(map.includes(`| \`${key}\` |`), `稳定性图例缺 ${key}`);
  }
  for (const key of Object.keys(REAL_SCHEMA["x-location"])) {
    assert.ok(map.includes(`| \`${key}\` |`), `位置图例缺 ${key}`);
  }

  // 分组标题 + 行
  assert.ok(map.includes("## 工具层 · tool（1）"));
  assert.ok(map.includes("[`tool.demo`](registry/modules/tool.demo.json)"));
  assert.ok(map.includes("测试夹具里的演示成员卡片"));
  assert.ok(map.includes("cli：demo-cli"));
  const demoRow = map.split("\n").find((line) => line.includes("[`tool.demo`](registry/modules/tool.demo.json)"));
  assert.ok(demoRow);
  assert.equal(demoRow.includes("（tools/demo/cli.mjs）"), false, "entry 细节留在卡片里，不把表格撑得过宽");
  assert.ok(map.includes("`workspace-path` `tools/demo`"));
  assert.ok(map.includes("| 模块 | 名称 | 类型 | 稳定性 | 归属 | 位置 | 接口 | 说明 |"));
});

test("MAP：模块清单全部来自卡片（不写死）——增卡即出现，删卡即消失", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo");
  buildOk(fx);
  let map = readMap(fx);
  assert.ok(map.includes("[`tool.demo`]"));
  assert.equal(map.includes("host.dsh"), false, "夹具里没有真实卡，MAP 不应写死任何模块清单");

  writeCard(fx, "team.demo", {
    name: "演示团队",
    kind: "team",
    layer: "team",
    home: { kind: "workspace-path", value: "tools/demo" },
  });
  buildOk(fx);
  map = readMap(fx);
  assert.ok(map.includes("## 团队层 · team（1）"));
  assert.ok(map.includes("[`team.demo`](registry/modules/team.demo.json)"));
  assert.ok(map.includes("当前 2 张登记卡"));

  fs.rmSync(path.join(fx.repoRoot, "registry", "modules", "tool.demo.json"));
  buildOk(fx);
  map = readMap(fx);
  assert.equal(map.includes("[`tool.demo`]"), false);
  assert.ok(map.includes("[`team.demo`]"));
  assert.ok(map.includes("当前 1 张登记卡"));
});

test("MAP：单元格转义竖线与换行；notes 进入每层表格后的备注列表；一行 8 列", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.demo", {
    name: "演示 | 管道",
    summary: "第一行\n第二行 | 带竖线的说明",
    notes: "备注 | 也有竖线",
    interfaces: [
      { type: "cli", name: "demo-cli", entry: "tools/demo/cli.mjs" },
      { type: "files", name: "日志 | 目录" },
    ],
  });
  buildOk(fx);
  const map = readMap(fx);
  const lines = map.split("\n");
  const row = lines
    .find((line) => line.includes("[`tool.demo`](registry/modules/tool.demo.json)"));
  assert.ok(row, "MAP 里找不到 tool.demo 的表格行");
  assert.ok(row.includes("演示 \\| 管道"));
  assert.ok(row.includes("第一行 第二行 \\| 带竖线的说明"));
  assert.ok(row.includes("files：日志 \\| 目录"));
  assert.equal(row.includes("也有竖线"), false, "notes 不塞进表格行，放到表格后的备注列表");
  const cells = row.split(/(?<!\\)\|/);
  assert.equal(cells.length, 10, `一行应是 8 列（首尾空 + 8 格）：${row}`);
  assert.equal(cells[0], "");
  assert.equal(cells[cells.length - 1], "");
  // 备注列表：紧跟在该层表格之后，竖线同样转义
  assert.ok(map.includes("**备注（来自卡片 notes）**"));
  const noteLine = lines.find((line) => line.startsWith("- `tool.demo`："));
  assert.ok(noteLine, "备注列表里找不到 tool.demo");
  assert.equal(noteLine, "- `tool.demo`：备注 \\| 也有竖线");
  // 没有 notes 的卡片不出现在备注列表
  const fx2 = makeFixture(t);
  writeCard(fx2, "tool.demo");
  buildOk(fx2);
  const map2 = readMap(fx2);
  assert.equal(map2.includes("**备注（来自卡片 notes）**"), false);
});

test("MAP：层说明与稳定性图例取自 schema.json（改 schema 即改地图，不是硬编码）", (t) => {
  const fx = makeFixture(t);
  const schemaFile = path.join(fx.repoRoot, "registry", "schema.json");
  const schema = JSON.parse(fs.readFileSync(schemaFile, "utf8"));
  schema["x-layers"].tool.description = "夹具专用工具层说明";
  schema["x-stability"].beta = "夹具专用 beta 说明";
  fs.writeFileSync(schemaFile, `${JSON.stringify(schema, null, 2)}\n`, "utf8");

  writeCard(fx, "tool.demo");
  buildOk(fx);
  const map = readMap(fx);
  assert.ok(map.includes("夹具专用工具层说明"));
  assert.ok(map.includes("夹具专用 beta 说明"));
  assert.equal(map.includes(REAL_SCHEMA["x-layers"].tool.description), false);
  assert.equal(map.includes(REAL_SCHEMA["x-stability"].beta), false);
});

test("MAP：只渲染有卡片的层；层顺序与层内 id 排序确定", (t) => {
  const fx = makeFixture(t);
  writeCard(fx, "tool.b");
  writeCard(fx, "host.a", {
    name: "演示宿主",
    kind: "host",
    layer: "host",
    home: { kind: "repo-path", value: "tools/demo" },
  });
  writeCard(fx, "tool.a");
  writeCard(fx, "external.a", {
    name: "外部示例",
    kind: "mirror",
    layer: "external",
    home: { kind: "url", value: "https://example.invalid/mirror" },
  });
  buildOk(fx);
  const map = readMap(fx);
  // 只有出现卡片的层才有分组标题
  assert.equal(map.includes("## 数据层"), false);
  assert.equal(map.includes("## 同僚仓层"), false);
  const posHost = map.indexOf("## 宿主层 · host（1）");
  const posExternal = map.indexOf("## 外部公地层 · external（1）");
  const posTool = map.indexOf("## 工具层 · tool（2）");
  assert.ok(posHost > 0 && posExternal > posHost && posTool > posExternal, "层顺序应为 schema.x-layerOrder");
  // 层内按 id 排序
  assert.ok(map.indexOf("[`tool.a`]") < map.indexOf("[`tool.b`]"));
  // 空层图例仍在，但不出现表格标题
  assert.ok(map.includes("| `collab` |"));

  const sorted = sortModules(
    [
      { id: "tool.b", layer: "tool" },
      { id: "host.a", layer: "host" },
      { id: "data.a", layer: "data" },
    ],
    REAL_SCHEMA,
  );
  assert.deepEqual(
    sorted.map((m) => m.id),
    ["host.a", "data.a", "tool.b"],
  );
});
