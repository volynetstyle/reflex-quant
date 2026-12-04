// A muted chat: the badge reads `unread` only while the chat is not muted. The edges are the
// runtime's own; the second badge names both values up front, the way a hand-written list does.
import { computed, effect, peek, read, set, signal, update } from "reflex-quant/inspect";
import { GraphView, type GNode } from "./graphview";
import { onScreen, still, within } from "./util";

const NODES: GNode[] = [
  { id: "muted", x: 60, y: 46, kind: "signal" },
  { id: "unread", x: 60, y: 136, kind: "signal" },
  { id: "badge", x: 220, y: 91, kind: "computed" },
  { id: "screen", x: 370, y: 91, kind: "effect" },
];

function mount(root: HTMLElement) {
  const $ = within(root);
  const muted = signal(false), unread = signal(0);
  let runs = 0, listed = 0;
  const badge = computed(() => { runs++; return read(muted) ? "muted" : `${read(unread)} new`; });
  const byHand = computed(() => { listed++; const m = read(muted), n = read(unread); return m ? "muted" : `${n} new`; });
  const screen = effect(() => { $("[data-ch-badge]").textContent = read(badge); });
  effect(() => void read(byHand));
  runs = listed = 0;

  const names = new Map<unknown, string>([[muted, "muted"], [unread, "unread"], [badge, "badge"], [screen, "screen"]]);
  const view = new GraphView($("[data-ch-graph]"), NODES, { view: [0, 10, 430, 160], box: [44, 18], label: "What the badge depends on right now" });
  const edges = () => {
    const out: [string, string][] = [];
    for (const n of [badge, screen] as any[]) for (let e = n.firstDep; e; e = e.nextDep) out.push([names.get(e.from)!, names.get(n)!]);
    return out;
  };
  let timer = 0;
  const show = (src: string, ran: boolean) => {
    clearTimeout(timer);
    const live = edges();
    view.draw({ state: { [src]: "changed", ...(ran ? { badge: "ran", screen: "ran" } : {}) }, edges: live });
    if (ran) { view.pulse(src, "badge"); view.pulse("badge", "screen", { delay: 320 }); }
    $("[data-ch-runs]").textContent = String(runs); $("[data-ch-listed]").textContent = String(listed);
    timer = window.setTimeout(() => view.draw({ state: {}, edges: live }), 700);
  };
  const message = () => {
    const before = runs;
    update(unread, (n) => n + 1);
    show("unread", runs > before);
    $("[data-ch-said]").textContent = runs > before ? "A message came. The badge reads unread, so it ran." : "A message came. Nothing ran: the badge is not reading unread.";
  };
  const mute = (v: boolean) => {
    if (peek(muted) === v) return;
    $<HTMLInputElement>("[data-ch-mute]").checked = v;
    set(muted, v);
    show("muted", true);
    $("[data-ch-said]").textContent = v ? "Muted. The badge stopped reading unread, and the line is gone." : "Sound on. The badge reads unread again, and the line is back.";
  };

  // Messages keep coming while the figure is on screen; until the reader takes over, it also mutes itself.
  let beat = 0, k = 0, mine = false;
  const stop = () => { clearInterval(beat); beat = 0; };
  const start = () => { if (!beat && !still) beat = window.setInterval(() => { k++; if (!mine && k % 5 === 0) mute(!peek(muted)); else message(); if (k > 60) stop(); }, 1300); };
  $("[data-ch-mute]").addEventListener("change", (e) => { mine = true; mute((e.target as HTMLInputElement).checked); });
  $("[data-ch-send]").addEventListener("click", () => { mine = true; message(); });
  view.draw({ state: {}, edges: edges() });
  onScreen(root, (v) => (v ? start() : stop()), undefined, 0.5);
}
document.querySelectorAll<HTMLElement>("[data-chat]").forEach(mount);
