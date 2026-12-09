type LuaFunction = (...args: unknown[]) => unknown;

export function luaFunction(value: unknown, description: string): LuaFunction {
  if (typeof value !== "function") throw new TypeError(`${description} must be a function.`);
  return value as LuaFunction;
}

export function luaTable(value: unknown, description: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${description} must be a table with named fields.`);
  }
  return value as Record<string, unknown>;
}

export function luaString(value: unknown, description: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${description} must be a nonempty string.`);
  }
  return value;
}
