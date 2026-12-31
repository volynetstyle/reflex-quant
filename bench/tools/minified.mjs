// The package as applications ship it. An application's build minifies the
// published file again, and what it changes can cost time though it changes no
// answer (research/LOG.md, "What an application's minifier does to a write").
//
// These are the tools Quant answers for, each with its defaults for a module:
// esbuild (Vite up to 7), terser (webpack), swc (Next.js, Rspack) and rolldown
// with oxc (Vite 8).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

/** Names stay when V8 is asked about them; the code is the same. */
export const MINIFIERS = {
  esbuild: async (file, mangle) =>
    (await require("esbuild").build({ entryPoints: [file], bundle: true, minifySyntax: true, minifyWhitespace: true, minifyIdentifiers: mangle, format: "esm", target: "es2022", write: false, logLevel: "warning" })).outputFiles[0].text,
  terser: async (file, mangle) =>
    (await require("terser").minify(readFileSync(file, "utf8"), { module: true, compress: {}, mangle })).code,
  swc: async (file, mangle) =>
    (await require("@swc/core").minify(readFileSync(file, "utf8"), { module: true, compress: true, mangle })).code,
  rolldown: async (file, mangle) =>
    generate({ input: file }, mangle ? true : { compress: true, mangle: false, codegen: false }),
};

async function generate(options, minify) {
  const { rolldown } = await import("rolldown");
  const build = await rolldown({ logLevel: "warn", ...options });
  try {
    return (await build.generate({ format: "esm", minify })).output[0].code;
  } finally {
    await build.close();
  }
}

/** What is left of a module for an application that imports only these names. */
export function imported(file, names) {
  const entry = "\0application";
  return generate({
    input: entry,
    plugins: [{
      name: "application",
      resolveId: (id) => (id === entry ? id : undefined),
      load: (id) => (id === entry ? `export { ${names.join(", ")} } from ${JSON.stringify(path.resolve(file).replaceAll("\\", "/"))};` : undefined),
    }],
  }, false);
}
