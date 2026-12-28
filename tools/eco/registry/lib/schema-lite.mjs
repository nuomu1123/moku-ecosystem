/**
 * schema-lite.mjs — 零依赖的 JSON Schema 子集解释器（draft 2020-12 的常用子集）。
 *
 * 为什么是「解释 schema.json」而不是把约束抄一遍：
 *   registry/schema.json 是字段约束的唯一真源；本模块直接执行它，
 *   并且遇到不认识的校验关键词会抛错（绝不静默忽略），
 *   这样 Schema 与实际校验不会悄悄分叉。
 *
 * 支持的关键词：
 *   type, required, properties, additionalProperties(false | schema),
 *   enum, const, pattern, minLength, maxLength, minItems, maxItems,
 *   uniqueItems, items
 * 允许的注解关键词：$schema, $id, title, description, $comment, examples, default
 * 任意层级以 "x-" 开头的扩展关键词（如 x-layers）会被忽略。
 */

const ANNOTATION_KEYWORDS = new Set([
  "$schema",
  "$id",
  "title",
  "description",
  "$comment",
  "examples",
  "default",
]);

const VALIDATION_KEYWORDS = new Set([
  "type",
  "required",
  "properties",
  "additionalProperties",
  "enum",
  "const",
  "pattern",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "uniqueItems",
  "items",
]);

const JSON_TYPES = new Set([
  "object",
  "array",
  "string",
  "integer",
  "number",
  "boolean",
  "null",
]);

export class SchemaLiteError extends Error {
  constructor(message) {
    super(message);
    this.name = "SchemaLiteError";
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function typeName(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

function matchesType(value, type) {
  switch (type) {
    case "object":
      return isPlainObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      throw new SchemaLiteError(`未知的 type：${JSON.stringify(type)}`);
  }
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    return (
      aKeys.length === bKeys.length &&
      aKeys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]))
    );
  }
  return false;
}

function lengthOf(value) {
  // 按 Unicode 码点计数（中文一字算 1）
  return [...value].length;
}

