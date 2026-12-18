import type { JsonObject, JsonValue } from '../tool-runtime.ts';

export interface McpToolMetadata {
  inputSchema: JsonObject;
  outputSchema?: JsonObject;
  originalInputSchema: JsonObject;
  originalOutputSchema?: JsonObject;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateValue(
  schema: JsonValue | undefined,
  value: unknown,
  path: string,
): string[] {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return [];

  const rule = schema as JsonObject;
  const type = typeof rule.type === 'string' ? rule.type : '';

  if (Array.isArray(rule.enum) && !rule.enum.includes(value as JsonValue)) {
    return [`${path} 必须是 ${rule.enum.join(' / ')} 之一`];
  }

  if (Array.isArray(rule.const) || rule.const !== undefined) {
    if (JSON.stringify(rule.const) !== JSON.stringify(value)) return [`${path} 值不匹配`];
  }

  if (Array.isArray(rule.oneOf) || Array.isArray(rule.anyOf)) {
    const options = (rule.oneOf ?? rule.anyOf) as JsonValue[];
    if (!options.some((option) => validateValue(option, value, path).length === 0)) {
      return [`${path} 不匹配任何允许的 schema`];
    }
    return [];
  }

  if (Array.isArray(rule.allOf)) {
    return (rule.allOf as JsonValue[]).flatMap((option) => validateValue(option, value, path));
  }

  if (type === 'object') {
    if (!isObject(value)) return [`${path || '参数'} 必须是对象`];
    const source = value as Record<string, unknown>;
    const errors: string[] = [];
    const properties = isObject(rule.properties) ? (rule.properties as JsonObject) : {};
    const required = Array.isArray(rule.required) ? rule.required.map(String) : [];

    for (const key of required) {
      if (!(key in source) || source[key] === undefined || source[key] === null || source[key] === '') {
        errors.push(`缺少参数 ${key}`);
      }
    }

    for (const [key, item] of Object.entries(source)) {
      if (key in properties) errors.push(...validateValue(properties[key], item, path ? `${path}.${key}` : key));
      else if (rule.additionalProperties === false) errors.push(`未知参数 ${key}`);
    }
    return errors;
  }

  if (type === 'array') {
    if (!Array.isArray(value)) return [`${path} 必须是数组`];
    if (typeof rule.minItems === 'number' && value.length < rule.minItems) return [`${path} 元素太少`];
    if (typeof rule.maxItems === 'number' && value.length > rule.maxItems) return [`${path} 元素太多`];
    return value.flatMap((item, index) => validateValue(rule.items as JsonValue | undefined, item, `${path}[${index}]`));
  }

  if (type === 'string') {
    if (typeof value !== 'string') return [`${path} 必须是字符串`];
    const min = Number(rule.minLength ?? 0);
    const max = Number(rule.maxLength ?? Number.POSITIVE_INFINITY);
    if (value.length < min) return [`${path} 不能为空或太短`];
    if (value.length > max) return [`${path} 太长`];
    if (typeof rule.pattern === 'string') {
      try {
        if (!new RegExp(rule.pattern).test(value)) return [`${path} 格式不匹配`];
      } catch {
        // 忽略服务端提供的非法正则，避免工具整体不可用
      }
    }
    return [];
  }

  if (type === 'integer' || type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return [`${path} 必须是${type === 'integer' ? '整数' : '数字'}`];
    }
    if (type === 'integer' && !Number.isInteger(value)) return [`${path} 必须是整数`];
    if (typeof rule.minimum === 'number' && value < rule.minimum) return [`${path} 不能小于 ${rule.minimum}`];
    if (typeof rule.maximum === 'number' && value > rule.maximum) return [`${path} 不能大于 ${rule.maximum}`];
    return [];
  }

  if (type === 'boolean' && typeof value !== 'boolean') return [`${path} 必须是布尔值`];
  return [];
}

export function normalizeMcpToolSchema(value: unknown): JsonObject {
  if (!isObject(value)) {
    return { type: 'object', properties: {}, required: [], additionalProperties: false };
  }
  const copy = { ...value } as JsonObject;
  delete copy.$schema;
  delete copy.title;
  delete copy.description;
  delete copy.default;
  delete copy.examples;
  return copy;
}

export function validateMcpArguments(schema: JsonObject, args: Record<string, unknown>): string[] {
  return validateValue(schema, args, '');
}

export function validateMcpOutput(schema: JsonObject, structured: unknown): string[] {
  return validateValue(schema, structured, 'structuredContent');
}

export function normalizeMcpToolMetadata(input: unknown, output?: unknown): McpToolMetadata {
  const originalInputSchema = isObject(input) ? (input as JsonObject) : {};
  const originalOutputSchema = isObject(output) ? (output as JsonObject) : undefined;
  return {
    inputSchema: normalizeMcpToolSchema(originalInputSchema),
    outputSchema: originalOutputSchema ? normalizeMcpToolSchema(originalOutputSchema) : undefined,
    originalInputSchema,
    originalOutputSchema,
  };
}
