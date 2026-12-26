import { Bit, Flag, KEEP, TRIM } from "../../src/graph";
// Structural layer (test/README.md): work bounds that are not semantics.
// Each assertion pins an optimization (O1, O2) or an asymptotic property;
// removing the mechanism keeps every value correct and fails here.
import { beforeEach, describe, expect, it } from "vitest";
import { idle, createNode, read, stackHighWater, stackLength, stats, write } from "../../src/kernel";
import type { Node } from "../../src/graph";
import { check, checkGraph, edgeCount, resetStats } from "../support/graph";
import { queueLength, run } from "../../src/host";
import { batch as publicBatch, dispose as publicDispose, effect as publicEffect, compute as publicCompute, read as publicRead, set as publicSet, signal as publicSignal } from "../../src/index";
import { foundRepeat, prefixRepeat } from "../support/p5";

const signal = (v: unknown) => createNode(null, v, 0);
const computed = (fn: (prev: unknown) => unknown) => createNode(fn, undefined, Flag.Dirty);
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

function reader(ps: Node[], orders: number[][], tick: Node) {
  return computed(() => {
    const order = orders[(read(tick) as number) % orders.length]!;
    let s = 0;
    for (const i of order) s += read(ps[i]!) as number;
    return s;
  });
}

const swapOffset = 256;
const swapCount = 8;

function nestedSwapOrders(n: number): [number[], number[]] {
  const plain = range(n);
  const end = swapOffset + 2 * swapCount;
  const window = plain.slice(swapOffset, end);
  return [plain, [
    ...plain.slice(0, swapOffset),
    ...window.filter((i) => i % 2 === 1),
    ...window.filter((i) => i % 2 === 0),
    ...plain.slice(end),
  ]];
}

beforeEach(resetStats);

