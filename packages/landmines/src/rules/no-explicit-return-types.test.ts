import { expect, test } from "vitest";

import { lint } from "./rule.test-utils";

test.each([
  "function count(): number { return 1; }",
  "function count(obj: { count: number }): number { return obj.count; }",
  "const count = function (): number { return 1; };",
  "const count = (): number => 1;",
  "const count = (): number => { return 1; };",
  "async function count(): Promise<number> { return 1; }",
  "function* count(): Generator<number> { yield 1; }",
  "const counter = { count(): number { return 1; } };",
  "class Counter { count(): number { return 1; } }",
  "class Counter { get count(): number { return 1; } }",
  "export default function count(): number { return 1; }",
  "const items = [1].map((n): number => n + 1);",
  "Schema.suspend((value: number): number => value);",
  "function count(): number { return isEven(2) ? 1 : 0; }\nfunction isEven(n: number) { return n === 0 || isOdd(n - 1); }\nfunction isOdd(n: number) { return n !== 0 && isEven(n - 1); }",
  "function first(): number { return second(); }\nfunction second() { return 1; }",
  "function outer() { function isEven(n: number): boolean { return n === 0 || isOdd(n - 1); } function isOdd(n: number) { return n !== 0 && isEven(n - 1); } return isEven; }",
])("reports implemented return annotations without autofixing: %s", (code) => {
  const result = lint(code, true, "types");

  expect(result.status).toBe(1);

  expect(result.output.match(/Remove the explicit return type/gu)).toHaveLength(
    1,
  );

  expect(result.code).toBe(code);
});

test.each([
  "function isString(value: unknown): value is string { return typeof value === 'string'; }",
  "function assertString(value: unknown): asserts value is string { if (typeof value !== 'string') throw Error(); }",
  "function fail(): never { throw new Error(); }",
  "const fail = (): never => { throw new Error(); };",
  "function count() { return 1; }",
  "const count = function () { return 1; };",
  "const count = () => 1;",
  "const count: () => number = () => 1;",
  "const count = () => 1 satisfies number;",
  "declare function count(): number;",
  "function count(value: string): string; function count(value: number): number; function count(value: string | number) { return value; }",
  "abstract class Counter { abstract count(): number; }",
  "interface Counter { count(): number; }",
  "type Counter = () => number;",
  "class Counter { constructor() {} }",
  "function fact(n: number): number { return n <= 1 ? 1 : n * fact(n - 1); }",
  "const fact = (n: number): number => (n <= 1 ? 1 : n * fact(n - 1));",
  "const walk = Effect.fn('walk')(function* (n: number): Effect.fn.Return<number> { if (n <= 0) return 0; return 1 + (yield* walk(n - 1)); });",
  "class Walker { walk(n: number): number { return n <= 0 ? 0 : 1 + this.walk(n - 1); } }",
  "class Walker { static walk(n: number): number { return n <= 0 ? 0 : 1 + Walker.walk(n - 1); } }",
  "const Node = Schema.Struct({ children: Schema.Array(Schema.suspend((): Schema.Codec<Node> => Node)) });",
  "class Category extends Schema.Class<Category>('Category')({ children: Schema.Array(Schema.suspend((): Schema.Codec<Category> => Category)) }) {}",
  "const Node = z.object({ children: z.array(z.lazy((): z.ZodType<Node> => Node)) });",
  "export function isEven(n: number): Effect.Effect<boolean> { return n === 0 ? Effect.succeed(true) : Effect.suspend(() => isOdd(n - 1)); }\nexport function isOdd(n: number): Effect.Effect<boolean> { return n === 0 ? Effect.succeed(false) : Effect.suspend(() => isEven(n - 1)); }",
  "function isEven(n: number): boolean { return n === 0 || isOdd(n - 1); }\nfunction isOdd(n: number): boolean { return n !== 0 && isEven(n - 1); }",
  "const isEven = (n: number): boolean => n === 0 || isOdd(n - 1);\nconst isOdd = (n: number): boolean => n !== 0 && isEven(n - 1);",
  "const a = Effect.fn('a')(function* (n: number): Effect.fn.Return<number> { return yield* b(n); });\nconst b = (n: number): Effect.Effect<number> => (n <= 0 ? Effect.succeed(0) : c(n - 1));\nfunction c(n: number): Effect.Effect<number> { return Effect.suspend(() => a(n)); }",
])("allows inferred returns and type-only signatures: %s", (code) => {
  expect(lint(code, false, "types").status).toBe(0);
});

test("visits nested implementations independently", () => {
  const result = lint(
    "function outer(): number { const inner = (): number => 1; return inner(); }",
    false,
    "types",
  );

  expect(result.status).toBe(1);

  expect(result.output.match(/Remove the explicit return type/gu)).toHaveLength(
    2,
  );
});
