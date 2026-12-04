// Ticket booth (homepage). A small real interface whose every value is a signal, a computed or an
// effect of reflex-quant, beside the graph the runtime holds for it. Edges are read from the
// runtime's own dependency lists after each action; the trace is what actually ran.
import { batch, computed, effect, peek, read, set, signal, update } from "reflex-quant/inspect";
import { GraphView, type GNode } from "./graphview";
import { onScreen, within } from "./util";

const SEATS = 32;
interface QNode { ver: number; firstDep: { from: QNode; nextDep: any } | null }
interface Run { id: string; kept: boolean }

const NODES: GNode[] = [
  { id: "seats", x: 52, y: 130, kind: "signal" },
  { id: "percent", x: 180, y: 34, kind: "signal" },
  { id: "promo", x: 330, y: 34, kind: "signal" },
  { id: "count", x: 180, y: 130, kind: "computed" },
  { id: "price", x: 330, y: 192, kind: "computed" },
  { id: "total", x: 470, y: 130, kind: "computed" },
  { id: "label", x: 330, y: 262, kind: "computed" },
  { id: "sum", x: 598, y: 130, kind: "effect" },
  { id: "line", x: 598, y: 192, kind: "effect" },
  { id: "button", x: 598, y: 262, kind: "effect" },
];

function start(root: HTMLElement) {
  const $ = within(root);
  const names = new Map<unknown, string>();
  const nodes = new Map<string, QNode>();
  const name = <T>(id: string, n: T) => { names.set(n, id); if (!nodes.has(id)) nodes.set(id, n as unknown as QNode); return n; };
  let runs: Run[] = [];
  const comp = <T>(id: string, fn: () => T) => name(id, computed<T>((prev) => {
    const v = fn();
    runs.push({ id, kept: Object.is(v, prev) });
    return v;
  }));
  const eff = (id: string, fn: () => void) => name(id, effect(() => { fn(); runs.push({ id, kept: false }); }));

  // ---- the program
  const seats = Array.from({ length: SEATS }, () => name("seats", signal(false)));
  const promo = name("promo", signal(false)), percent = name("percent", signal(20));
  const count = comp("count", () => { let n = 0; for (const s of seats) if (read(s)) n++; return n; });
  const price = comp("price", () => (read(count) >= 4 ? 45 : 60));
  const total = comp("total", () => {
    const sum = read(count) * read(price);
    return read(promo) ? Math.round(sum * (1 - read(percent) / 100)) : sum;
  });
  const label = comp("label", () => (read(count) ? "Pay" : "Pick a seat"));
  const buttons = seats.map((s, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.setAttribute("aria-label", `Row ${"ABCD"[i >> 3]}, seat ${(i & 7) + 1}`);
    effect(() => b.setAttribute("aria-pressed", String(read(s))));      // repaints this seat only
    return b;
  });
  $("[data-seats]").replaceChildren(...buttons);
  eff("sum", () => { $("[data-sum]").textContent = `€${read(total)}`; });
  eff("line", () => { const n = read(count); $("[data-line]").textContent = n ? `${n} × €${read(price)}` : "no seats yet"; });
  eff("button", () => { $("[data-pay]").textContent = read(label); });
  // ---- end of the program

  const view = new GraphView($("[data-graph]"), NODES, { view: [0, 6, 650, 290], box: [42, 17], label: "The dependency graph behind the booth, as the runtime holds it" });
  const edges = () => {
    const out = new Map<string, [string, string]>();
    for (const [to, n] of nodes) for (let e = n.firstDep; e; e = e.nextDep) {
      const from = names.get(e.from)!;
      out.set(from + to, [from, to]);
    }
    return [...out.values()];
  };
  let timers: number[] = [];
  const rest = () => view.draw({ state: {}, edges: edges() });

  /** Replays the trace of one action on the graph, in the order the callbacks finished. */
  const show = (src: string) => {
    timers.forEach(clearTimeout); timers = [];
    const state: Record<string, string> = { [src]: "changed" }, tag: Record<string, string> = {};
    const live = edges(), STEP = 190;
    const frame = () => view.draw({ state, tag, edges: live });
    frame();
    const order = runs.map((r) => r.id);
    runs.forEach((r, k) => {
      for (const [from, to] of live) if (to === r.id && (from === src || order.indexOf(from) < k && order.includes(from))) view.pulse(from, to, { delay: k * STEP, ms: STEP * 1.5 });
      timers.push(window.setTimeout(() => { state[r.id] = "running"; frame(); }, k * STEP + STEP));
      timers.push(window.setTimeout(() => { state[r.id] = r.kept ? "clean" : "ran"; tag[r.id] = r.kept ? "same value" : ""; frame(); }, k * STEP + STEP * 2.2));
    });
    const kept = runs.filter((r) => r.kept).map((r) => r.id);
    const asleep = [...nodes.keys()].filter((id) => !["seats", "promo", "percent"].includes(id) && !order.includes(id));
    $("[data-said]").textContent = !runs.length
      ? `Wrote ${src}. Nothing ran: no computation read it.`
      : `Wrote ${src}. Ran ${order.join(", ")}.${kept.length ? ` Same value from ${kept.join(", ")}: nothing below ran because of it.` : ""}${asleep.length ? ` Untouched: ${asleep.join(", ")}.` : ""}`;
    timers.push(window.setTimeout(() => { for (const k in state) state[k] = ""; frame(); }, runs.length * STEP + 2600));
  };
  const act = (src: string, fn: () => void) => { runs = []; fn(); show(src); };

  const toggle = (i: number) => act("seats", () => update(seats[i], (v) => !v));
  const setPromo = (v: boolean) => { $<HTMLInputElement>("[data-promo]").checked = v; act("promo", () => set(promo, v)); };
  const setPercent = (v: number) => { $<HTMLInputElement>("[data-percent]").value = String(v); $("[data-percent-out]").textContent = `${v} %`; act("percent", () => set(percent, v)); };

  // A short tour on first sight; the first touch takes over.
  const tour: (() => void)[] = [
    () => toggle(11), () => toggle(12), () => toggle(13), () => toggle(14),
    () => setPercent(50), () => setPromo(true), () => setPercent(10),
  ];
  let touring = 0;
  const halt = () => { clearInterval(touring); touring = 0; };
  root.addEventListener("pointerdown", halt); root.addEventListener("keydown", halt);

  buttons.forEach((b, i) => b.addEventListener("click", () => toggle(i)));
  $("[data-promo]").addEventListener("change", (e) => setPromo((e.target as HTMLInputElement).checked));
  $("[data-percent]").addEventListener("input", (e) => setPercent(+(e.target as HTMLInputElement).value));
  $("[data-pay]").addEventListener("click", () => {
    if (!peek(count)) return;
    act("seats", () => batch(() => seats.forEach((s) => set(s, false))));
  });
  rest();
  onScreen(root, (v) => { if (!v) halt(); }, () => {
    let k = 0;
    touring = window.setInterval(() => { tour[k++]?.(); if (k >= tour.length) halt(); }, 2600);
  }, 0.5);
}

document.querySelectorAll<HTMLElement>("[data-booth]").forEach(start);