describe("structural bounds", () => {
  it("stable graph: no allocation and no lookup per read after warm-up", () => {
    const ps = range(64).map(signal);
    const c = computed(() => ps.reduce((s, p) => s + (read(p) as number), 0));
    read(c);
    resetStats();
    for (let i = 0; i < 100; i++) {
      write(ps[i % 64]!, -i - 1);
      read(c);
    }
    expect(stats.reads).toBe(6400);
    expect(stats.hits).toBe(6400);
    expect([stats.links, stats.lookups, stats.indexed, stats.unlinks]).toEqual([0, 0, 0, 0]);
  });

  it("O2: a direct write executes the computed without a validation walk", () => {
    const ps = range(256).map(signal);
    const c = computed(() => ps.reduce((s, p) => s + (read(p) as number), 0));
    read(c);
    resetStats();
    write(ps[200]!, -1);
    read(c);
    expect(stats.checks).toBe(0);
    expect(stats.runs).toBe(1);
  });

  it("WOKEN: a signal write runs its watcher without the universal validation", () => {
    const ps = range(512).map(signal);
    let runs = 0;
    const w = createNode(() => {
      runs++;
      for (const p of ps) read(p);
    }, undefined, Flag.Watch | Flag.Stale | Flag.Dirty);
    run(w);
    resetStats();
    write(ps[300]!, -1);
    run(w);
    expect(runs).toBe(2);
    expect(stats.checks).toBe(0);
  });

  it("O1: rotation and adjacent swaps are resolved without indexing", () => {
    const n = 256;
    const ps = range(n).map(signal);
    range(10).forEach(() => read(computed(() => ps.reduce((s, p) => s + (read(p) as number), 0)))); // wide fan-out
    const tick = signal(0);
    const rotate = reader(ps, range(n).map((r) => range(n).map((k) => (k + r) % n)), tick);
    const swapped = [...range(n)];
    [swapped[100], swapped[101]] = [swapped[101]!, swapped[100]!];
    const swap = reader(ps, [range(n), swapped], tick);
    read(rotate);
    read(swap);
    resetStats();
    for (let t = 1; t < 50; t++) {
      write(tick, t);
      read(rotate);
      read(swap);
    }
    expect(stats.indexes).toBe(0);
    expect(stats.links).toBe(0);
    expect(edgeCount([rotate, swap])).toBe(2 * (n + 1));
  });

  it.each([1024, 8192])("nested swaps reuse edges without a suffix walk at width %i", (n) => {
    const ps = range(n).map(signal);
    const tick = signal(0);
    const [plain, nested] = nestedSwapOrders(n);
    const c = reader(ps, [plain, nested], tick);
    const sum = n * (n - 1) / 2;
    expect(read(c)).toBe(sum);
    const edges = ps.map((s) => s.firstSub);

    resetStats();
    // The third pass begins with edges that share a place: an edge a read has
    // gone past is unread, whatever its place.
    for (const [phase, order] of [[1, nested], [2, plain], [3, nested]] as const) {
      write(tick, phase);
      expect(read(c)).toBe(sum);
      expect(c.firstDep!.from === tick).toBe(true);
      let edge = c.firstDep!.nextDep;
      for (const source of order) {
        check(edge !== null && edge === edges[source], `wrong dependency at source ${source}`);
        edge = edge!.nextDep;
      }
      expect(edge).toBeNull();
    }
    expect(stats.lookups).toBeGreaterThan(0);
    expect([stats.sweeps, stats.indexes, stats.indexed, stats.links, stats.unlinks]).toEqual([0, 0, 0, 0, 0]);
  });

  it("a SKIPPED edge survives a failed attempt and a repeat preserves P5", () => {
    const n = 1024;
    const ps = range(n).map(signal);
    const tick = signal(0);
    const [plain, nested] = nestedSwapOrders(n);
    const source = ps[swapOffset]!;
    const lastOdd = swapOffset + 2 * swapCount - 1;
    const change = 1000;
    let wrote = false;
    const c = computed(() => {
      const phase = read(tick);
      let sum = 0;
      for (const id of phase === 0 ? plain : nested) {
        sum += read(ps[id]!) as number;
        if (phase === 1 && id === lastOdd) throw new Error("retry after the skips");
        if (phase === 2 && id === swapOffset && !wrote) {
          wrote = true;
          write(source, swapOffset + change);
        }
      }
      // The source is past the prefix scan's budget at this point.
      if (phase === 2) expect(read(source)).toBe(swapOffset + change);
      return sum;
    });
    const sum = n * (n - 1) / 2;
    expect(read(c)).toBe(sum);
    const edge = source.firstSub!;

    write(tick, 1);
    expect(() => read(c)).toThrow("retry after the skips");
    expect(edge.pos & Bit.Skipped).toBe(Bit.Skipped);

    write(tick, 2);
    resetStats();
    expect(read(c)).toBe(sum);
    expect(source.firstSub === edge).toBe(true);
    // The write came after its first read: news for the next run.
    expect(edge.pos & Bit.All).toBe(Bit.Live);
    expect([stats.dups, stats.sweeps, stats.indexes]).toEqual([1, 0, 0]);
    expect(read(c)).toBe(sum + change);
    expect(edge.pos & Bit.All).toBe(0);
  });

  it("a write to an accepted source is news for the next run; to a skipped one, only until it is read (P5)", () => {
    const n = 1024;
    const ps = range(n).map(signal);
    const tick = signal(0);
    const [plain, nested] = nestedSwapOrders(n);
    const early = ps[0]!;
    const source = ps[swapOffset]!;
    const lastOdd = swapOffset + 2 * swapCount - 1;
    const change = 1000;
    let wrote = 0;
    const tags: number[] = [];
    const c = computed(() => {
      const phase = read(tick);
      let sum = 0;
      for (const id of phase === 0 ? plain : nested) {
        sum += read(ps[id]!) as number;
        if (phase !== 1) continue;
        if (id === 0 && wrote === 0) {
          wrote = 1;
          write(early, change);
          tags.push(early.firstSub!.pos & (Bit.Live | Bit.Skipped));
        }
        if (id === lastOdd && wrote === 1) {
          // Skipped, not yet read.
          wrote = 2;
          write(source, swapOffset + change);
          tags.push(source.firstSub!.pos & (Bit.Live | Bit.Skipped));
        }
      }
      return sum;
    });
    const sum = n * (n - 1) / 2;
    expect(read(c)).toBe(sum);
    const edge = source.firstSub!;

    write(tick, 1);
    resetStats();
    expect(read(c)).toBe(sum + change);
    expect(tags).toEqual([Bit.Live, Bit.Live | Bit.Skipped]);
    expect(source.firstSub === edge).toBe(true);
    expect(edge.pos & Bit.All).toBe(0);
    expect(early.firstSub!.pos & Bit.All).toBe(Bit.Live);
    expect([stats.sweeps, stats.indexes]).toEqual([0, 0]);
    // The observation of `early` is behind the write: P5 reruns.
    expect(read(c)).toBe(sum + 2 * change);
    expect(early.firstSub!.pos & Bit.All).toBe(0);
  });

  it("O1: new private sources are proven absent without indexing", () => {
    const cond = signal(true);
    const a = range(100).map(signal);
    const b = range(100).map(signal);
    const cs = range(100).map((k) => computed(() => (read(cond) ? read(a[k]!) : read(b[k]!))));
    cs.forEach(read);
    resetStats();
    for (let t = 0; t < 20; t++) {
      write(cond, t % 2 === 1);
      cs.forEach(read);
    }
    expect(stats.indexes).toBe(0);
    expect(stats.links).toBe(20 * 100);
    expect(stats.unlinks).toBe(20 * 100);
  });

  it("O1: sources with a few other subscribers are proven absent without indexing", () => {
    const cond = signal(true);
    const a = range(50).map(signal);
    const b = range(50).map(signal);
    // One other subscriber on each of a, two on each of b: the source's first
    // and last subscribers are all it has, so neither is the reader (LOG 49).
    a.forEach((p) => read(computed(() => read(p))));
    b.forEach((p) => range(2).forEach(() => read(computed(() => read(p)))));
    const tail = range(20).map(signal); // a long list, so neither scan is complete
    const cs = range(50).map((k) =>
      computed(() => {
        let s = (read(cond) ? read(a[k]!) : read(b[k]!)) as number;
        for (const t of tail) s += read(t) as number;
        return s;
      }),
    );
    cs.forEach(read);
    resetStats();
    for (let t = 0; t < 10; t++) {
      write(cond, t % 2 === 1);
      cs.forEach(read);
    }
    expect(stats.indexes).toBe(0);
    expect(stats.links).toBe(10 * 50);
    // Proven absent from the source's side: no subscriber lookup, no sweep.
    expect([stats.lookups, stats.sweeps]).toEqual([0, 0]);
  });

  it("O1: a few more subscribers are asked themselves, without indexing", () => {
    const cond = signal(true);
    const [a, b] = [signal(1), signal(2)];
    for (const p of [a, b]) range(5).forEach(() => read(computed(() => read(p))));
    const tail = range(20).map(signal); // a long list, so neither scan is complete
    const c = computed(() => {
      let s = (read(cond) ? read(a) : read(b)) as number;
      for (const t of tail) s += read(t) as number;
      return s;
    });
    read(c);
    resetStats();
    for (let t = 0; t < 10; t++) {
      write(cond, t % 2 === 1);
      read(c);
    }
    expect([stats.links, stats.lookups, stats.indexes]).toEqual([10, 10, 0]);
  });

  it("S3: a new source with many subscribers is not looked for among all of them", () => {
    const n = 24;
    const ps = range(n).map(signal);
    const wide = range(4).map((i) => signal(n + i));
    for (const p of wide) range(20).forEach(() => read(computed(() => read(p))));
    const tick = signal(0);
    const edited = [...range(n / 2), ...range(4).map((i) => n + i), ...range(n / 2).map((k) => k + n / 2)];
    const c = reader([...ps, ...wide], [range(n), edited], tick);
    read(c);
    resetStats();
    write(tick, 1);
    expect(read(c)).toBe((n + 3) * (n + 4) / 2);
    // The first of them indexes the run, and the slots answer for the others.
    expect([stats.links, stats.indexes, stats.sweeps]).toEqual([4, 1, 0]);
    checkGraph([c]);
  });

  it("LOG 22: a source nobody reads is linked without a scan's proof or a lookup", () => {
    // The reader's list is longer than the scan budget on both sides of the
    // fresh read, so only `subs === null` proves absence at once.
    const n = 24;
    const ps = range(n).map(signal);
    const fresh = signal(-1);
    const tick = signal(0);
    const plain = range(n);
    const edited = [...range(n / 2), n, ...range(n / 2).map((k) => k + n / 2)];
    const c = reader([...ps, fresh], [plain, edited], tick);
    read(c);
    resetStats();
    write(tick, 1);
    read(c);
    expect(stats.links).toBe(1);
    expect(stats.lookups).toBe(0);
  });

  it("LOG 28: a single reader's random reorder finds its edges at their sources, with no slot index", () => {
    const n = 128;
    const ps = range(n).map(signal);
    const orders = range(8).map((k) => {
      const o = range(n);
      let s = 7 + k;
      for (let i = n - 1; i > 0; i--) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const j = s % (i + 1);
        [o[i], o[j]] = [o[j]!, o[i]!];
      }
      return o;
    });
    const tick = signal(0);
    const c = reader(ps, orders, tick);
    read(c);
    resetStats();
    for (let t = 1; t <= 40; t++) {
      write(tick, t);
      read(c);
    }
    expect(stats.links).toBe(0);
    // New places for the unread edges, once a pass.
    expect(stats.sweeps).toBe(40);
    expect(stats.indexed).toBeLessThanOrEqual(40 * (n + 1));
    expect(stats.indexes).toBe(0);
  });

  it("a fresh source needs no lookup in a pass whose reads are out of order", () => {
    const width = 64;
    const ps = range(width).map(signal);
    const fresh = signal(1000);
    const tick = signal(0);
    // The middle source first: no bounded scan of the reader's list finds
    // it, so the pass asks the sources from then on; the first source last, so
    // no read before it meets the cursor.
    const half = width / 2;
    const scattered = [half, ...range(width - half - 1).map((i) => width - 1 - i), ...range(half).map((i) => half - 1 - i)];
    const c = computed(() => {
      const reorder = read(tick) !== 0;
      let sum = 0;
      for (let i = 0; i < width; i++) {
        sum += read(ps[reorder ? scattered[i]! : i]!) as number;
        if (reorder && i === half) sum += read(fresh) as number;
      }
      return sum;
    });
    read(c);
    write(tick, 1);
    resetStats();
    expect(read(c)).toBe(width * (width - 1) / 2 + 1000);
    // Only the reordered old relations need pair lookups. The fresh read is
    // proven absent from its already loaded subscriber head.
    expect(stats.lookups).toBe(width - 1);
    expect([stats.links, stats.sweeps, stats.indexes]).toEqual([1, 1, 0]);
    expect(edgeCount([c])).toBe(width + 2);
    checkGraph([c]);
    expect(idle()).toBe(true);
  });

  it("LOG 29: over shared sources, the first reader finds its edges at the source and deeper readers index", () => {
    const n = 64;
    const ps = range(n).map(signal);
    const orders = range(8).map((k) => {
      const o = range(n);
      let s = 31 + k;
      for (let i = n - 1; i > 0; i--) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const j = s % (i + 1);
        [o[i], o[j]] = [o[j]!, o[i]!];
      }
      return o;
    });
    const tick = signal(0);
    // Ten readers subscribed in order: the first is every source's first subscriber.
    const cs = range(10).map(() => reader(ps, orders, tick));
    cs.forEach(read);
    resetStats();
    for (let t = 1; t <= 20; t++) {
      write(tick, t);
      cs.forEach(read);
    }
    expect(stats.links).toBe(0);
    expect(stats.indexes).toBe(20 * 9);
    // One walk a pass, by either.
    expect(stats.sweeps).toBeLessThanOrEqual(20);
    expect(stats.indexed).toBeLessThanOrEqual(20 * 10 * (n + 1));
  });

  it("P5 witnesses reach the prefix-scan, subscriber and slot repeat paths", () => {
    // The semantic test (semantics.test.ts, P5) relies on these programs
    // exercising each path that recognises a repeated read.
    const c = prefixRepeat();
    resetStats();
    publicCompute(c);
    expect([stats.dups, stats.sweeps, stats.indexes]).toEqual([1, 0, 0]);
    for (const indexed of [false, true]) {
      const w = foundRepeat(indexed);
      publicCompute(w.c);
      publicSet(w.tick, 1);
      resetStats();
      publicCompute(w.c);
      expect([stats.dups, stats.sweeps, stats.indexes]).toEqual(indexed ? [1, 0, 1] : [1, 1, 0]);
    }
  });

  it.each([false, true])("reverse retries keep mixed committed and tentative relations linear (shared: %s)", (shared) => {
    for (const width of [64, 128, 256]) {
      const committed = range(width).map(signal);
      const tentative = range(width).map((i) => signal(width + i));
      if (shared) read(computed(() => [...committed, ...tentative].forEach(read)));
      const tick = signal(0);
      const c = computed(() => {
        const phase = read(tick);
        const sources = phase === 0 ? committed
          : phase === 1 ? tentative
          : phase === 2 ? [...committed, ...tentative].reverse()
          : [...committed].reverse();
        let sum = 0;
        for (const s of sources) sum += read(s) as number;
        if (phase === 1 || phase === 2) throw new Error("retry");
        return sum;
      });
      expect(read(c)).toBe(width * (width - 1) / 2);
      write(tick, 1);
      expect(() => read(c)).toThrow("retry");
      expect(edgeCount([c])).toBe(2 * width + 1);
      write(tick, 2);
      resetStats();
      expect(() => read(c)).toThrow("retry");
      expect(stats.links).toBe(0);
      // One walk for the slots or for new places, and one that puts the list in order when the run has failed.
      expect(stats.sweeps + stats.indexes).toBeLessThanOrEqual(2);
      expect(stats.indexed).toBeLessThanOrEqual(2 * (2 * width + 1));
      expect(stats.lookups).toBeLessThanOrEqual(2 * (2 * width + 1));
      checkGraph([c]);
      write(tick, 3);
      expect(read(c)).toBe(width * (width - 1) / 2);
      expect(edgeCount([c])).toBe(width + 1);
      expect(tentative.every((s) => {
        for (let e = s.firstSub; e !== null; e = e.nextSub) if (e.to === c) return false;
        return true;
      })).toBe(true);
      checkGraph([c]);
      expect(idle()).toBe(true);
    }
  });

  it.each([false, true])("a wide reader that fails early, again and again, does not walk through its sources every time (shared: %s)", (shared) => {
    const N = 1000;
    const ps = range(N).map(signal);
    // Another reader before this one: a run that has gone well would put its edges into the slots at once.
    if (shared) read(computed(() => ps.forEach(read)));
    const at = signal(0);
    const c = computed(() => {
      const k = read(at) as number;
      if (k === 0) return ps.reduce((s, p) => s + (read(p) as number), 0);
      // Two from the middle of the list, others every time.
      read(ps[(k * 37) % N]!);
      read(ps[(k * 91) % N]!);
      throw new Error("early");
    });
    read(c);
    resetStats();
    for (let k = 1; k < N; k++) {
      write(at, k);
      expect(() => read(c)).toThrow("early");
      expect(c.flags & Flag.Loose).toBe(0);
      if (k % 97 === 0) checkGraph([c]);
    }
    expect(stats.reads).toBeLessThan(3 * N);
    // The first failure gives them places with room before them, and when the
    // reads have used the room up there is a new one: two walks for N reads.
    expect(stats.indexes).toBe(shared ? 1 : 0);
    expect(stats.indexed).toBeLessThanOrEqual(2 * (N + 1) + 4 * stats.reads);
    write(at, 0);
    expect(read(c)).toBe(N * (N - 1) / 2);
    checkGraph([c]);
  });

  it("O1: a completely scanned reader list proves absence where the subscribers cannot", () => {
    // Each source has more subscribers than the scan budget, so only the new
    // reader's own short list proves that its first reads are new relations.
    const ps = range(4).map(signal);
    range(10).forEach(() => read(computed(() => ps.reduce((s, p) => s + (read(p) as number), 0))));
    resetStats();
    read(computed(() => ps.reduce((s, p) => s + (read(p) as number), 0)));
    expect(stats.links).toBe(4);
    expect(stats.indexes).toBe(0);
  });

  it("random reorder of wide sources: one linear index walk per pass, no allocation", () => {
    const n = 128;
    const ps = range(n).map(signal);
    range(10).forEach(() => read(computed(() => ps.reduce((s, p) => s + (read(p) as number), 0))));
    const orders = range(8).map((k) => {
      const o = range(n);
      let s = 99 + k;
      for (let i = n - 1; i > 0; i--) {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        const j = s % (i + 1);
        [o[i], o[j]] = [o[j]!, o[i]!];
      }
      return o;
    });
    const tick = signal(0);
    const c = reader(ps, orders, tick);
    read(c);
    resetStats();
    for (let t = 1; t <= 40; t++) {
      write(tick, t);
      read(c);
    }
    expect(stats.links).toBe(0);
    expect(stats.indexes).toBe(40);
    // One walk for the slots and the places.
    expect(stats.sweeps).toBe(0);
    expect(stats.indexed).toBe(40 * (n + 1));
  });
});

