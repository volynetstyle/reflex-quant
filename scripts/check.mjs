// Release check of dist/: both formats load through the exports map and
// behave, no research counter or source import leaked, the declarations
// typecheck as a consumer sees them, and the tarball holds only dist,
// README and LICENSE.
//
//   node scripts/check.mjs        (after node scripts/build.mjs)
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { graphFields } from "./graph-fields.mjs";

const root = path.resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const ts = createRequire(path.join(root, "package.json"))("typescript");
const fail = (message) => {
  throw new Error(`release check: ${message}`);
};

function smoke(api, format) {
  const { signal, computed, effect, read, compute, set, update, dispose, batch, typeOf } = api;
  const a = signal(1);
  const b = computed(() => read(a) * 2);
  const seen = [];
  const e = effect(() => void seen.push(compute(b)));
  if ([typeOf(a), typeOf(b), typeOf(e)].join() !== "signal,computed,effect") fail(`${format}: incorrect handle kinds`);
  batch(() => {
    set(a, 2);
    set(a, 3);
  });
  dispose(e);
  set(a, 4);
  if (seen.join() !== "2,6") fail(`${format}: effect saw ${seen.join()}`);
  if (compute(b) !== 8) fail(`${format}: computed is ${compute(b)}`);

  // Values supplied by a consumer may themselves have graph field names.
  const payload = { value: 1, flags: "user", from: "left", to: "right", firstDep: "data" };
  const objectSignal = signal(payload);
  const objectComputed = computed(() => {
    const value = read(objectSignal);
    return `${value.value}:${value.flags}:${value.from}:${value.to}:${value.firstDep}`;
  });
  if (read(objectSignal) !== payload || compute(objectComputed) !== "1:user:left:right:data") fail(`${format}: altered a user value`);
  update(objectSignal, (value) => ({ ...value, value: value.value + 1 }));
  if (compute(objectComputed) !== "2:user:left:right:data") fail(`${format}: altered user value properties`);

  // Exercise failure recovery and replacement of a committed dependency on
  // the shipped artifacts, including fields used only on the failure path.
  const chooseLeft = signal(true);
  const left = signal(1);
  const right = signal(10);
  const shouldFail = signal(false);
  let runs = 0;
  const branch = computed(() => {
    runs++;
    const value = read(chooseLeft) ? read(left) : read(right);
    if (read(shouldFail)) throw new Error("expected failure");
    return value;
  });
  if (compute(branch) !== 1) fail(`${format}: initial branch failed`);
  set(shouldFail, true);
  let failed = false;
  try {
    compute(branch);
  } catch (error) {
    if (error.message !== "expected failure") throw error;
    failed = true;
  }
  if (!failed) fail(`${format}: expected computation failure`);
  set(shouldFail, false);
  if (compute(branch) !== 1) fail(`${format}: failed computation did not recover`);
  set(chooseLeft, false);
  if (compute(branch) !== 10) fail(`${format}: branch did not switch`);
  const before = runs;
  set(left, 2);
  if (compute(branch) !== 10 || runs !== before) fail(`${format}: obsolete dependency was retained`);
  set(right, 20);
  if (compute(branch) !== 20) fail(`${format}: new dependency did not propagate`);
}

