// Callable-handle surface variants on the real kernel (research/CALLABLE.md).
//
//   node research/callable/build.mjs     -> .cache/callable/<variant>/index.mjs
//
// A plain   handle = Node (main): readSignal(h) / read(h)
// B fnnode  handle = Node, and the Node is a function: h() (fields land in a PropertyArray)
// C bound   handle = track.bind(node) / read.bind(node): h(); Node unchanged
// D split   as C, and a signal's state drops firstDep, lastDep, gen
// Each source copy stays in .cache/callable/src/<variant>; QUANT_SRC=<dir> runs the suite on it.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const out = path.join(root, ".cache/callable");
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");
const nodeLiteral = `  return {
    flags,
    value,
    ver: 0,
    fn,
    firstDep: null,
    lastDep: null,
    firstSub: null,
    slot: null,
    gen: 0,
  };`;
const edits = {
  plain: [],
  fnnode: [[nodeLiteral, `  // A function per node: the handle is the node, and calling it reads it.
  const n: any = fn === null
    ? function self(): unknown { return track(self as unknown as Node); }
    : function self(): unknown { return read(self as unknown as Node); };
  n.flags = flags;
  n.value = value;
  n.ver = 0;
  n.fn = fn;
  n.firstDep = null;
  n.lastDep = null;
  n.firstSub = null;
  n.slot = null;
  n.gen = 0;
  return n;`], ['import { stats } from "./instrumentation";', 'import { stats } from "./instrumentation";\nimport { read, track } from "./kernel";']],
  bound: [],
  closure: [],
  selfprop: [],
  "plain-pad": [],
  "bound-late": [],
  split: [[nodeLiteral, `  // A signal never has dependencies or runs: no firstDep, lastDep, gen.
  if (fn === null) return { flags, value, ver: 0, fn, firstSub: null, slot: null } as unknown as Node;
${nodeLiteral}`]],
};
edits.selfsplit = edits.split;
const entry = {
  plain: `import { signal, computed, readSignal, read, set } from "./index";
export const name = "plain";
export const sig = (v) => { const n = signal(v); return { h: n, n }; };
export const comp = (f) => { const n = computed(f); return { h: n, n }; };
export const rs = (h) => readSignal(h);
export const rc = (h) => read(h);
export { set };`,
  fnnode: `import { signal, computed, set } from "./index";
export const name = "fnnode";
export const sig = (v) => { const n = signal(v); return { h: n, n }; };
export const comp = (f) => { const n = computed(f); return { h: n, n }; };
export const rs = (h) => h();
export const rc = (h) => h();
export { set };`,
};
entry.bound = `import { signal, computed, set } from "./index";
import { read, track } from "./kernel";
function readSignalThis() { return track(this); }
function readComputedThis() { return read(this); }
export const name = "BOUND";
export const sig = (v) => { const n = signal(v); return { h: readSignalThis.bind(n), n }; };
export const comp = (f) => { const n = computed(f); return { h: readComputedThis.bind(n), n }; };
export const rs = (h) => h();
export const rc = (h) => h();
export { set };`;
entry.split = entry.bound.replace("BOUND", "split");
entry.bound = entry.bound.replace("BOUND", "bound");
const sigsLoop = "export const sigs = (n, f) => Array.from({ length: n }, (_, i) => sig(f(i)));";
const closure = `import { signal, computed, set } from "./index";
import { read, track } from "./kernel";
export const name = "closure";
export const sig = (v) => { const n = signal(v); return { h: () => track(n), n }; };
export const comp = (f) => { const n = computed(f); return { h: () => read(n), n }; };
export const rs = (h) => h();
export const rc = (h) => h();
export { set };`;
const self = (name) => `import { signal, computed, set } from "./index";
import { read, track } from "./kernel";
export const name = "${name}";
export const sig = (v) => { const n = signal(v); const h = function self() { return track(self.node); }; h.node = n; return { h, n }; };
export const comp = (f) => { const n = computed(f); const h = function self() { return read(self.node); }; h.node = n; return { h, n }; };
export const rs = (h) => h();
export const rc = (h) => h();
export { set };`;
// Layout control: plain nodes, each followed by a retained object about the size of Function-as-Node's overhead.
const plainPad = entry.plain.replace('export const name = "plain";', 'export const name = "plain-pad";' + "\nconst pads = [];\n" + "const pad = () => pads.push({ a: 0, b: 0, c: 0, d: 0, e: 0, f: 0, g: 0, h: 0 });")
  .replace("export const sig = (v) => { const n = signal(v); return { h: n, n }; };", "export const sig = (v) => { const n = signal(v); pad(); return { h: n, n }; };");
// Layout control: bound handles made after all source nodes, not interleaved with them.
const boundLate = entry.bound.replace('"bound"', '"bound-late"') + "\nexport const sigs = (n, f) => { const ns = Array.from({ length: n }, (_, i) => signal(f(i))); return ns.map((x) => ({ h: readSignalThis.bind(x), n: x })); };";
Object.assign(entry, { closure, selfprop: self("selfprop"), selfsplit: self("selfsplit"), "plain-pad": plainPad, "bound-late": boundLate });
for (const id of ["plain", "fnnode", "bound", "split", "closure", "selfprop", "selfsplit", "plain-pad"]) entry[id] += "\n" + sigsLoop;

rmSync(out, { recursive: true, force: true });
for (const [id, list] of Object.entries(edits)) {
  const dir = path.join(out, "src", id);
  cpSync(path.join(root, "src"), dir, { recursive: true });
  const file = path.join(dir, "graph.ts");
  let text = readFileSync(file, "utf8");
  for (const [find, replace] of list) {
    if (text.split(find).length !== 2) throw new Error(`${id}: edit not found once: ${find.slice(0, 50)}`);
    text = text.replace(find, replace);
  }
  writeFileSync(file, text);
  writeFileSync(path.join(dir, "probe-entry.ts"), entry[id]);
  await esbuild.build({
    entryPoints: [path.join(dir, "probe-entry.ts")], bundle: true, format: "esm", platform: "neutral",
    minify: true, target: "es2022", define: { __STATS__: "false", __DEV__: "false" },
    outfile: path.join(out, id, "index.mjs"), logLevel: "warning",
  });
}
console.log(`callable variants: ${Object.keys(edits).join(", ")}`);