describe("work of the push and of a validation", () => {
  beforeEach(resetStats);

  it.each([false, true])("readers that have heard are passed by once, not by every later write (of a computed: %s)", (through) => {
    const s = signal(0);
    const source = through ? computed(() => read(s)) : s;
    // A computed on the way is told by every write too.
    const hops = through ? 2 : 1;
    const N = 1000;
    const readers = range(N).map(() => computed(() => read(source)));
    for (const c of readers) read(c);
    write(s, 1);
    expect(stats.marks).toBe(N + hops - 1);
    // One of them reads again: only its edge is open now.
    for (let i = 2; i < 100; i++) {
      read(readers[i]!);
      write(s, i);
    }
    expect(stats.marks).toBe(N + hops - 1 + 98 * hops);
    // Two walks through all of them would be 2000.
    expect(stats.passed).toBeLessThan(1500);
    for (const c of readers) expect(read(c)).toBe(99);
    checkGraph(readers);
  });

  it("one cause is not written on its edge: the node knows it", () => {
    const [x, y] = [signal(1), signal(2)];
    const sum = computed(() => (read(x) as number) + (read(y) as number));
    const over = computed(() => read(sum));
    const bits = () => [x, y, sum].map((s) => s.firstSub!.pos & Bit.Live);
    expect(read(over)).toBe(3);

    write(x, 2);
    expect(bits()).toEqual([0, 0, 0]);
    check(sum.cause === x.firstSub && over.cause === sum.firstSub, "the causes are not at hand");

    // The same cause once more is nothing new to anybody.
    resetStats();
    write(x, 3);
    expect([stats.marks, stats.passed]).toEqual([0, 1]);
    expect(bits()).toEqual([0, 0, 0]);

    // A second one: from here on the edges say it, and the reader above has heard.
    write(y, 3);
    expect(bits()).toEqual([Bit.Live, Bit.Live, 0]);
    checkGraph([over]);
    expect(read(over)).toBe(6);
    expect(bits()).toEqual([0, 0, 0]);
    checkGraph([over]);
  });

  it("a validation goes to its causes, not through all sources", () => {
    const N = 1000;
    const heads = range(N).map((i) => signal(i));
    // Each cuts its source off.
    const middle = heads.map((s) => computed(() => (read(s) as number) >= 0));
    let runs = 0;
    const top = computed(() => {
      runs++;
      return middle.filter((c) => read(c)).length;
    });
    expect(read(top)).toBe(N);
    resetStats();
    for (let i = 1; i <= 100; i++) {
      write(heads[i]!, i + 1);
      write(heads[N - i]!, i + 1);
      expect(read(top)).toBe(N);
    }
    expect(runs).toBe(1);
    // Two causes and their own signals a round; looking for them takes N a round.
    expect(stats.checks).toBeLessThan(10 * 100);
  });

  it("also after a run that has read the sources in another order: it puts them in order once", () => {
    const N = 1000;
    const heads = range(N).map((i) => signal(i));
    const middle = heads.map((s) => computed(() => (read(s) as number) >= 0));
    const flip = signal(0);
    let runs = 0;
    const top = computed(() => {
      runs++;
      return ((read(flip) as number) === 0 ? middle : [...middle].reverse()).filter((c) => read(c)).length;
    });
    expect(read(top)).toBe(N);
    write(flip, 1);
    expect(read(top)).toBe(N);
    resetStats();
    for (let i = 1; i <= 100; i++) {
      write(heads[i]!, i + 1);
      write(heads[N - i]!, i + 1);
      expect(read(top)).toBe(N);
    }
    expect(runs).toBe(2);
    expect(stats.sweeps).toBe(1);
    expect(stats.checks).toBeLessThan(10 * 100);
  });

  it("the causes of a wide reader are asked in read order, whatever the order of the writes (D1)", () => {
    const N = 400;
    const asked: number[] = [];
    const heads = range(N).map((i) => signal(i));
    // Each cuts its source off.
    const middle = heads.map((s, i) => computed(() => (asked.push(i), (read(s) as number) >= 0)));
    const top = computed(() => middle.filter((c) => read(c)).length);
    read(top);
    // Two, a few, as many as are put in order one by one, one more, and so many that they lose their names.
    const causes = [[300, 2], [9, 380, 41], range(8).map((i) => 7 - i), [50, 10, 399, 20, 40, 30, 0, 60, 5], range(60).map((i) => (i * 149) % N)];
    let value = N;
    for (const written of causes) {
      asked.length = 0;
      for (const i of written) write(heads[i]!, ++value);
      expect(read(top)).toBe(N);
      expect(asked).toEqual([...written].sort((a, b) => a - b));
    }
    checkGraph([top, ...middle]);
  });
});

