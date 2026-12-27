// What the graph takes and what a step leaves behind, for any number of builds:
// bytes held by a node and by a relation, bytes allocated by an event at rest,
// the collector's share of a graph that is built and torn down all the time,
// and what is still held after a deep walk and after repeated failures.
//
//   node bench/tools/memory.mjs [--only <regexp>] [--out <file.json>] <name>=<checkout or bundle.mjs> [...]
//
// The first build is the reference. Every probe has a process of its own, so
// nothing in the heap comes from another one. The closures of the probe count
// too, and are the same for all builds: compare columns, not a number alone.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PerformanceObserver } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { getHeapStatistics } from "node:v8";
import { option } from "../protocol.mjs";
import { bundle, checkouts, each, run } from "./counted.mjs";

const range = (length) => Array.from({ length }, (_, i) => i);
const used = () => getHeapStatistics().used_heap_size;
const settled = () => {
  for (let i = 0; i < 4; i++) globalThis.gc();
  return used();
};

/** Bytes that stay for each of `count` things `make` returns or leaves in a graph. */
function held(count, make) {
  make();
  const before = settled();
  const kept = make();
  const after = settled();
  if (kept === undefined) throw new Error("nothing to hold");
  return (after - before) / count;
}

/** Bytes one step allocates once the code is optimized. The young generation is large, so nothing is collected in between. */
function allocated(step, { warm = 20_000, steps = 2_000 } = {}) {
  let sink = 0;
  for (let i = 1; i <= warm; i++) sink ^= step(i) | 0;
  let least = Infinity;
  for (let round = 0, i = warm + 1; round < 5; round++) {
    globalThis.gc();
    const before = used();
    for (const end = i + steps; i < end; i++) sink ^= step(i) | 0;
    least = Math.min(least, (used() - before) / steps);
  }
  if (sink === 0.5) throw new Error();
  return least;
}

const N = 20_000;
const sum = (api, sources) => {
  let total = 0;
  for (const s of sources) total += api.readSignal(s);
  return total;
};
const quietly = (action) => {
  try {
    action();
  } catch {
    // The probe wants the failure.
  }
};

