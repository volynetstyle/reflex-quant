// The published file after the minifiers of the usual bundlers: the same
// answers, and nothing allocated that the published file does not allocate. How
// large its functions are then, and whether reads and writes still have room in
// their caller, is asked in inlining.test.mjs. No timing here: a guard has to
// say the same on every machine (ARCHITECTURE.md, "What a build may change").
//
// Needs dist (npm run build).
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { pool } from "./protocol.mjs";
import { scenarios } from "./scenarios.mjs";
import { FLAGS } from "./tools/allocated.mjs";
import { imported, MINIFIERS } from "./tools/minified.mjs";

const ts = createRequire(import.meta.url)("typescript");
const root = path.resolve(import.meta.dirname, "..");
const published = path.join(root, "dist/index.js");
if (!existsSync(published)) throw new Error("no dist/index.js: npm run build first");

const dir = mkdtempSync(path.join(tmpdir(), "quant-consumers-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const keep = (name, text) => {
  const file = path.join(dir, `${name}.mjs`);
  writeFileSync(file, text);
  return file;
};

/**
 * All of the package, and what an application keeps of it that imports only these
 * names: a function with two callers has one when the other is not imported.
 */
const programs = {
  package: published,
  application: keep("application", await imported(published, ["signal", "computed", "effect", "read", "set", "batch", "dispose"])),
};
const builds = [];
for (const [program, file] of Object.entries(programs))
  for (const [tool, minify] of Object.entries(MINIFIERS))
    builds.push({ program, tool, plain: file, file: keep(`${program}-${tool}`, await minify(file, true)) });

/** The functions a program makes inside others: each is a closure at every call. */
function inner(file) {
  const tree = ts.createSourceFile("bundle.js", readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  const visit = (node, inside) => {
    const made = ts.isFunctionLike(node);
    if (made && inside) found.push(node.parent.parent.getText(tree).slice(0, 120));
    ts.forEachChild(node, (child) => void visit(child, inside || made));
  };
  visit(tree, false);
  return found;
}

test("the published file makes no function inside another", () => {
  assert.deepEqual(inner(published), []);
});

for (const { program, tool, file } of builds)
  test(`${program} after ${tool}: no function moved into its caller`, () => {
    assert.deepEqual(inner(file), []);
  });

test("no operation allocates more after a minifier", async (t) => {
  const files = [...Object.values(programs), ...builds.map(({ file }) => file)];
  const counted = new Map((await pool(files, Math.min(4, availableParallelism()), async (file) => {
    const { stdout } = await promisify(execFile)(process.execPath, [...FLAGS, path.join(root, "bench/tools/allocated.mjs"), file], { encoding: "utf8" });
    return [file, JSON.parse(stdout)];
  })));
  const known = counted.get(published);
  t.diagnostic(`published, bytes: ${Object.entries(known).map(([name, bytes]) => `${name} ${bytes.toFixed(1)}`).join("; ")}`);
  assert.ok(known["set without readers"] < 1, "a write without readers allocates nothing");
  for (const { program, tool, plain, file } of builds)
    for (const [name, bytes] of Object.entries(counted.get(file)))
      assert.ok(bytes <= counted.get(plain)[name] + 2, `${program} after ${tool}, ${name}: ${bytes.toFixed(1)} bytes, published ${counted.get(plain)[name].toFixed(1)}`);
});

for (const { tool, plain, file } of builds.filter(({ program }) => program === "package"))
  test(`the package after ${tool} gives the same answers`, async () => {
    const [a, b] = await Promise.all([plain, file].map((of) => import(pathToFileURL(of).href)));
    for (const { id, setup } of scenarios) {
      const x = setup(a);
      const y = setup(b);
      for (let i = 1; i <= 300; i++) assert.ok(Object.is(x(i), y(i)), `${id}, step ${i}`);
    }
  });
