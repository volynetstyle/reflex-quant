// The published package after somebody else's minifier, for fresh.mjs.
//
//   node bench/engines/consumer.mjs <directory with node_modules> <out directory> [<bundle>]
//
// `dist` is the file of the package as it is. The others are the same file after
// esbuild, terser (webpack), swc (Next.js, Rspack) and rolldown (Vite 8). A minifier
// may put a function that has one call into its caller, and then the sizes V8 goes
// by are others (research/LOG.md, "A read and a write leave room"). So the number
// of functions left, and of constant and variable bindings, says what it did.
// Given a bundle with its own names it starts from that and keeps them, so that V8
// can be asked about the functions (fresh.mjs --sizes).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [at, out, named] = process.argv.slice(2).map((arg) => path.resolve(arg));
const require = createRequire(path.join(at, "package.json"));
const load = async (name) => import(pathToFileURL(require.resolve(name)).href);
const ts = createRequire(import.meta.url)("typescript");
const entry = named ?? path.join(at, "node_modules/reflex-quant/dist/index.js");
const mangle = named === undefined;
const code = readFileSync(entry, "utf8");
// `set` is the one function that calls `write`, and tests the ring and the hold after it.
const asked = code.replace(/(function(?: set)?\((\w+), ?(\w+)\) ?\{\s*)(?=\w+\(\2, ?\3\) ?&& ?\w+ ?!== ?0)/, "$1/*@__NOINLINE__*/ ");
if (asked === code) throw new Error("the call of write is not where it was");

const esbuild = await load("esbuild");
const terser = await load("terser");
const { default: swc } = await load("@swc/core");
const { rolldown } = await load("rolldown");
const made = {
  dist: code,
  esbuild: (await esbuild.build({ entryPoints: [entry], bundle: true, minifySyntax: true, minifyWhitespace: mangle, minifyIdentifiers: mangle, format: "esm", target: "es2022", write: false })).outputFiles[0].text,
  terser: (await terser.minify(code, { module: true, compress: {}, mangle, format: { beautify: !mangle } })).code,
  // One cause less each: `x !== x` stays strict; no function goes into its only
  // caller; both; the call of `write` asks for that itself.
  "terser-strict": (await terser.minify(code, { module: true, compress: { comparisons: false }, mangle, format: { beautify: !mangle } })).code,
  "terser-calls": (await terser.minify(code, { module: true, compress: { reduce_vars: false }, mangle, format: { beautify: !mangle } })).code,
  "terser-both": (await terser.minify(code, { module: true, compress: { reduce_vars: false, comparisons: false }, mangle, format: { beautify: !mangle } })).code,
  "terser-asked": (await terser.minify(asked, { module: true, compress: {}, mangle, format: { beautify: !mangle } })).code,
  swc: (await swc.minify(code, { module: true, compress: true, mangle, format: { beautify: !mangle } })).code,
  "swc-strict": (await swc.minify(code, { module: true, compress: { comparisons: false }, mangle, format: { beautify: !mangle } })).code,
  rolldown: (await (await rolldown({ input: entry })).generate({ format: "esm", minify: mangle ? true : { compress: true, mangle: false, codegen: false } })).output[0].code,
};

mkdirSync(out, { recursive: true });
console.log("| build | bytes | functions | made at every call | const | let and var |\n| --- | ---: | ---: | ---: | ---: | ---: |");
for (const [name, text] of Object.entries(made)) {
  writeFileSync(path.join(out, `${name}.mjs`), text);
  const count = { functions: 0, made: 0, constant: 0, variable: 0 };
  const visit = (node) => {
    if (ts.isFunctionLike(node)) count.functions++;
    if (ts.isCallExpression(node) && ts.isParenthesizedExpression(node.expression) && ts.isFunctionLike(node.expression.expression)) count.made++;
    ts.forEachChild(node, visit);
  };
  const tree = ts.createSourceFile("bundle.js", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  visit(tree);
  for (const statement of tree.statements) {
    if (ts.isFunctionDeclaration(statement)) count.variable++;
    if (!ts.isVariableStatement(statement)) continue;
    const { flags, declarations } = statement.declarationList;
    count[flags & ts.NodeFlags.Const ? "constant" : "variable"] += declarations.length;
  }
  console.log(`| ${name} | ${text.length} | ${count.functions} | ${count.made} | ${count.constant} | ${count.variable} |`);
}
