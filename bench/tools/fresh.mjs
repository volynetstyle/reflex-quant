// In how many fresh processes does an application call `read` or `set` slowly for
// good? V8 inlines a function only if there is room for its bytecode and for all
// that its own optimized code has inlined already, so the way an application has
// used the kernel before decides what a loop pays from then on. A median of a few
// processes hides that: one process keeps what it got.
//
//   node bench/tools/fresh.mjs [--processes 100] [--seed <n>] [--flags "<engine flags>"]
//     [--out <file.json>] <name>=<checkout> [...]
//   node bench/tools/fresh.mjs --sizes [--processes 20] <name>=<checkout> [...]
//
// Every process is a small application: panels that come and go, lists that change
// their order, computeds, effects and writes, in an order and for a time drawn
// from the seed. Then it times loops that nothing has called before. The builds
// take turns. A process is slow in a case if the median of its rounds is above
// 1.35 times the fast ones, the first tenth over all builds of this runner.
//
// --sizes asks the engine instead (--trace-turbo-inlining): the most that `read`,
// `track`, `write` and `set` weigh as candidates, own bytecode and inlined, and in
// how many processes that is more than fits into an empty caller.
import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { availableParallelism, cpus } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { integer, median, option, pool, randomOf, shuffle } from "../protocol.mjs";
import { bundle, checkouts } from "./counted.mjs";

/** --max-inlined-bytecode-size-cumulative over --reserve-inline-budget-scale-factor. */
export const ROOM = Math.floor(920 / 1.2);
const SLOW = 1.35;
const CASES = ["read", "four reads", "readSignal", "set without readers", "read and set", "read that runs a computed", "read in another order", "set that runs an effect", "computed made and read", "effect made and disposed"];

