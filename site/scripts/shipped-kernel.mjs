// The kernel the site ships, with the research counters compiled in. The labs run on the published
// package, so their models are checked against its sources and not against whatever `src` holds: a
// release changes the version here before npm has it, and the site keeps the old one until it is
// moved. While both versions are the same, the sources are `src`; otherwise they come from the tag
// of the version that is installed, which a shallow checkout fetches.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "../..");
const versionOf = (dir) => JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version;
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function sources(out) {
  const shipped = versionOf(path.join(root, "site/node_modules/reflex-quant"));
  const here = versionOf(root);
  if (shipped === here) return path.join(root, "src");
  const tag = `v${shipped}`;
  try {
    git("rev-parse", "--verify", "--quiet", `refs/tags/${tag}`);
  } catch {
    git("fetch", "--quiet", "--depth", "1", "origin", `refs/tags/${tag}:refs/tags/${tag}`);
  }
  const src = path.join(out, "src");
  mkdirSync(src, { recursive: true });
  for (const file of git("ls-tree", "--name-only", tag, "src/").split("\n").filter((name) => name.endsWith(".ts"))) {
    writeFileSync(path.join(src, path.basename(file)), git("show", `${tag}:${file}`));
  }
  const note = `the site ships reflex-quant ${shipped}, this is ${here}: checked against ${tag}. Once ${here} is on npm: npm --prefix site install reflex-quant@^${here}`;
  console.log(process.env.GITHUB_ACTIONS === "true" ? `::notice::${note}` : note);
  return src;
}

/** `name` is the caller's directory under .cache; the kernel comes with its `stats`. */
export async function shippedKernel(name) {
  const out = path.join(root, ".cache", name);
  mkdirSync(out, { recursive: true });
  const src = sources(out).split(path.sep).join("/");
  const entry = path.join(out, "entry.mjs");
  writeFileSync(entry, `export * from "${src}/index.ts";\nexport { stats } from "${src}/instrumentation.ts";\n`);
  const outfile = path.join(out, "quant-stats.mjs");
  await createRequire(path.join(root, "package.json"))("esbuild").build({
    entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", target: "es2022",
    define: { __STATS__: "true", __DEV__: "false" }, outfile, logLevel: "error",
  });
  return import(pathToFileURL(outfile).href);
}
