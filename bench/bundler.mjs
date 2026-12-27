// How a checkout bundles its release, so that a bench bundle is the program
// its users run: its own scripts/bundle.mjs, or esbuild alone in a version
// from before there was one.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export async function bundler(checkout) {
  const own = path.join(checkout, "scripts/bundle.mjs");
  if (existsSync(own)) return (await import(pathToFileURL(own).href)).bundle;
  const esbuild = createRequire(import.meta.url)("esbuild");
  return (options) => esbuild.build({ ...options, bundle: true });
}