const esm = await import(pathToFileURL(path.join(root, pkg.exports["."].import.default)).href);
smoke(esm, "esm");
const cjs = createRequire(import.meta.url)(path.join(root, pkg.exports["."].require.default));
smoke(cjs, "cjs");
if (Object.keys(esm).sort().join() !== Object.keys(cjs).sort().join()) fail("esm and cjs export different names");
const esmDev = await import(pathToFileURL(path.join(root, pkg.exports["."].import.development)).href);
smoke(esmDev, "esm development");
const cjsDev = createRequire(import.meta.url)(path.join(root, pkg.exports["."].require.development));
smoke(cjsDev, "cjs development");
for (const [api, format] of [[esmDev, "esm development"], [cjsDev, "cjs development"]]) {
  if (Object.keys(api).sort().join() !== Object.keys(esm).sort().join()) fail(`${format} exports different names`);
}
// CommonJS exports are data properties under the interop marker, in strict
// mode like the ESM build (scripts/build.mjs).
for (const [api, format, file] of [[cjs, "cjs", pkg.exports["."].require.default], [cjsDev, "cjs development", pkg.exports["."].require.development]]) {
  for (const name of Object.keys(api)) {
    if (!("value" in Object.getOwnPropertyDescriptor(api, name))) fail(`${format}: export ${name} is an accessor`);
  }
  if (api.__esModule !== true || Object.keys(api).includes("__esModule")) fail(`${format}: expected a non-enumerable __esModule marker`);
  if (!/^\/\*[^]*?\*\/\s*"use strict";/.test(readFileSync(path.join(root, file), "utf8"))) fail(`${format}: not in strict mode`);
}

// C1 is diagnosed in development only. Exercise both direct reads and
// validation through the shipped development artifacts. Do not execute
// erroneous programs in production: their results are not part of C1.
const cycleError = "Cycle detected";
function expectCycle(run, label) {
  let error;
  try {
    run();
  } catch (caught) {
    error = caught;
  }
  if (!(error instanceof Error) || error.message !== cycleError) fail(`${label}: expected ${cycleError}, got ${String(error)}`);
}
function cycleThroughValidation({ signal, computed, read, compute, set }) {
  const cyclic = signal(false);
  const holder = {};
  const a = computed(() => (read(cyclic) ? compute(holder.b) + 1 : 0));
  holder.b = computed(() => compute(a) + 1);
  compute(holder.b);
  set(cyclic, true);
  return () => compute(holder.b);
}
for (const [api, format] of [[esmDev, "esm development"], [cjsDev, "cjs development"]]) {
  for (const operation of ["compute", "peek"]) {
    const cyclic = api.signal(false);
    let c;
    c = api.computed(() => api.read(cyclic) ? api[operation](c) : 0);
    api.compute(c);
    api.set(cyclic, true);
    expectCycle(() => api.compute(c), `${format}: ${operation} of an executing computed`);
  }
  expectCycle(cycleThroughValidation(api), `${format}: cycle through a validating node`);
}
for (const [format, file] of [["esm", pkg.exports["."].import.default], ["cjs", pkg.exports["."].require.default]]) {
  if (readFileSync(path.join(root, file), "utf8").includes(cycleError)) fail(`${format}: production artifact carries the cycle diagnostic`);
}
console.log("build split: development diagnoses C1; production artifacts omit the cycle diagnostic");

// Minification changes nothing: the minified build and its unminified twin
// run every bench scenario, and every step returns the same value.
{
  const plain = await import(pathToFileURL(path.join(root, ".cache/release/plain.js")).href);
  const { scenarios } = await import(pathToFileURL(path.join(root, "bench/scenarios.mjs")).href);
  let steps = 0;
  for (const s of scenarios) {
    const a = s.setup(esm);
    const b = s.setup(plain);
    for (let i = 1; i <= 300; i++, steps++) {
      const x = a(i);
      const y = b(i);
      if (!Object.is(x, y)) fail(`minified build differs on ${s.id} step ${i}: ${x} vs ${y}`);
    }
  }
  console.log(`minified = unminified on ${scenarios.length} scenarios, ${steps} steps`);
}

