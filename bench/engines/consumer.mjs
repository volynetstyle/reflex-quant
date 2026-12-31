// The published package after somebody else's minifier, for fresh.mjs.
//
//   node bench/engines/consumer.mjs <directory with node_modules> <out directory>
//
// `dist` is the file of the package as it is. The others are the same file after
// esbuild, terser (what webpack uses) and rolldown (what Vite uses). A minifier
// may put a function that has one call into its caller, and then the sizes V8 goes
// by are others (research/LOG.md, "A read and a write leave room"). So the number
// of functions left, and of constant and variable bindings, says what it did.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [at, out] = process.argv.slice(2).map((arg) => path.resolve(arg));
const require = createRequire(path.join(at, "package.json"));
const load = async (name) => import(pathToFileURL(require.resolve(name)).href);
const ts = createRequire(import.meta.url)("typescript");
const entry = path.join(at, "node_modules/reflex-quant/dist/index.js");
const code = readFileSync(entry, "utf8");

const esbuild = await load("esbuild");
const terser = await load("terser");
const { rolldown } = await load("rolldown");
const made = {
  dist: code,
  esbuild: (await esbuild.build({ entryPoints: [entry], bundle: true, minify: true, format: "esm", target: "es2022", write: false })).outputFiles[0].text,
  terser: (await terser.minify(code, { module: true, compress: { passes: 2 }, mangle: true })).code,
  rolldown: (await (await rolldown({ input: entry })).generate({ format: "esm", minify: true })).output[0].code,
};

mkdirSync(out, { recursive: true });
console.log("| build | bytes | functions | const | let and var |\n| --- | ---: | ---: | ---: | ---: |");
for (const [name, text] of Object.entries(made)) {
  writeFileSync(path.join(out, `${name}.mjs`), text);
  const count = { functions: 0, constant: 0, variable: 0 };
  const visit = (node) => {
    if (ts.isFunctionLike(node)) count.functions++;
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
  console.log(`| ${name} | ${text.length} | ${count.functions} | ${count.constant} | ${count.variable} |`);
}
