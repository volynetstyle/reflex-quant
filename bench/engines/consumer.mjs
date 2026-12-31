// Published files after somebody else's minifier, for fresh.mjs.
//
//   node bench/engines/consumer.mjs <directory with node_modules> <out directory> [--tools esbuild,terser,swc,rolldown,let] <name>=<dist/index.js> [...]
//
// `<name>` is the file as it is. The others are the same file after esbuild (Vite up
// to 7), terser (webpack), swc (Next.js, Rspack) and rolldown (Vite 8), each with its
// defaults, and `<name>-let`, with every constant at the top made a variable and
// nothing else changed. The table says how many functions stand inside others, each
// a closure at every call, and how many top-level bindings are constants still.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { option } from "../protocol.mjs";
import { checkouts } from "../tools/counted.mjs";

const [at, out] = process.argv.slice(2).map((arg) => path.resolve(arg));
const refs = checkouts(process.argv.slice(4));
const tools = option(process.argv, "--tools", "esbuild,terser,swc,rolldown,let").split(",");
const require = createRequire(path.join(at, "package.json"));
const load = async (name) => import(pathToFileURL(require.resolve(name)).href);
const ts = createRequire(import.meta.url)("typescript");
const esbuild = await load("esbuild");
const terser = await load("terser");
const { default: swc } = await load("@swc/core");
const { rolldown } = await load("rolldown");
const parse = (text) => ts.createSourceFile("bundle.js", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);

function variables(code) {
  let from = 0;
  let text = "";
  for (const statement of parse(code).statements) {
    if (!ts.isVariableStatement(statement) || (statement.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    const start = statement.getStart();
    text += `${code.slice(from, start)}let`;
    from = start + "const".length;
  }
  return text + code.slice(from);
}

mkdirSync(out, { recursive: true });
console.log("| build | bytes | functions | inside others | const | let and var |\n| --- | ---: | ---: | ---: | ---: | ---: |");
for (const [name, entry] of refs) {
  const code = readFileSync(entry, "utf8");
  const made = {
    [name]: code,
    [`${name}-esbuild`]: (await esbuild.build({ entryPoints: [entry], bundle: true, minify: true, format: "esm", target: "es2022", write: false })).outputFiles[0].text,
    [`${name}-terser`]: (await terser.minify(code, { module: true, compress: {} })).code,
    [`${name}-swc`]: (await swc.minify(code, { module: true, compress: true, mangle: true })).code,
    [`${name}-rolldown`]: (await (await rolldown({ input: entry })).generate({ format: "esm", minify: true })).output[0].code,
    [`${name}-let`]: variables(code),
  };
  for (const [build, text] of Object.entries(made)) {
    if (build !== name && !tools.includes(build.slice(name.length + 1))) continue;
    writeFileSync(path.join(out, `${build}.mjs`), text);
    const count = { functions: 0, inside: 0, constant: 0, variable: 0 };
    const visit = (node, inside) => {
      const made = ts.isFunctionLike(node);
      if (made) count.functions++;
      if (made && inside) count.inside++;
      ts.forEachChild(node, (child) => void visit(child, inside || made));
    };
    const tree = parse(text);
    visit(tree, false);
    for (const statement of tree.statements) {
      if (ts.isFunctionDeclaration(statement)) count.variable++;
      if (!ts.isVariableStatement(statement)) continue;
      const { flags, declarations } = statement.declarationList;
      count[flags & ts.NodeFlags.Const ? "constant" : "variable"] += declarations.length;
    }
    console.log(`| ${build} | ${text.length} | ${count.functions} | ${count.inside} | ${count.constant} | ${count.variable} |`);
  }
}