function truncate(text, max = 60) {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max).join("")}…`;
}

/**
 * 递归检查 schema 里是否出现了本解释器不支持的约束关键词。
 * 遇到即抛 SchemaLiteError —— 防止「schema 写了，但校验器没执行」。
 */
export function assertSupportedSchema(schema, where = "#") {
  if (typeof schema === "boolean") return;
  if (!isPlainObject(schema)) {
    throw new SchemaLiteError(`${where}：schema 节点必须是对象或布尔值`);
  }
  for (const key of Object.keys(schema)) {
    if (key.startsWith("x-")) continue;
    if (ANNOTATION_KEYWORDS.has(key) || VALIDATION_KEYWORDS.has(key)) continue;
    throw new SchemaLiteError(
      `${where}：schema-lite 不支持关键词 "${key}"（请改用支持的子集，或扩展 schema-lite 并补测试）`,
    );
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    for (const t of types) {
      if (!JSON_TYPES.has(t)) {
        throw new SchemaLiteError(`${where}.type：未知的类型 ${JSON.stringify(t)}`);
      }
    }
  }
  if (schema.pattern !== undefined) {
    if (typeof schema.pattern !== "string") {
      throw new SchemaLiteError(`${where}.pattern：必须是字符串`);
    }
    try {
      new RegExp(schema.pattern);
    } catch (error) {
      throw new SchemaLiteError(`${where}.pattern：不是合法正则（${error.message}）`);
    }
  }
  if (schema.properties !== undefined) {
    if (!isPlainObject(schema.properties)) {
      throw new SchemaLiteError(`${where}.properties：必须是对象`);
    }
    for (const [key, child] of Object.entries(schema.properties)) {
      assertSupportedSchema(child, `${where}.properties.${key}`);
    }
  }
  if (schema.items !== undefined) {
    assertSupportedSchema(schema.items, `${where}.items`);
  }
  if (isPlainObject(schema.additionalProperties)) {
    assertSupportedSchema(schema.additionalProperties, `${where}.additionalProperties`);
  } else if (
    schema.additionalProperties !== undefined &&
    typeof schema.additionalProperties !== "boolean"
  ) {
    throw new SchemaLiteError(`${where}.additionalProperties：必须是布尔值或 schema 对象`);
  }
}

function checkNode(node, value, path, errors) {
  if (node === true || node === undefined) return;
  if (node === false) {
    errors.push({ path, message: "此处不允许出现任何值（schema 为 false）" });
    return;
  }
  if (!isPlainObject(node)) {
    throw new SchemaLiteError(`${path}：schema 节点不是对象`);
  }

  if (node.type !== undefined) {
    const types = Array.isArray(node.type) ? node.type : [node.type];
    if (!types.some((type) => matchesType(value, type))) {
      errors.push({
        path,
        message: `类型应为 ${types.join(" | ")}，实际为 ${typeName(value)}`,
      });
      return;
    }
  }

  if (Object.prototype.hasOwnProperty.call(node, "const")) {
    if (!deepEqual(value, node.const)) {
      errors.push({ path, message: `必须等于 ${JSON.stringify(node.const)}` });
      return;
    }
  }

  if (Array.isArray(node.enum)) {
    if (!node.enum.some((candidate) => deepEqual(value, candidate))) {
      errors.push({
        path,
        message: `值 ${truncate(JSON.stringify(value))} 不在允许的枚举内：${node.enum
          .map((candidate) => JSON.stringify(candidate))
          .join(", ")}`,
      });
      return;
    }
  }

  if (typeof value === "string") {
    const length = lengthOf(value);
    if (node.minLength !== undefined && length < node.minLength) {
      errors.push({ path, message: `字符串长度 ${length} 小于最小长度 ${node.minLength}` });
    }
    if (node.maxLength !== undefined && length > node.maxLength) {
      errors.push({ path, message: `字符串长度 ${length} 超过最大长度 ${node.maxLength}` });
    }
    if (node.pattern !== undefined) {
      const pattern = new RegExp(node.pattern);
      if (!pattern.test(value)) {
        errors.push({
          path,
          message: `值 ${JSON.stringify(truncate(value))} 不匹配模式 ${node.pattern}`,
        });
      }
    }
  }

  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) {
      errors.push({ path, message: `数组元素数 ${value.length} 少于最小数量 ${node.minItems}` });
    }
    if (node.maxItems !== undefined && value.length > node.maxItems) {
      errors.push({ path, message: `数组元素数 ${value.length} 超过最大数量 ${node.maxItems}` });
    }
    if (node.uniqueItems === true) {
      const seen = new Set();
      for (let index = 0; index < value.length; index += 1) {
        const key = JSON.stringify(value[index]);
        if (seen.has(key)) {
          errors.push({
            path: `${path}[${index}]`,
            message: `数组元素不能重复：${truncate(String(key))}`,
          });
          break;
        }
        seen.add(key);
      }
    }
    if (node.items !== undefined) {
      for (let index = 0; index < value.length; index += 1) {
        checkNode(node.items, value[index], `${path}[${index}]`, errors);
      }
    }
  }

  if (isPlainObject(value)) {
    if (Array.isArray(node.required)) {
      for (const key of node.required) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) {
          errors.push({ path: `${path}.${key}`, message: "缺少必填字段" });
        }
      }
    }
    const properties = isPlainObject(node.properties) ? node.properties : {};
    for (const [key, child] of Object.entries(properties)) {
      if (Object.prototype.hasOwnProperty.call(value, key)) {
        checkNode(child, value[key], `${path}.${key}`, errors);
      }
    }
    for (const key of Object.keys(value)) {
      if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
      if (node.additionalProperties === false) {
        errors.push({ path: `${path}.${key}`, message: "不允许的字段（schema 未定义）" });
      } else if (isPlainObject(node.additionalProperties)) {
        checkNode(node.additionalProperties, value[key], `${path}.${key}`, errors);
      }
    }
  }
}

/**
 * 用 schema 校验 data。
 * @returns {{path: string, message: string}[]} 错误列表（空数组 = 通过）
 */
export function validateAgainstSchema(schema, data) {
  assertSupportedSchema(schema);
  const errors = [];
  checkNode(schema, data, "$", errors);
  return errors;
}
