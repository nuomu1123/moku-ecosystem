import test from "node:test";
import assert from "node:assert/strict";
import { REAL_SCHEMA, REPO_ROOT } from "./helpers.mjs";
import {
  SchemaLiteError,
  assertSupportedSchema,
  validateAgainstSchema,
} from "../lib/schema-lite.mjs";
import { inferWorkspaceRoot, validateRegistry } from "../lib/registry.mjs";

test("schema.json：draft 2020-12，必填覆盖架构 §8 契约字段，x-* 图例与层序一致", () => {
  assert.equal(REAL_SCHEMA.$schema, "https://json-schema.org/draft/2020-12/schema");
  for (const key of [
    "id",
    "name",
    "kind",
    "layer",
    "owner",
    "stability",
    "home",
    "contracts",
    "interfaces",
    "permissions",
    "contribute",
  ]) {
    assert.ok(REAL_SCHEMA.required.includes(key), `必填字段缺 ${key}`);
  }
  assert.deepEqual(REAL_SCHEMA.properties.home.required, ["kind", "value"]);
  assert.ok(Array.isArray(REAL_SCHEMA["x-layerOrder"]));
  assert.deepEqual(
    Object.keys(REAL_SCHEMA["x-layers"]).sort(),
    [...REAL_SCHEMA["x-layerOrder"]].sort(),
    "x-layers 必须与 x-layerOrder 一一对应",
  );
  for (const layer of REAL_SCHEMA["x-layerOrder"]) {
    assert.ok(REAL_SCHEMA.properties.layer.enum.includes(layer));
    assert.ok(REAL_SCHEMA["x-layers"][layer].title);
    assert.ok(REAL_SCHEMA["x-layers"][layer].description);
  }
  for (const key of Object.keys(REAL_SCHEMA["x-stability"])) {
    assert.ok(REAL_SCHEMA.properties.stability.enum.includes(key));
  }
  for (const key of Object.keys(REAL_SCHEMA["x-location"])) {
    assert.ok(REAL_SCHEMA.properties.home.properties.kind.enum.includes(key));
  }
  // 解释器能完整吃下这份 schema（没有不支持的约束关键词）
  assert.doesNotThrow(() => assertSupportedSchema(REAL_SCHEMA));
});

test("schema-lite：不支持的约束关键词直接抛错（防止 schema 写了却没人执行）", () => {
  assert.throws(
    () => validateAgainstSchema({ type: "object", oneOf: [{ type: "string" }] }, {}),
    (error) => error instanceof SchemaLiteError && /不支持关键词 "oneOf"/.test(error.message),
  );
  assert.throws(
    () =>
      assertSupportedSchema({
        type: "object",
        properties: { email: { type: "string", format: "email" } },
      }),
    /不支持关键词 "format"/,
  );
  assert.throws(
    () => validateAgainstSchema({ type: "string", pattern: "(" }, "x"),
    /不是合法正则/,
  );
});

test("schema-lite：type / required / enum / const / pattern / 长度 / 数组 / 额外字段都生效", () => {
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["a"],
    properties: {
      a: { type: "string", minLength: 2, maxLength: 4, pattern: "^[a-z]+$" },
      b: { enum: [1, 2] },
      c: { type: "integer", const: 1 },
      d: {
        type: "array",
        uniqueItems: true,
        minItems: 1,
        maxItems: 3,
        items: { type: "string" },
      },
    },
  };

  assert.deepEqual(validateAgainstSchema(schema, { a: "abc", b: 2, c: 1, d: ["x"] }), []);

  const errors = validateAgainstSchema(schema, {
    a: "A",
    b: 3,
    c: 2,
    d: ["x", "x", "y", "z"],
    extra: true,
  });
  const paths = errors.map((item) => item.path);
  assert.ok(paths.includes("$.a"), JSON.stringify(errors));
  assert.ok(paths.includes("$.b"));
  assert.ok(paths.includes("$.c"));
  assert.ok(paths.includes("$.d"));
  assert.ok(paths.includes("$.d[1]"));
  assert.ok(paths.includes("$.extra"));
  assert.ok(errors.some((item) => item.path === "$.a" && /最小长度 2/.test(item.message)));
  assert.ok(errors.some((item) => item.path === "$.a" && /不匹配模式/.test(item.message)));
  assert.ok(errors.some((item) => item.path === "$.b" && /不在允许的枚举内/.test(item.message)));
  assert.ok(errors.some((item) => item.path === "$.c" && /必须等于 1/.test(item.message)));
  assert.ok(errors.some((item) => item.path === "$.d" && /超过最大数量 3/.test(item.message)));
  assert.ok(errors.some((item) => item.path === "$.d[1]" && /不能重复/.test(item.message)));
  assert.ok(errors.some((item) => item.path === "$.extra" && /不允许的字段/.test(item.message)));

  const missing = validateAgainstSchema(schema, {});
  assert.ok(missing.some((item) => item.path === "$.a" && item.message === "缺少必填字段"));

  const wrongTypes = validateAgainstSchema(
    { type: "object", properties: { n: { type: "integer" }, s: { type: "string" } } },
    { n: 1.5, s: 7 },
  );
  assert.ok(wrongTypes.some((item) => item.path === "$.n" && /实际为 number/.test(item.message)));
  assert.ok(wrongTypes.some((item) => item.path === "$.s" && /实际为 integer/.test(item.message)));
});

test("真实登记表通过 validate（本机可推断工作区根时；≥14 张卡且生成物一致）", (t) => {
  const workspaceRoot = inferWorkspaceRoot(REPO_ROOT);
  if (!workspaceRoot) {
    t.skip("当前环境推断不到工作区根（如 CI checkout）；真实卡片的 workspace-path 需用 --workspace 或 --allow-missing 验证");
    return;
  }
  const result = validateRegistry({ root: REPO_ROOT, workspaceRoot });
  assert.equal(
    result.ok,
    true,
    result.errors.map((item) => `[${item.code}] ${item.file}: ${item.message}`).join("\n"),
  );
  assert.ok(result.count >= 14, `当前登记卡数 ${result.count}，应至少 14 张`);
  assert.ok(result.warnings.every((item) => item.code === "file-ignored"), JSON.stringify(result.warnings));
});