async function application(file, seed) {
  const { signal, computed, effect, compute: read, readSignal, set, batch, dispose } = await import(pathToFileURL(file).href);
  const random = randomOf(seed);
  const below = (n) => Math.floor(random() * n);
  let seen = 0;
  let turn = 0;

  const clock = signal(0);
  const open = signal(false);
  const theme = signal(0);
  const order = signal(Array.from({ length: 24 }, (_, i) => i));
  const fields = Array.from({ length: 24 }, (_, i) => signal(i));
  const panel = () => {
    const own = [];
    const label = computed(() => `${read(clock) % 60}:${read(theme)}`);
    own.push(label);
    for (const field of fields) {
      const shown = computed(() => read(field) + (read(theme) & 1));
      own.push(shown, effect(() => { seen += read(shown); }));
    }
    own.push(effect(() => {
      if (read(open)) for (let i = 0; i < fields.length; i++) seen += read(fields[(i * 5 + read(clock)) % fields.length]);
      else seen += read(label).length;
    }));
    own.push(effect(() => { for (const i of read(order)) seen += read(fields[i]); }));
    own.push(effect(() => {
      seen += read(clock) & 1;
      return () => { seen++; };
    }));
    return () => { for (const node of own.reverse()) dispose(node); };
  };
  const many = Array.from({ length: 64 }, (_, i) => signal(i));
  const total = computed(() => { let sum = 0; for (const one of many) sum += read(one); return sum; });
  effect(() => { seen += read(total) & 1; });
  const woken = signal(0);
  for (let i = 0; i < 20; i++) effect(() => { seen += read(woken) & 1; });
  // Nobody watches these: the read that asks for one brings it up to date.
  const source = signal(0);
  const asked = Array.from({ length: 4 }, () => {
    let last = computed(() => read(source) + 1);
    for (let i = 0; i < 6; i++) {
      const before = last;
      last = computed(() => read(before) + (read(source) & 1));
    }
    return last;
  });
  let close = panel();
  const steps = [
    () => set(clock, ++turn),
    () => set(open, (++turn & 1) === 0),
    () => set(theme, ++turn),
    () => set(order, shuffle(fields.map((_, i) => i), random)),
    () => batch(() => { for (const field of fields) set(field, ++turn); }),
    () => { close(); close = panel(); },
    () => set(many[++turn & 63], turn),
    () => set(woken, ++turn),
    () => { set(source, ++turn); for (const last of asked) seen += read(last); },
  ];
  // Every step for a while, and some of them again: the feedback of the kernel and
  // the moment its functions are optimized differ from process to process.
  for (const step of [...shuffle(steps, random), ...shuffle(steps, random).slice(below(steps.length))]) {
    const until = performance.now() + 1 + below(16);
    while (performance.now() < until) for (let i = 0; i < 8; i++) step();
  }

  const one = signal(1);
  const [first, second, third, fourth] = Array.from({ length: 4 }, (_, i) => signal(i));
  const alone = signal(0);
  const due = signal(0);
  const each = Array.from({ length: 1000 }, (_, i) => computed(() => read(due) + i));
  const watched = signal(0);
  effect(() => { seen += read(watched) & 1; });
  // Neighbours that change places, a rotation, any order, and back.
  const row = Array.from({ length: 40 }, (_, i) => i);
  const orders = [row, row.map((i) => i ^ 1), row.map((i) => (i + 5) % 40), shuffle(row, randomOf(7))];
  const cells = row.map((i) => signal(i));
  const pass = signal(0);
  const mixed = computed(() => { let sum = 0; for (const i of orders[read(pass) & 3]) sum += read(cells[i]); return sum; });
  const loops = [
    () => { let sum = 0; for (let i = 0; i < 1000; i++) sum += read(one); seen += sum; },
    () => { let sum = 0; for (let i = 0; i < 250; i++) sum += read(first) + read(second) + read(third) + read(fourth); seen += sum; },
    () => { let sum = 0; for (let i = 0; i < 1000; i++) sum += readSignal(one); seen += sum; },
    () => { for (let i = 0; i < 1000; i++) set(alone, ++turn); },
    () => { for (let i = 0; i < 1000; i++) set(alone, read(alone) + 1); },
    () => { let sum = 0; set(due, ++turn); for (let i = 0; i < 1000; i++) sum += read(each[i]); seen += sum; },
    () => { for (let i = 0; i < 25; i++) { set(pass, ++turn); seen += read(mixed); } },
    () => { for (let i = 0; i < 1000; i++) set(watched, ++turn); },
    () => { const from = signal(1); let sum = 0; for (let i = 0; i < 1000; i++) sum += read(computed(() => read(from) + i)); seen += sum; },
    () => { for (let i = 0; i < 1000; i++) dispose(effect(() => { seen += read(one); })); },
  ];
  /** Nanoseconds of one operation, over about `ms`. */
  function time(loop, ms) {
    let n = 0;
    let now = 0;
    const from = performance.now();
    do {
      for (let i = 0; i < 8; i++) loop();
      n += 8;
      now = performance.now() - from;
    } while (now < ms);
    return (now * 1e6) / (n * 1000);
  }
  const at = shuffle(loops.map((_, i) => i), random);
  for (const i of at) time(loops[i], 25);
  const times = loops.map(() => []);
  for (let round = 0; round < 7; round++) for (const i of at) times[i].push(time(loops[i], 3));
  // On a line of its own, after whatever the engine has printed.
  process.stdout.write(`\n${JSON.stringify({ seen: Number.isFinite(seen), times: times.map(median) })}\n`);
}

const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (head, body) => [row(head), row(head.map((_, i) => (i === 0 ? "---" : "---:"))), ...body.map(row)].join("\n");