/** name -> [unit, probe]; a probe returns one number. */
const probes = {
  "held: a signal": ["bytes", (api) => held(N, () => range(N).map((i) => api.signal(i)))],
  "held: a computed that has read nothing": ["bytes", (api) => held(N, () => range(N).map(() => api.computed(() => 0)))],
  "held: a relation of a wide reader": ["bytes", (api) => {
    const sources = range(1000).map((i) => api.signal(i));
    return held(20 * 1000, () => {
      const readers = range(20).map(() => api.computed(() => sum(api, sources)));
      for (const c of readers) api.compute(c);
      return readers;
    });
  }],
  "held: a computed with its one relation": ["bytes", (api) => {
    const s = api.signal(1);
    return held(N, () => {
      const cs = range(N).map(() => api.computed(() => api.readSignal(s)));
      for (const c of cs) api.compute(c);
      return cs;
    });
  }],
  // What is kept for a run that failed: the same relations as above, but only a failed run has made them.
  "held: a relation of a wide reader that failed": ["bytes", (api) => {
    const sources = range(1000).map((i) => api.signal(i));
    return held(20 * 1000, () => {
      const readers = range(20).map(() => api.computed(() => {
        sum(api, sources);
        throw new Error("held");
      }));
      for (const c of readers) quietly(() => api.compute(c));
      return readers;
    });
  }],
  "held: a failed computed with its one relation": ["bytes", (api) => {
    const s = api.signal(1);
    const error = new Error("held");
    return held(N, () => {
      const cs = range(N).map(() => api.computed(() => {
        api.readSignal(s);
        throw error;
      }));
      for (const c of cs) quietly(() => api.compute(c));
      return cs;
    });
  }],
  "allocated: a write and a read in order of 64": ["bytes", (api) => {
    const sources = range(64).map((i) => api.signal(i));
    const c = api.computed(() => sum(api, sources));
    api.compute(c);
    return allocated((i) => (api.set(sources[i % 64], i & 1023), api.compute(c)));
  }],
  "allocated: an effect runs again": ["bytes", (api) => {
    const s = api.signal(0);
    let seen = 0;
    api.effect(() => void (seen ^= api.readSignal(s)));
    return allocated((i) => (api.set(s, i & 1023), seen));
  }],
  "allocated: a cut-off chain of 100": ["bytes", (api) => {
    const s = api.signal(1);
    let last = api.computed(() => (api.readSignal(s) > 0 ? 1 : 0));
    for (let k = 0; k < 100; k++) {
      const prev = last;
      last = api.computed(() => api.compute(prev) + 1);
      api.compute(last);
    }
    return allocated((i) => (api.set(s, (i & 1023) + 1), api.compute(last)));
  }],
  "allocated: 64 reads in another order": ["bytes", (api) => {
    const turn = api.signal(0);
    const sources = range(64).map((i) => api.signal(i));
    const orders = [1, 37, 11, 63].map((by) => sources.map((_, i) => sources[(i * by) % 64]));
    const c = api.computed(() => sum(api, orders[api.readSignal(turn)]));
    api.compute(c);
    return allocated((i) => (api.set(turn, i & 3), api.compute(c)));
  }],
  "allocated: 32 of 64 sources are new": ["bytes", (api) => {
    const turn = api.signal(0);
    const sources = range(96).map((i) => api.signal(i));
    const sets = [sources.slice(0, 64), sources.slice(32)];
    const c = api.computed(() => sum(api, sets[api.readSignal(turn)]));
    api.compute(c);
    return allocated((i) => (api.set(turn, i & 1), api.compute(c)));
  }],
  "allocated: a wide reader fails early": ["bytes", (api) => {
    const at = api.signal(0);
    const sources = range(256).map((i) => api.signal(i));
    const error = new Error("early");
    const c = api.computed(() => {
      if (api.readSignal(at) !== 0) throw error;
      return sum(api, sources);
    });
    api.compute(c);
    return allocated((i) => (api.set(at, (i & 1023) + 1), quietly(() => api.compute(c)), 0));
  }],
  "allocated: a failed run finds a new source": ["bytes", (api) => {
    const at = api.signal(0);
    const other = range(2).map((i) => api.signal(i));
    const error = new Error("new");
    const c = api.computed(() => {
      const i = api.readSignal(at);
      if (i === 0) return 0;
      api.readSignal(other[i & 1]);
      throw error;
    });
    api.compute(c);
    return allocated((i) => (api.set(at, (i & 1023) + 1), quietly(() => api.compute(c)), 0));
  }],
  "allocated: a failed run reads 64 new sources again": ["bytes", (api) => {
    const at = api.signal(0);
    const sources = range(64).map((i) => api.signal(i));
    const error = new Error("again");
    const c = api.computed(() => {
      if (api.readSignal(at) === 0) return 0;
      sum(api, sources);
      throw error;
    });
    api.compute(c);
    return allocated((i) => (api.set(at, (i & 1023) + 1), quietly(() => api.compute(c)), 0));
  }],
  // Wider than what the work stack keeps at rest. In another order the run may have to grow it again.
  ...Object.fromEntries(["the same", "another"].map((order) => [`allocated: a failed run reads 4096 new sources again in ${order} order`, ["bytes", (api) => {
    const at = api.signal(0);
    const forwards = range(4096).map((i) => api.signal(i));
    const ways = [order === "another" ? [...forwards].reverse() : forwards, forwards];
    const error = new Error("again");
    const c = api.computed(() => {
      const t = api.readSignal(at);
      if (t === 0) return 0;
      sum(api, ways[t & 1]);
      throw error;
    });
    api.compute(c);
    return allocated((i) => (api.set(at, (i & 1023) + 1), quietly(() => api.compute(c)), 0), { warm: 1_000, steps: 100 });
  }]])),
  "allocated: a failure with 64 new sources, then a success": ["bytes", (api) => {
    const at = api.signal(0);
    const sources = range(64).map((i) => api.signal(i));
    const error = new Error("then");
    const c = api.computed(() => {
      if ((api.readSignal(at) & 1) === 0) return 0;
      sum(api, sources);
      throw error;
    });
    api.compute(c);
    return allocated((i) => (api.set(at, i & 1023), quietly(() => api.compute(c)), 0));
  }],
  "collector: effects of 16 sources come and go": ["ms", async (api) => {
    const sources = range(16).map((i) => api.signal(i));
    let spent = 0;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) spent += entry.duration;
    });
    observer.observe({ entryTypes: ["gc"] });
    const alive = new Array(4096).fill(null);
    for (let i = 0; i < 200_000; i++) {
      const k = i & 4095;
      if (alive[k] !== null) api.dispose(alive[k]);
      alive[k] = api.effect(() => void sum(api, sources));
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    observer.disconnect();
    return spent;
  }],
  "left: after a demand through 20000 nodes": ["bytes", (api) => {
    const s = api.signal(1);
    let last = api.computed(() => (api.readSignal(s) > 0 ? 1 : 0));
    for (let k = 0; k < N; k++) {
      const prev = last;
      last = api.computed(() => api.compute(prev));
      api.compute(last);
    }
    const step = (i) => (api.set(s, i), api.compute(last));
    for (let i = 1; i < 20; i++) step(i);
    const top = api.computed(() => 0);
    api.compute(top);
    const before = settled();
    for (let i = 20; i < 40; i++) step(i);
    return settled() - before;
  }],
  ...Object.fromEntries([
    ["a success", (api, c, at) => (api.set(at, 0), api.compute(c))],
    ["a disposal", (api, c) => api.dispose(c)],
  ].map(([end, finish]) => [`left: after 100 failures with 50000 new sources and ${end}`, ["bytes", (api) => {
    const at = api.signal(0);
    const forwards = range(50_000).map((i) => api.signal(i));
    // Every run in the other direction, so that no buffer is spared its growth.
    const ways = [[...forwards].reverse(), forwards];
    const error = new Error("wide");
    const reader = () => {
      const c = api.computed(() => {
        const t = api.readSignal(at);
        if (t === 0) return 0;
        sum(api, ways[t & 1]);
        throw error;
      });
      api.compute(c);
      return c;
    };
    const series = (c, failures) => {
      for (let i = 1; i <= failures; i++) {
        api.set(at, i);
        quietly(() => api.compute(c));
      }
      finish(api, c, at);
    };
    // Once to compile and to give everything its shape; then what is there is there.
    series(reader(), 3);
    api.set(at, 0);
    const c = reader();
    const before = settled();
    series(c, 100);
    const left = settled() - before;
    if (c === undefined) throw new Error();
    return left;
  }]])),
  // Two lengths: what stays has to be the same for both.
  ...Object.fromEntries([20_000, 200_000].map((failures) => [`left: after ${failures} failures, each with a new source`, ["bytes", (api) => {
    const at = api.signal(0);
    const error = new Error("new");
    const c = api.computed(() => {
      if (api.readSignal(at) === 0) return 0;
      api.readSignal(api.signal(1));
      throw error;
    });
    api.compute(c);
    const fail = (i) => (api.set(at, i), quietly(() => api.compute(c)));
    for (let i = 1; i <= 100; i++) fail(i);
    const before = settled();
    for (let i = 101; i <= 100 + failures; i++) fail(i);
    return settled() - before;
  }]])),
};

