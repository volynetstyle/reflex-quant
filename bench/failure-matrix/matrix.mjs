// What four signals libraries do after a throw, and in a long effect cascade.
// Every cell is observed by running the program; nothing is hard-coded.
//
//   npm ci && node matrix.mjs
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as alien from "alien-signals";
import * as preact from "@preact/signals-core";
import * as quant from "reflex-quant";
import * as vue from "@vue/reactivity";
import { N, reorders } from "./reorders.mjs";

const require = createRequire(import.meta.url);
function version(name) {
  // Not every package exports package.json: walk up from its entry.
  let dir = dirname(require.resolve(name));
  for (;;) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      if (pkg.name === name) return pkg.version;
    } catch {}
    const parent = dirname(dir);
    if (parent === dir) return "unknown version";
    dir = parent;
  }
}

const dotValue = { get: (s) => s.value, set: (s, v) => void (s.value = v) };
const libs = {
  "alien-signals": { ...alien, get: (s) => s(), set: (s, v) => void s(v) },
  "@vue/reactivity": {
    signal: vue.shallowRef,
    computed: vue.computed,
    effect: vue.effect,
    ...dotValue,
  },
  "@preact/signals-core": {
    signal: preact.signal,
    computed: preact.computed,
    effect: preact.effect,
    ...dotValue,
  },
  "reflex-quant": { ...quant, get: quant.read },
};

/** Runs `fn`; returns the error it threw, if any. */
function caught(fn) {
  try {
    fn();
  } catch (e) {
    return e;
  }
}

/** A computed that throws while its source is negative. */
function failing({ signal, computed, get }) {
  const source = signal(1);
  const derived = computed(() => {
    if (get(source) < 0) throw new Error("boom");
    return get(source);
  });
  return { source, derived };
}

function cascade(lib, n) {
  const { signal, effect, get, set } = lib;
  const s = Array.from({ length: n + 1 }, () => signal(0));
  for (let i = 0; i < n; i++) {
    effect(() => {
      const v = get(s[i]);
      if (v) set(s[i + 1], v);
    });
  }
  const e = caught(() => set(s[0], 1));
  if (e) return `No: ${e.message}`;
  return get(s[n]) === 1 ? "Yes" : "No: value did not arrive";
}

const checks = {
  "Effect survives a computed that threw once"(lib) {
    const { signal, effect, get, set } = lib;
    const { source, derived } = failing(lib);
    const other = signal(0);
    let runs = 0;
    effect(() => {
      runs++;
      get(other);
      try {
        get(derived);
      } catch {}
    });
    caught(() => set(source, -1));
    caught(() => set(source, 2));
    const before = runs;
    for (let i = 1; i <= 1000; i++) caught(() => set(other, i));
    const after = runs - before;
    return after === 1000 ? "Yes" : `No: ${after} runs after 1000 writes`;
  },

  "Other queued effects still run when one throws"(lib) {
    const { signal, effect, get, set } = lib;
    const s = signal(0);
    let seen;
    effect(() => {
      if (get(s) === 1) throw new Error("boom");
    });
    effect(() => {
      seen = get(s);
    });
    caught(() => set(s, 1));
    if (seen === 1) return "Yes";
    caught(() => set(s, 2));
    return seen === 2 ? "No: only after the next write" : "No";
  },

  "Second read of a failed computed rethrows"(lib) {
    const { get, set } = lib;
    const { source, derived } = failing(lib);
    get(derived);
    set(source, -1);
    if (!caught(() => get(derived))) return "No: first read did not throw";
    let value;
    return caught(() => (value = get(derived)))
      ? "Yes"
      : `No: returns old value ${value}`;
  },

  "1,000 effects, each writing the next one's signal": (lib) =>
    cascade(lib, 1000),
  "The same with 3,000 effects": (lib) => cascade(lib, 3000),
};

const names = Object.keys(libs);
console.log(
  `Node ${process.version}, default stack size unless --stack-size is given\n`,
);
console.log(
  `| Check | ${names.map((n) => `${n} ${version(n)}`).join(" | ")} |`,
);
console.log(`| --- |${" --- |".repeat(names.length)}`);
for (const [label, check] of Object.entries(checks)) {
  console.log(`| ${label} | ${names.map((n) => check(libs[n])).join(" | ")} |`);
}

// Dependency links alien-signals recreates when the read order changes and the
// set of dependencies does not. Counted by identity on the public package.
console.log(
  `\n| Change (${N} rows + the list signal) | alien-signals: links recreated |\n| --- | ---: |`,
);
for (const [label, change] of Object.entries(reorders)) {
  const rows = Array.from({ length: N }, (_, i) => alien.signal(i));
  const list = alien.signal(rows);
  let node;
  alien.effect(() => {
    node ??= alien.getActiveSub();
    for (const row of list()) row();
  });
  const links = () => {
    const found = new Set();
    for (let l = node.deps; l; l = l.nextDep) found.add(l);
    return found;
  };
  const before = links();
  list(change(rows));
  console.log(
    `| ${label} | ${[...links()].filter((l) => !before.has(l)).length} |`,
  );
}