/** The greatest candidate of every name in what V8 says of its inlining. */
export function candidates(trace, names) {
  const most = new Map();
  for (const [, name, own, inlined = "0"] of trace.matchAll(/target: .*?<(?:SharedFunctionInfo|JSFunction) ?([\w$]+).*?bytecode size: (\d+)(?:, existing opt code's inlined bytecode size: (\d+))?/g)) {
    if (!names.includes(name)) continue;
    const size = { own: Number(own), inlined: Number(inlined) };
    const before = most.get(name);
    if (before === undefined || size.own + size.inlined > before.own + before.inlined) most.set(name, size);
  }
  return most;
}

async function main(args) {
  const sizes = args.includes("--sizes");
  const processes = integer(option(args, "--processes", sizes ? 20 : 100), "--processes");
  const seed = integer(option(args, "--seed", 0x1ce4e5b9), "--seed", 0, 0xffffffff);
  const flags = args.includes("--flags") ? args[args.indexOf("--flags") + 1].split(" ") : [];
  const out = option(args, "--out", null);
  const refs = checkouts(args);
  const files = [];
  // The names stay, so that the engine can be asked about them; the code is the same.
  for (const [name, checkout] of refs) files.push(await bundle(name, checkout, true));
  const start = async (k, n, extra = []) =>
    (await promisify(execFile)(process.execPath, [...flags, ...extra, import.meta.filename, "--application", files[k], String((seed + n) >>> 0)], { encoding: "utf8", maxBuffer: 1 << 29 })).stdout;
  const machine = `Node ${process.version}, V8 ${process.versions.v8}, ${cpus()[0].model}`;
  const jobs = refs.flatMap((_, k) => Array.from({ length: processes }, (_, n) => [k, n]));

  if (sizes) {
    const NAMES = ["read", "track", "set", "write", "pull"];
    const found = await pool(jobs, availableParallelism(), async ([k, n]) => candidates(await start(k, n, ["--trace-turbo-inlining"]), NAMES));
    console.log(`### Bytecode of a candidate and what its optimized code has inlined\n\n${machine}; the most of ${processes} processes, and how many are over ${ROOM}\n`);
    const cell = (k, name) => {
      const of = found.filter((_, at) => jobs[at][0] === k).map((most) => most.get(name)).filter(Boolean);
      if (of.length === 0) return "";
      const sum = ({ own, inlined }) => own + inlined;
      const most = of.reduce((a, b) => (sum(a) >= sum(b) ? a : b));
      return `${most.own} + ${most.inlined}, over: ${of.filter((size) => sum(size) > ROOM).length}`;
    };
    console.log(table(["function", ...refs.map(([name]) => name)], NAMES.map((name) => [name, ...refs.map((_, k) => cell(k, name))])));
    return;
  }

  const results = refs.map(() => []);
  const random = randomOf(seed);
  for (let n = 0; n < processes; n++) {
    for (const k of shuffle(refs.map((_, i) => i), random)) {
      const { seen, times } = JSON.parse((await start(k, n)).trim().split("\n").pop());
      if (!seen) throw new Error(`${refs[k][0]}: a sum is not a number`);
      results[k].push(times);
    }
  }
  console.log(`### Processes in which a call stays slow\n\n${machine}; ${processes} processes a build${flags.length === 0 ? "" : `, ${flags.join(" ")}`}\n`);
  const body = CASES.map((name, i) => {
    const sorted = results.flat().map((times) => times[i]).sort((a, b) => a - b);
    const fast = median(sorted.slice(0, Math.ceil(sorted.length / 10)));
    return [`${name} (${fast.toFixed(2)} ns)`, ...results.map((of) => {
      const slow = of.map((times) => times[i]).filter((t) => t > SLOW * fast);
      const middle = median(of.map((times) => times[i]));
      return `${slow.length} of ${of.length}${slow.length === 0 ? "" : ` at ${median(slow).toFixed(2)}`}; median ${middle.toFixed(2)}`;
    })];
  });
  console.log(table(["case", ...refs.map(([name]) => name)], body));
  if (out !== null) {
    mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    writeFileSync(out, JSON.stringify({ machine, processes, seed, flags, cases: CASES, builds: Object.fromEntries(refs.map(([name], k) => [name, results[k]])) }) + "\n");
  }
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  if (args[0] === "--application") await application(args[1], Number(args[2]));
  else await main(args);
}