describe("work stack at rest", () => {
  /** s -> c0 -> c1 -> ... -> cN, each read as it is built (no recursion); with leaves, ci also feeds a computed born after c(i+1). */
  function chain(n: number, leaves: boolean) {
    const s = signal(0);
    const nodes = [computed(() => read(s))];
    read(nodes[0]!);
    for (let i = 0; i < n; i++) {
      const p = nodes[i]!;
      const c = computed(() => (read(p) as number) + 1);
      read(c);
      nodes.push(c);
      if (leaves) read(computed(() => read(p)));
    }
    return { s, end: nodes[n]! };
  }

  it("a deep validation leaves the stack alone: its way back up is in the nodes", () => {
    const { s, end } = chain(2000, false);
    const [length, high] = [stackLength(), stackHighWater()];
    write(s, 1);
    expect(read(end)).toBe(2001);
    expect(stackLength()).toBe(length);
    expect(stackHighWater()).toBe(high);
    expect(idle()).toBe(true);
  });

  it("a stack a deep mark grew is cut before the write returns", () => {
    // Every ci has a pending sibling (its leaf) while mark descends to c(i+1).
    const { s, end } = chain(2000, true);
    write(s, 1);
    expect(stackLength()).toBe(KEEP);
    expect(stackHighWater()).toBeGreaterThan(TRIM);
    expect(read(end)).toBe(2001);
    expect(stackLength()).toBe(KEEP);
  });

  it("a mark no deeper than TRIM leaves the stack as it is", () => {
    const { s, end } = chain(400, true);
    write(s, 1);
    expect(read(end)).toBe(401);
    const length = stackLength();
    expect(length).toBeGreaterThan(KEEP);
    expect(length).toBeLessThanOrEqual(TRIM);
    write(s, 2);
    read(end);
    expect(stackLength()).toBe(length);
  });
});