// Counter names are distinct from graph fields, so they remain recognizable
// in the minified outputs and the named, syntax-optimized twin.
const counterSource = ts.createSourceFile("instrumentation.ts", readFileSync(path.join(root, "src/instrumentation.ts"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const counterDeclaration = counterSource.statements.flatMap((statement) => ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []).find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === "stats");
if (!counterDeclaration || !counterDeclaration.initializer || !ts.isObjectLiteralExpression(counterDeclaration.initializer)) fail("cannot inspect research counter names");
const counterNames = new Set(counterDeclaration.initializer.properties.map((property) => property.name?.getText(counterSource)));

// Parse the artifacts: no static or dynamic imports, CommonJS require, or
// re-exports from another module.
function checkStandalone(file, rejectCounters = false) {
  const code = readFileSync(path.join(root, file), "utf8");
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (tree.parseDiagnostics.length) fail(`${file} is not valid JavaScript`);
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) ||
        (ts.isExportDeclaration(node) && node.moduleSpecifier) ||
        (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require")))) {
      fail(`${file} references another module`);
    }
    if (ts.isIdentifier(node) && (node.text === "__STATS__" || (rejectCounters && node.text === "stats"))) {
      fail(`${file} still carries research instrumentation`);
    }
    if (ts.isIdentifier(node) && node.text === "__DEV__") fail(`${file} carries an unreplaced __DEV__`);
    if (ts.isIdentifier(node) && node.text === "Flag") fail(`${file} still carries the flag enum`);
    if ((ts.isPropertyAccessExpression(node) && counterNames.has(node.name.text)) ||
        (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) && counterNames.has(node.argumentExpression.text)) ||
        (ts.isPropertyAssignment(node) && counterNames.has(node.name.getText(tree)))) {
      fail(`${file} still carries a research counter`);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
const expected = [
  "index.cjs", "index.cjs.map", "index.d.cts", "index.d.ts",
  "index.development.cjs", "index.development.cjs.map", "index.development.js", "index.development.js.map",
  "index.js", "index.js.map",
];
if (readdirSync(path.join(root, "dist")).sort().join() !== expected.join()) fail("unexpected files in dist");
// The maps lead to the source, not to the program between the two build steps.
for (const file of expected.filter((name) => name.endsWith(".map"))) {
  const { sources } = JSON.parse(readFileSync(path.join(root, "dist", file), "utf8"));
  const other = sources.filter((source) => !/^\.\.\/(src\/[\w-]+|cjs-exports)\.ts$/.test(source));
  if (sources.length === 0 || other.length !== 0) fail(`${file} maps to ${other.join(", ") || "nothing"}`);
}
for (const file of ["dist/index.js", "dist/index.cjs", "dist/index.development.js", "dist/index.development.cjs", ".cache/release/inspect.js"]) {
  checkStandalone(file, file.endsWith("inspect.js"));
}

// Check the actual shapes in both formats, using the exact mapping produced by
// esbuild; development and the inspection twin retain the original names.
const { shapes, fields } = graphFields(root);
const fieldManifest = JSON.parse(readFileSync(path.join(root, ".cache/release/fields.json"), "utf8"));
if (JSON.stringify(fieldManifest.shapes) !== JSON.stringify(shapes)) fail("graph schema changed since the build");
const mangled = fields.map((field) => fieldManifest.mangled[field]);
if (mangled.some((name) => typeof name !== "string" || name.length !== 1) || new Set(mangled).size !== fields.length) {
  fail("graph fields are not mapped to unique single-character names");
}

// No identity function (a type assertion leaked into runtime as a call), and
// one allocation site per shape, so V8 sees one Node map and one Edge map: an
// object literal, or a `new` of the class whose constructor sets all the fields.
function checkShape(file, names = {}) {
  const tree = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const sites = { node: 0, edge: 0 };
  const made = [];
  const classes = new Map();
  const assigned = (node, keys = new Set()) => {
    if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) keys.add(node.name.text);
    ts.forEachChild(node, (child) => void assigned(child, keys));
    return keys;
  };
  const returned = (body) => {
    if (ts.isIdentifier(body)) return body.text;
    if (ts.isParenthesizedExpression(body)) return returned(body.expression);
    if (ts.isBlock(body) && body.statements.length === 1 && ts.isReturnStatement(body.statements[0]) && body.statements[0].expression) return returned(body.statements[0].expression);
    return undefined;
  };
  function visit(node) {
    if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) && node.body &&
        node.parameters.length === 1 && ts.isIdentifier(node.parameters[0].name) && returned(node.body) === node.parameters[0].name.text) {
      fail(`${file} carries an identity function: ${node.getText(tree).slice(0, 60)}`);
    }
    if (ts.isObjectLiteralExpression(node)) {
      const keys = new Set(node.properties.map((p) => p.name?.getText(tree)));
      if (shapes.Node.every((key) => keys.has(names[key] ?? key))) sites.node++;
      if (shapes.Edge.every((key) => keys.has(names[key] ?? key))) sites.edge++;
    }
    if (ts.isClassLike(node)) {
      const maker = node.members.find((member) => ts.isConstructorDeclaration(member));
      const name = node.name?.text ?? (ts.isVariableDeclaration(node.parent) ? node.parent.name.getText(tree) : "");
      if (maker !== undefined) classes.set(name, assigned(maker));
    }
    if (ts.isNewExpression(node)) made.push(node.expression.getText(tree));
    ts.forEachChild(node, visit);
  }
  visit(tree);
  for (const [name, keys] of classes) {
    const count = made.filter((made) => made === name).length;
    if (shapes.Node.every((key) => keys.has(names[key] ?? key))) sites.node += count;
    if (shapes.Edge.every((key) => keys.has(names[key] ?? key))) sites.edge += count;
  }
  if (sites.node !== 1 || sites.edge !== 1) fail(`${file}: ${sites.node} Node and ${sites.edge} Edge allocation sites, expected one each`);
}
// A variable is what the source reassigns; the engine folds the rest (bundle.mjs).
{
  const parse = (file, kind) => ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true, kind);
  const declared = (tree, flag) => tree.statements
    .filter((statement) => ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.BlockScoped) === flag)
    .flatMap((statement) => statement.declarationList.declarations.map((declaration) => declaration.name.getText(tree)));
  const lets = new Set(["graph", "kernel", "host", "index"].flatMap((module) => declared(parse(`src/${module}.ts`, ts.ScriptKind.TS), ts.NodeFlags.Let)));
  const inspected = parse(".cache/release/inspect.js", ts.ScriptKind.JS);
  // esbuild numbers a name that two modules use.
  const extra = declared(inspected, ts.NodeFlags.None).filter((name) => !lets.has(name.replace(/\d+$/, "")));
  const functions = inspected.statements.filter((statement) => ts.isFunctionDeclaration(statement)).map((statement) => statement.name.text);
  if (extra.length + functions.length !== 0) fail(`bindings the engine cannot fold: ${[...extra, ...functions].join(", ")}`);
  console.log(`module bindings: ${lets.size} variables, the rest constant`);
}
for (const file of ["dist/index.js", "dist/index.cjs"]) checkShape(file, fieldManifest.mangled);
for (const file of ["dist/index.development.js", "dist/index.development.cjs", ".cache/release/inspect.js"]) checkShape(file);
console.log(`release shape: ${fields.length} single-character graph fields, one Node and one Edge allocation site`);
for (const file of ["index.d.ts", "index.d.cts"]) {
  const tree = ts.createSourceFile(file, readFileSync(path.join(root, "dist", file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (tree.statements.some((node) => ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier))) fail(`${file} references another module`);
}
console.log(`standalone bundles: ${gzipSync(readFileSync(path.join(root, "dist/index.js"))).length} bytes gzip (development build ${gzipSync(readFileSync(path.join(root, "dist/index.development.js"))).length})`);

// A consumer project in strict mode, against the shipped declarations.
const tmp = mkdtempSync(path.join(tmpdir(), "reflex-quant-types-"));
try {
  const consumers = [];
  for (const [extension, entry] of [["mts", "index.js"], ["cts", "index.cjs"]]) {
    const consumer = path.join(tmp, `use.${extension}`);
    consumers.push(consumer);
    writeFileSync(consumer, [
      `import { signal, computed, effect, read, get, readSignal, compute, peek, set, update, untracked, dispose, typeOf, type Signal, type Computed, type Effect, type Readable } from ${JSON.stringify(path.join(root, "dist", entry).replaceAll("\\", "/"))};`,
      "const a: Signal<number> = signal(1);",
      "const b: Computed<string> = computed(() => String(read(a)));",
      "const e: Effect = effect(() => {});",
      "const signalKind: 'signal' = typeOf(a);",
      "const computedKind: 'computed' = typeOf(b);",
      "const effectKind: 'effect' = typeOf(e);",
      "const either: Signal<number> | Computed<string> | Effect = Math.random() ? a : Math.random() ? b : e;",
      "const eitherKind: 'signal' | 'computed' | 'effect' = typeOf(either);",
      "const mixedSignals: Signal<number> | Signal<string> = Math.random() ? a : signal('x');",
      "const mixedKind: 'signal' | 'computed' | 'effect' = typeOf(mixedSignals);",
      "// @ts-expect-error only reactive handles are accepted",
      "typeOf(42);",
      "export { signalKind, computedKind, effectKind, eitherKind, mixedKind };",
      "const s: string = compute(b);",
      "const plain: number = untracked(() => 1);",
      "const withArgument: string = untracked((x: number) => String(x), 1);",
      "// @ts-expect-error the argument has the type the callback takes",
      "untracked((x: number) => x, 'x');",
      "export { plain, withArgument };",
      "const withContext: Effect = effect((x: { n: number }) => () => void x.n, { n: 1 });",
      "// @ts-expect-error the context has the type the callback takes",
      "effect((x: number) => void x, 'x');",
      "// @ts-expect-error a callback that takes a context is given one",
      "effect((x: number) => void x);",
      "export { withContext };",
      "set(a, 2);",
      "dispose(effect(() => void compute(b)));",
      "// @ts-expect-error a computed cannot be set",
      "set(b, 'x');",
      "const viaRead: string = read(b);",
      "const viaGet: number = get(a);",
      "const viaSignal: number = readSignal(a);",
      "export { viaRead, viaGet, viaSignal };",
      "// @ts-expect-error readSignal takes a signal; a computed is read with read or compute",
      "readSignal(b);",
      "// @ts-expect-error compute takes a computed",
      "compute(a);",
      "// Reading is covariant: a Signal<number> is a Readable<number | string>.",
      "const r: Readable<number | string> = a;",
      "// @ts-expect-error a signal is written, so it is invariant",
      "const w: Signal<number | string> = a;",
      "export { r, w };",
      "// Seeded computed: prev is T, not T | undefined.",
      "const total: Computed<number> = computed((prev) => prev + read(a), 0);",
      "const p: number = peek(total);",
      "update(a, (v) => v + 1);",
      "// @ts-expect-error update needs a signal",
      "update(total, (v) => v);",
      "// @ts-expect-error without a seed, prev may be undefined",
      "computed((prev: number) => prev + 1);",
      "export { p };",
      "export { s };",
    ].join("\n"));
  }
  const tsc = createRequire(path.join(root, "package.json")).resolve("typescript/bin/tsc");
  execFileSync(process.execPath, [tsc, "--noEmit", "--strict", "--module", "nodenext", "--moduleResolution", "nodenext", "--target", "es2022", "--skipLibCheck", "false", ...consumers], { stdio: "inherit" });
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// What npm would publish.
// npm itself, run by this node: no shell, no .cmd shim.
const npmCli =
  process.env.npm_execpath ??
  [path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), path.join(path.dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")].find((p) => existsSync(p));
if (npmCli === undefined) fail("npm not found");
const [packed] = JSON.parse(execFileSync(process.execPath, [npmCli, "pack", "--dry-run", "--json"], { cwd: root, encoding: "utf8" }));
const files = packed.files.map((f) => f.path).sort();
const stray = files.filter((f) => !/^(dist\/|README\.md$|LICENSE$|package\.json$)/.test(f));
if (stray.length) fail(`tarball carries ${stray.join(", ")}`);
console.log(`release check ok: esm + cjs smoke (production and development), declarations, ${files.length} files, ${(packed.size / 1024).toFixed(1)} KB packed`);
