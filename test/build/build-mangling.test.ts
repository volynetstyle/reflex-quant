import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { graphFields } from "../../scripts/graph-fields.mjs";

it("guards name-based mangling against unrelated fields and opaque graph access", () => {
  const cache = path.resolve(".cache");
  mkdirSync(cache, { recursive: true });
  const fixture = mkdtempSync(path.join(cache, "mangle-guard-"));
  try {
    mkdirSync(path.join(fixture, "src"));
    writeFileSync(path.join(fixture, "package.json"), '{"type":"module"}');
    writeFileSync(path.join(fixture, "tsconfig.json"), JSON.stringify({
      compilerOptions: { strict: true, target: "ES2022", types: [] },
      include: ["src"],
    }));
    writeFileSync(path.join(fixture, "src/graph.ts"), [
      "export interface Node { value: number; firstDep: Edge | null }",
      "export interface Edge { from: Node; nextDep: Edge | null }",
    ].join("\n"));
    writeFileSync(path.join(fixture, "src/index.ts"), "export interface Signal<T> { readonly brand: T }\n");
    const source = path.join(fixture, "src/use.ts");
    const writeSource = (body: string) => writeFileSync(source, `import type { Node } from './graph';\nimport type { Signal } from './index';\n${body}\n`);

    writeSource('export const make = (): Node => ({ value: 1, firstDep: null });\nexport const read = (n: Node) => n.value;\nexport const data = { "value": 1 };');
    expect(graphFields(fixture).fields).toEqual(["value", "firstDep", "from", "nextDep"]);

    const rejected = [
      ["export const data = { value: 1 };", "reserved for Node and Edge"],
      ["export const read = (data: { value: number }) => data.value;", "reserved for Node and Edge"],
      ["export class Data { value = 1; }", "reserved for Node and Edge"],
      ["export class Data { constructor(public value: number) {} }", "reserved for Node and Edge"],
      ["export enum Data { value }", "reserved for Node and Edge"],
      ["export const read = (n: Node) => n['value'];", "direct property access"],
      ["export const read = (n: Node, key: keyof Node) => n[key];", "direct property access"],
      ["export const read = (n: Node) => { const { value } = n; return value; };", "do not destructure"],
      ["export const read = (n: Node) => { const { 'value': value } = n; return value; };", "do not destructure"],
      ["export const make = (): Node => ({ ['value']: 1, firstDep: null });", "unquoted, non-computed"],
      ["export const copy = (n: Node) => ({ ...n });", "do not spread"],
      ["export const keys = (n: Node) => Object.keys(n);", "do not reflect"],
      ["export const keys = (s: Signal<number>) => Object.keys(s);", "do not reflect"],
      ["export const get = (n: Node) => Reflect.get(n, 'value');", "do not reflect"],
      ["export const text = (n: Node) => JSON.stringify(n);", "do not reflect"],
      ["export const has = (n: Node) => 'value' in n;", "do not inspect"],
      ["export const scan = (n: Node) => { for (const key in n) return key; };", "do not enumerate"],
    ];
    for (const [body, message] of rejected) {
      writeSource(body!);
      expect(() => graphFields(fixture)).toThrow(message);
    }
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