describe("S8 host queue capacity", () => {
  // The ring doubles only when full, so it holds max(KEEP, 2W) slots at most
  // with W the watchers queued at once; a delivery takes no slot of its own
  // (LOG 45, LOG 48).
  const bound = (w: number) => Math.max(KEEP, 2 * w);

  it("a long drain holds O(queued watchers) slots, not O(deliveries)", () => {
    // One watcher invalidates itself N times in one drain (W2): one watcher
    // is queued at any time, but every delivery used to take a fresh slot.
    const N = 100_000;
    const s = publicSignal(0);
    let peakLength = 0;
    publicEffect(() => {
      const v = publicRead(s);
      const length = queueLength();
      if (length > peakLength) peakLength = length;
      if (v < N) publicSet(s, v + 1);
    });
    expect(publicRead(s)).toBe(N);
    expect(peakLength).toBeLessThanOrEqual(bound(1));
    expect(queueLength()).toBeLessThanOrEqual(KEEP);
  });

  it("many watchers invalidating themselves stay within max(KEEP, 2W)", () => {
    const W = 4 * TRIM;
    const rounds = 40;
    const sources = range(W).map(() => publicSignal(0));
    let peakLength = 0;
    const effects = publicBatch(() =>
      sources.map((s) =>
        publicEffect(() => {
          const v = publicRead(s);
          const length = queueLength();
          if (length > peakLength) peakLength = length;
          if (v < rounds) publicSet(s, v + 1);
        }),
      ),
    );
    for (const s of sources) expect(publicRead(s)).toBe(rounds);
    expect(peakLength).toBeGreaterThanOrEqual(W);
    expect(peakLength).toBeLessThanOrEqual(bound(W));
    expect(queueLength()).toBeLessThanOrEqual(bound(W));
    for (const e of effects) publicDispose(e);
  });

  it("bursts between small drains keep the ring; small drains give it back after a ring's worth", () => {
    const s = publicSignal(0);
    const small = publicSignal(0);
    publicEffect(() => void publicRead(small));
    const effects = publicBatch(() => range(4 * TRIM).map(() => publicEffect(() => void publicRead(s))));
    const ring = queueLength();
    expect(ring).toBeGreaterThanOrEqual(4 * TRIM);
    expect(ring).toBeLessThanOrEqual(bound(4 * TRIM));
    // A burst after every few small drains: no give-back, so no regrowth.
    for (let i = 1; i <= 20; i++) {
      publicSet(s, i);
      expect(queueLength()).toBe(ring);
      for (let k = 0; k < 4; k++) publicSet(small, i * 4 + k);
      expect(queueLength()).toBe(ring);
    }
    // Then only small drains: the ring stays until they have delivered as
    // many watchers as it holds, then it is cut back (LOG 50).
    let drains = 0;
    while (queueLength() === ring) {
      publicSet(small, -++drains);
      expect(drains).toBeLessThanOrEqual(ring);
    }
    expect(drains).toBeGreaterThanOrEqual(ring - 4 * 20);
    expect(queueLength()).toBeLessThanOrEqual(KEEP);
    for (const e of effects) publicDispose(e);
  });

});
