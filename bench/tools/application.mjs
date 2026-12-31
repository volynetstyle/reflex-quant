// The small application of bench/tools/fresh.mjs. Nothing here is Node's, so an
// engine's shell runs the same program.
//
// Every process is one: panels that come and go, lists that change their order,
// computeds, effects and writes, in an order and for a time drawn from the seed.
// Then it times loops that nothing has called before. With `wide` its past also
// has runs that throw, a chain deeper than any panel, and graphs that outlive
// some collections before they go.
import { clock as clockOf, median, randomOf, say, shuffle } from "../sample.mjs";

export const CASES = ["read", "four reads", "readSignal", "set without readers", "read and set", "read that runs a computed", "read in another order", "set that runs an effect", "computed made and read", "effect made and disposed"];

/**
 * Prints one line of JSON: the median nanoseconds of every case, and how often it
 * has gone round each of its loops. It goes round for a time, so a faster build gets
 * further; with `given`, the counts of another run of this seed, it does the same.
 */
export function application(api, seed, wide = false, given = null) {
  const { signal, computed, effect, compute: read, readSignal, set, batch, dispose } = api;
  const [, now] = clockOf();
  const random = randomOf(seed);
  const below = (n) => Math.floor(random() * n);
  let seen = 0;
  const did = [];
  /** Eight times `loop`, again and again, for `ms` or as often as it is given. */
  const around = (loop, ms) => {
    const limit = given === null ? Infinity : given[did.length];
    const from = now();
    let n = 0;
    do {
      for (let i = 0; i < 8; i++) loop();
      n++;
    } while (given === null ? now() - from < ms : n < limit);
    did.push(n);
    return [n * 8, now() - from];
  };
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
  const harder = () => {
    const FAILED = new Error("on purpose");
    const fault = signal(0);
    const faulty = Array.from({ length: 8 }, (_, i) => computed(() => {
      if (read(fault) & 1) throw FAILED;
      return read(fault) + i;
    }));
    const bottom = signal(0);
    let top = computed(() => read(bottom) + 1);
    for (let i = 0; i < 200; i++) {
      const below = top;
      top = computed(() => read(below) + 1);
    }
    const kept = Array.from({ length: 64 }, () => []);
    return [
      () => {
        set(fault, ++turn);
        for (const node of faulty) {
          try { seen += read(node); } catch { seen++; }
        }
      },
      () => { set(bottom, ++turn); seen += read(top); },
      () => {
        const at = ++turn & 63;
        for (const node of kept[at]) dispose(node);
        kept[at] = Array.from({ length: 128 }, (_, i) => {
          const from = signal(i);
          const node = computed(() => read(from) + read(theme));
          seen += read(node);
          return node;
        });
      },
    ];
  };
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
  if (wide) steps.push(...harder());
  // Every step for a while, and some of them again: the feedback of the kernel and
  // the moment its functions are optimized differ from process to process.
  for (const step of [...shuffle(steps, random), ...shuffle(steps, random).slice(below(steps.length))]) {
    around(step, 1 + below(16));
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
    const [n, spent] = around(loop, ms);
    return (spent * 1e6) / (n * 1000);
  }
  const at = shuffle(loops.map((_, i) => i), random);
  for (const i of at) time(loops[i], 25);
  const times = loops.map(() => []);
  for (let round = 0; round < 7; round++) for (const i of at) times[i].push(time(loops[i], 3));
  // On a line of its own, after whatever the engine has printed.
  say(`\n${JSON.stringify({ seen: Number.isFinite(seen), times: times.map(median), did })}`);
}