if (process.argv[2] === "--probe") {
  const [file, name] = process.argv.slice(3);
  const value = await probes[name][1](await import(pathToFileURL(file).href));
  process.stdout.write(`\n${JSON.stringify(value)}\n`);
} else {
  const args = process.argv.slice(2);
  const only = new RegExp(option(args, "--only", "."));
  const out = option(args, "--out", null);
  const refs = checkouts(args);
  const files = await Promise.all(refs.map(([name, from]) => (from.endsWith(".mjs") ? from : bundle(name, from))));
  const rows = Object.keys(probes).filter((name) => only.test(name)).map((name) => ({ name, unit: probes[name][0], of: refs.map(() => []) }));
  const ENGINE = ["--expose-gc", "--single-threaded", "--max-semi-space-size=64", "--min-semi-space-size=64", "--stack-size=4000"];
  const probe = (row, k) => async () => {
    const { stdout } = await run(process.execPath, [...ENGINE, import.meta.filename, "--probe", files[k], row.name]);
    row.of[k].push(JSON.parse(stdout.trim().split("\n").at(-1)));
  };
  await each(rows.filter(({ unit }) => unit !== "ms").flatMap((row) => files.map((_, k) => probe(row, k))));
  // A time wants the machine for itself, and more than one look.
  for (const row of rows.filter(({ unit }) => unit === "ms")) for (let round = 0; round < 5; round++) for (const k of files.keys()) await probe(row, k)();
  const middle = (values) => values.sort((a, b) => a - b)[values.length >> 1];
  const show = (value) => (Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1));
  console.log(`| probe | unit | ${refs.map(([name]) => name).join(" | ")} |\n| --- | --- | ${refs.map(() => "---:").join(" | ")} |`);
  for (const row of rows) {
    row.of = row.of.map(middle);
    console.log(`| ${row.name} | ${row.unit} | ${row.of.map(show).join(" | ")} |`);
  }
  if (out !== null) {
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeFileSync(out, JSON.stringify({ engine: process.version, flags: ENGINE, builds: refs.map(([name]) => name), rows }, null, 2) + "\n");
  }
}
