// X-ray recorder: runs a small program on real reflex-quant and samples the graph's own fields
// (flags, ver, witness, the edges' observed versions) at the points user code can see: after the
// write inside batch(), and at the start and the end of every callback.
// Checked by site/scripts/validate-anatomy.mjs.
import { observed, version } from "./kernel-view.ts";
export interface Api {
  signal<T>(v: T): any; computed<T>(fn: () => T): any; effect(fn: () => void): any;
  read(x: any): any; set(x: any, v: any): void; batch(fn: () => void): void;
}
interface QEdge { from: QNode; to: QNode; ver: number; nextDep: QEdge | null }
interface QNode { flags: number; value: unknown; ver: number; firstDep: QEdge | null; witness: QEdge | null }

export const BITS = { stale: 1, dirty: 2, busy: 4, unverified: 8, watch: 16, checking: 32, uncertified: 64, queued: 128, fell: 256, bare: 512, gone: 1024, indexed: 2048 };
export interface NodeView { flags: number; value: string; ver: number; cause: string | null }
export interface XFrame {
  act: number; line: string;
  /** For the engine view, and for everyone. */
  note: string; plain: string;
  nodes: Record<string, NodeView>;
  edges: { from: string; to: string; saw: number; now: number }[];
  running: string[]; log: string[];
}

export const CODE: [string, string][] = [
  ["count", "const count = signal(3);"],
  ["price", "const price = computed(() => read(count) >= 4 ? 45 : 60);"],
  ["label", 'const label = computed(() => read(count) ? "Pay" : "Pick a seat");'],
  ["total", "const total = computed(() => read(count) * read(price));"],
  ["pay", "const pay   = computed(() => `${read(label)} €${read(total)}`);"],
  ["page", "effect(() => console.log(read(pay)));"],
  ["", ""],
  ["a0", "set(count, 4);   // the group price: 4 × 45 = 3 × 60"],
  ["a1", "set(count, 5);"],
];
export const ORDER = ["count", "price", "label", "total", "pay", "page"];

export function trace(q: Api): XFrame[] {
  const nodes = new Map<string, QNode>(), names = new Map<QNode, string>();
  const frames: XFrame[] = [], running: string[] = [], log: string[] = [];
  let act = -1, on = false;
  const add = (id: string, n: any) => { nodes.set(id, n); names.set(n, id); return n; };
  const snap = (line: string, note: string, plain: string) => {
    if (!on) return;
    const view: Record<string, NodeView> = {}, edges: XFrame["edges"] = [];
    for (const [id, n] of nodes) {
      const w = n.witness;
      view[id] = { flags: n.flags, value: id === "page" ? "" : String(n.value), ver: version(n), cause: w !== null && w.to === n ? names.get(w.from)! : null };
      for (let e = n.firstDep; e !== null; e = e.nextDep) edges.push({ from: names.get(e.from)!, to: id, saw: observed(e), now: version(e.from) });
    }
    frames.push({ act, line, note, plain, nodes: view, edges, running: [...running], log: [...log] });
  };
  const body = <T>(id: string, fn: () => T) => () => {
    running.push(id);
    const outer = running.at(-2), due = ((frames.at(-1)?.nodes[id].flags ?? 0) & BITS.dirty) !== 0;
    snap(id, id === "page" ? "Every source was checked first; pay did change, so the effect runs, once."
      : outer ? `${outer} reads ${id}, which is DIRTY: ${id} runs inside that read. BUSY is set, DIRTY is consumed.`
      : due ? `${id} is DIRTY, so it runs without a check. BUSY is set, DIRTY is consumed.`
      : `${id} was STALE. The check went through its sources in read order and found one that has changed, so it runs: BUSY is set.`,
      id === "page" ? "The text on the button did change, so the page is updated. Once."
      : outer ? `${outer} needs ${id}, so ${id} is worked out first.` : `${id} is worked out again.`);
    const before = nodes.get(id)?.value, v = fn();
    if (id !== "page") snap(id, Object.is(before, v)
      ? `${id} returns ${fmt(v)} again. Its version will not move, and that is the whole cutoff.`
      : `${id} returns ${fmt(v)}, it held ${fmt(before)}. On return the value and its version are committed.`,
      Object.is(before, v) ? `${id} is ${fmt(v)}, the same as before. It has nothing new to tell.` : `${id} is now ${fmt(v)}. It was ${fmt(before)}.`);
    running.pop();
    return v;
  };
  const fmt = (v: unknown) => typeof v === "string" ? `"${v}"` : String(v);

  const count = add("count", q.signal(3));
  const price = add("price", q.computed(body("price", () => (q.read(count) >= 4 ? 45 : 60))));
  const label = add("label", q.computed(body("label", () => (q.read(count) ? "Pay" : "Pick a seat"))));
  const total = add("total", q.computed(body("total", () => q.read(count) * q.read(price))));
  const pay = add("pay", q.computed(body("pay", () => `${q.read(label)} €${q.read(total)}`)));
  add("page", q.effect(body("page", () => { const v = q.read(pay); if (on) log.push(v); })));
  on = true;
  snap("", "At rest. Every edge holds the version its reader saw, and every version matches.",
    "Three seats, €60 each. The button says Pay €180.");
  for (const [k, v] of [4, 5].entries()) {
    act = k;
    const ran = frames.length;
    q.batch(() => {
      q.set(count, v);
      snap(`a${k}`, `The write stored ${v}, moved count to v${version(nodes.get("count")!)} and only marked. price and label have no other cause, so they are DIRTY: they must run. total reads price as well, which may change too, so it is STALE like everything below it: its sources will be checked in read order. The effect is QUEUED. No callback has run.`,
        `There are ${v} seats now. Quant marked everything that might be affected. Nothing has run yet.`);
    });
    const did = [...new Set(frames.slice(ran).flatMap((f) => f.running))];
    const not = ["price", "label", "total", "pay", "page"].filter((id) => !did.includes(id));
    snap(`a${k}`, `Settled. Ran: ${did.join(", ")}.${not.length ? ` Did not run: ${not.join(" and ")}. ${k === 0 ? "The total is still 180, so there was nothing to tell them." : ""}` : ""}`,
      not.length ? `Done. The total is still €180, so ${not.join(" and ")} did not run.` : "Done. Everything that changed ran exactly once.");
  }
  return frames;
}
