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

// Callable handles (reflex-quant): calling a handle reads it, and the entry
// shares core's graph: a core computed tracks a callable signal. With a
// kernel of its own, the core computed would keep its first value.
function smokeCallable(api, coreApi, format) {
  const a = api.signal(1);
  const b = api.computed(() => a() * 2);
  if (typeof a !== "function" || b() !== 2) fail(`${format}: a handle call did not read`);
  api.set(a, 3);
  if (b() !== 6 || api.read(b) !== 6) fail(`${format}: a handle call did not track`);
  const viaCore = coreApi.computed(() => api.read(a) + 1);
  if (coreApi.compute(viaCore) !== 4) fail(`${format}: core did not read a callable signal`);
  api.set(a, 4);
  if (coreApi.compute(viaCore) !== 5) fail(`${format}: reflex-quant and reflex-quant/core do not share one graph`);
}

const load = {
  esm: async (file) => import(pathToFileURL(path.join(root, file)).href),
  cjs: async (file) => createRequire(import.meta.url)(path.join(root, file)),
};
const builds = [];
for (const entry of [".", "./core"]) {
  for (const [format, condition, label] of [["esm", "import", "esm"], ["cjs", "require", "cjs"]]) {
    for (const [build, suffix] of [["default", ""], ["development", " development"]]) {
      const file = pkg.exports[entry][condition][build];
      builds.push({ entry, format, build, file, label: `${entry} ${label}${suffix}`, api: await load[format](file) });
    }
  }
}
const buildOf = (entry, format, build) => builds.find((b) => b.entry === entry && b.format === format && b.build === build);
for (const b of builds) {
  smoke(b.api, b.label);
  if (Object.keys(b.api).sort().join() !== Object.keys(buildOf(b.entry, "esm", "default").api).sort().join()) fail(`${b.label} exports different names`);
  if (b.entry === ".") smokeCallable(b.api, buildOf("./core", b.format, b.build).api, b.label);
}
if (Object.keys(buildOf(".", "esm", "default").api).sort().join() !== Object.keys(buildOf("./core", "esm", "default").api).sort().join()) {
  fail("reflex-quant and reflex-quant/core export different names");
}
const esm = buildOf("./core", "esm", "default").api;
const callableEsm = buildOf(".", "esm", "default").api;
// CommonJS exports are data properties under the interop marker, in strict
// mode like the ESM build (scripts/build.mjs).
for (const { api, label: format, file } of builds.filter((b) => b.format === "cjs")) {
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
for (const { api, label: format } of builds.filter((b) => b.build === "development")) {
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
for (const { label: format, file } of builds.filter((b) => b.build === "default")) {
  if (readFileSync(path.join(root, file), "utf8").includes(cycleError)) fail(`${format}: production artifact carries the cycle diagnostic`);
}
console.log("build split: development diagnoses C1; production artifacts omit the cycle diagnostic");

// Minification changes nothing: the minified build and its unminified twin
// run every bench scenario, and every step returns the same value.
{
  const plain = await import(pathToFileURL(path.join(root, ".cache/release/plain.js")).href);
  const { scenarios } = await import(pathToFileURL(path.join(root, "bench/scenarios.mjs")).href);
  let steps = 0;
  // The callable entry runs the same scenarios through its handles.
  for (const s of scenarios) {
    const a = s.setup(esm);
    const b = s.setup(plain);
    const c = s.setup(callableEsm);
    for (let i = 1; i <= 300; i++, steps++) {
      const x = a(i);
      const y = b(i);
      const z = c(i);
      if (!Object.is(x, y)) fail(`minified build differs on ${s.id} step ${i}: ${x} vs ${y}`);
      if (!Object.is(x, z)) fail(`callable entry differs on ${s.id} step ${i}: ${z} vs ${x}`);
    }
  }
  console.log(`minified = unminified = callable on ${scenarios.length} scenarios, ${steps} steps`);
}

// Counter names are distinct from graph fields, so they remain recognizable
// in the minified outputs and the named, syntax-optimized twin.
const counterSource = ts.createSourceFile("instrumentation.ts", readFileSync(path.join(root, "src/instrumentation.ts"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const counterDeclaration = counterSource.statements.flatMap((statement) => ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []).find((declaration) => ts.isIdentifier(declaration.name) && declaration.name.text === "stats");
if (!counterDeclaration || !counterDeclaration.initializer || !ts.isObjectLiteralExpression(counterDeclaration.initializer)) fail("cannot inspect research counter names");
const counterNames = new Set(counterDeclaration.initializer.properties.map((property) => property.name?.getText(counterSource)));

// Parse the artifacts: no static or dynamic imports, CommonJS require, or
// re-exports from another module. The callable entry may reference only the
// core file of its own format and build, through a static import or require.
function checkStandalone(file, rejectCounters = false, core = null) {
  const allowed = (node) => {
    if (core === null) return false;
    if (ts.isImportDeclaration(node)) return ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === core;
    return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" &&
      node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === core;
  };
  const code = readFileSync(path.join(root, file), "utf8");
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (tree.parseDiagnostics.length) fail(`${file} is not valid JavaScript`);
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) ||
        (ts.isExportDeclaration(node) && node.moduleSpecifier) ||
        (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require")))) {
      if (!allowed(node)) fail(`${file} references another module`);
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
const expected = ["core", "index"].flatMap((entry) => [
  "cjs", "cjs.map", "d.cts", "d.ts",
  "development.cjs", "development.cjs.map", "development.js", "development.js.map",
  "js", "js.map",
].map((extension) => `${entry}.${extension}`)).sort();
if (readdirSync(path.join(root, "dist")).sort().join() !== expected.join()) fail("unexpected files in dist");
for (const file of ["dist/core.js", "dist/core.cjs", "dist/core.development.js", "dist/core.development.cjs", ".cache/release/inspect.js"]) {
  checkStandalone(file, file.endsWith("inspect.js"));
}
for (const extension of ["js", "cjs", "development.js", "development.cjs"]) {
  checkStandalone(`dist/index.${extension}`, true, `./core.${extension}`);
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
// one allocation site per shape, so V8 sees one Node map and one Edge map.
function checkShape(file, names = {}, expected = 1) {
  const tree = ts.createSourceFile(file, readFileSync(path.join(root, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const sites = { node: 0, edge: 0 };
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
    ts.forEachChild(node, visit);
  }
  visit(tree);
  if (sites.node !== expected || sites.edge !== expected) fail(`${file}: ${sites.node} Node and ${sites.edge} Edge allocation sites, expected ${expected} each`);
}
for (const file of ["dist/core.js", "dist/core.cjs"]) checkShape(file, fieldManifest.mangled);
for (const file of ["dist/core.development.js", "dist/core.development.cjs", ".cache/release/inspect.js"]) checkShape(file);
// The callable entry carries no kernel: no Node or Edge is allocated there.
for (const file of ["dist/index.js", "dist/index.cjs"]) checkShape(file, fieldManifest.mangled, 0);
for (const file of ["dist/index.development.js", "dist/index.development.cjs"]) checkShape(file, {}, 0);
console.log(`release shape: ${fields.length} single-character graph fields, one Node and one Edge allocation site, none in the callable entry`);
for (const file of ["core.d.ts", "core.d.cts", "index.d.ts", "index.d.cts"]) {
  const tree = ts.createSourceFile(file, readFileSync(path.join(root, "dist", file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  if (tree.statements.some((node) => ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier))) fail(`${file} references another module`);
}
const gzip = (file) => gzipSync(readFileSync(path.join(root, "dist", file))).length;
console.log(`bundles, gzip: core ${gzip("core.js")} bytes (development ${gzip("core.development.js")}), callable layer ${gzip("index.js")} (development ${gzip("index.development.js")})`);

// A consumer project in strict mode, against the shipped declarations.
const tmp = mkdtempSync(path.join(tmpdir(), "reflex-quant-types-"));
try {
  const consumers = [];
  // The function API is shared by both entries.
  for (const [extension, entry] of [["mts", "core.js"], ["cts", "core.cjs"], ["mts", "index.js"], ["cts", "index.cjs"]]) {
    const consumer = path.join(tmp, `use-${entry.replace(".", "-")}.${extension}`);
    consumers.push(consumer);
    writeFileSync(consumer, [
      `import { signal, computed, effect, read, get, readSignal, compute, peek, set, update, dispose, typeOf, type Signal, type Computed, type Effect, type Readable } from ${JSON.stringify(path.join(root, "dist", entry).replaceAll("\\", "/"))};`,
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
  // Callable handles: calls are typed, and the two kinds of handles do not mix.
  for (const [extension, format] of [["mts", "js"], ["cts", "cjs"]]) {
    const consumer = path.join(tmp, `callable.${extension}`);
    consumers.push(consumer);
    const from = (entry) => JSON.stringify(path.join(root, "dist", `${entry}.${format}`).replaceAll("\\", "/"));
    writeFileSync(consumer, [
      `import { signal, computed, effect, read, set, peek, dispose, typeOf, batch, untracked, type Signal, type Computed, type Readable } from ${from("index")};`,
      `import { signal as coreSignal } from ${from("core")};`,
      "const a: Signal<number> = signal(1);",
      "const b: Computed<string> = computed(() => String(a()));",
      "const n: number = a();",
      "const s: string = b();",
      "const viaRead: string = read(b);",
      "const viaPeek: number = peek(a);",
      "const fromHandle: Computed<number> = computed(a);",
      "const inBatch: number = batch(() => untracked(() => a()));",
      "export { n, s, viaRead, viaPeek, fromHandle, inBatch };",
      "const signalKind: 'signal' = typeOf(a);",
      "const effectKind: 'effect' = typeOf(effect(() => void b()));",
      "export { signalKind, effectKind };",
      "dispose(b);",
      "const r: Readable<number | string> = a;",
      "// @ts-expect-error a signal is written, so it is invariant",
      "const w: Signal<number | string> = a;",
      "export { r, w };",
      "// @ts-expect-error a computed cannot be set",
      "set(b, 'x');",
      "// @ts-expect-error a plain function is not a handle",
      "read(() => 1);",
      "// @ts-expect-error a core handle is not a callable handle",
      "set(coreSignal(1), 2);",
      "// @ts-expect-error a handle call takes no argument",
      "a(2);",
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
