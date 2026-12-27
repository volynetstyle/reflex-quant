// UI of the x-ray: cards with the live flag bits, versions and causes of a running graph.
import * as quant from "reflex-quant/inspect";
import { GraphView, svg, type GNode } from "./graphview";
import { onScreen, player, within } from "./util";
import { BITS, CODE, trace, type XFrame } from "./xray-trace";

const NODES: GNode[] = [
  { id: "count", x: 66, y: 130, kind: "signal" },
  { id: "label", x: 236, y: 40, kind: "computed" },
  { id: "price", x: 236, y: 220, kind: "computed" },
  { id: "total", x: 406, y: 154, kind: "computed" },
  { id: "pay", x: 576, y: 130, kind: "computed" },
  { id: "page", x: 746, y: 130, kind: "effect" },
];
const BIT_NAMES = Object.entries(BITS);
const name = (bit: string, kind: string) => bit === "checking" && kind === "effect" ? "woken" : bit === "uncertified" && kind === "effect" ? "auto" : bit;

const state = (id: string, f: XFrame) => {
  const b = f.nodes[id].flags;
  return b & BITS.busy ? "running" : b & BITS.dirty ? "dirty" : b & BITS.stale ? "stale" : b & BITS.checking && id !== "page" ? "walk" : "";
};

function mount(root: HTMLElement) {
  const $ = within(root);
  const frames = trace(quant as any);
  const view = new GraphView($("[data-x-graph]"), NODES, { view: [0, -4, 812, 268], box: [58, 36], label: "Six nodes of a running graph with their flag bits" });
  for (const n of NODES) {
    const g = view.group(n.id);
    svg("rect", { x: -56, y: -34, width: 112, height: 68, class: "x-plate" }, g);
    svg("text", { x: -50, y: -17, class: "gv-name" }, g).textContent = n.id;
    svg("text", { x: 50, y: -17, "text-anchor": "end", class: "x-ver" }, g);
    svg("text", { x: -50, y: 5, class: "x-val" }, g);
    BIT_NAMES.forEach(([bit], k) => {
      const r = svg("rect", { x: -50 + k * 8.5, y: 17, width: 6.5, height: 10, class: "x-bit", "data-bit": bit }, g);
      svg("title", {}, r).textContent = name(bit, n.kind).toUpperCase();
    });
  }
  $("[data-x-code]").innerHTML = CODE.map(([id, t]) => `<span data-l="${id}">${t.replace(/</g, "&lt;") || " "}</span>`).join("");
  const scrub = $<HTMLInputElement>("[data-x-scrub]");
  scrub.max = String(frames.length - 1);
  let at = 0;

  const draw = () => {
    const f = frames[at], prev = frames[at - 1];
    const cause = new Set(NODES.filter((n) => f.nodes[n.id].cause && f.nodes[n.id].flags & BITS.stale && !(f.nodes[n.id].flags & BITS.uncertified)).map((n) => `${f.nodes[n.id].cause}→${n.id}`));
    view.draw({ state: Object.fromEntries(NODES.map((n) => [n.id, state(n.id, f)])), edges: f.edges.map((e) => [e.from, e.to]), cause });
    for (const n of NODES) {
      const v = f.nodes[n.id], g = view.group(n.id), was = prev?.nodes[n.id];
      g.querySelector(".x-ver")!.textContent = n.kind === "effect" ? "" : `v${v.ver}`;
      g.querySelector(".x-ver")!.classList.toggle("moved", !!was && was.ver !== v.ver);
      g.querySelector(".x-val")!.textContent = n.kind === "effect" ? "effect" : v.value;
      g.querySelectorAll<SVGElement>(".x-bit").forEach((r, k) => r.classList.toggle("on", (v.flags & BIT_NAMES[k][1]) !== 0));
    }
    if (prev && f.line.startsWith("a") && f.running.length === 0 && prev.act !== f.act) {
      for (const to of ["price", "label", "total"]) view.pulse("count", to);
      view.pulse("price", "total", { delay: 300 }); view.pulse("total", "pay", { delay: 600 }); view.pulse("pay", "page", { delay: 900 });
    } else if (prev && f.running.length > prev.running.length) {
      const id = f.running.at(-1)!;
      for (const e of f.edges) if (e.to === id) view.pulse(e.from, id);
    }
    const old = f.edges.filter((e) => e.saw !== e.now);
    $("[data-x-debt]").textContent = old.length ? `versions that moved since they were read: ${old.map((e) => `${e.from}→${e.to} saw v${e.saw}, now v${e.now}`).join(" · ")}` : "every edge is at its source's version";
    $("[data-x-note]").textContent = root.classList.contains("raw") ? f.note : f.plain;
    $("[data-x-log]").textContent = f.log.length ? f.log.map((l) => `› ${l}`).join("\n") : "console: nothing printed yet";
    $("[data-x-pos]").textContent = `${at + 1} / ${frames.length}`;
    root.querySelectorAll<HTMLElement>("[data-l]").forEach((el) => el.classList.toggle("hl", el.dataset.l !== "" && el.dataset.l === f.line));
    scrub.value = String(at);
  };
  const go = (i: number) => { at = Math.max(0, Math.min(frames.length - 1, i)); draw(); };
  const p = player($("[data-x=play]"), () => (at < frames.length - 1 ? (go(at + 1), at < frames.length - 1) : false), 2100);
  root.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-x]")?.dataset.x;
    if (!a) return;
    if (a === "play") { if (!p.running && at === frames.length - 1) go(0); p.toggle(); return; }
    p.stop(); go(a === "next" ? at + 1 : at - 1);
  });
  $("[data-x-raw]").addEventListener("change", (e) => { root.classList.toggle("raw", (e.target as HTMLInputElement).checked); draw(); });
  scrub.addEventListener("input", () => { p.stop(); go(+scrub.value); });
  draw();
  onScreen(root, (v) => { if (!v) p.stop(); }, p.play, 0.5);
}
document.querySelectorAll<HTMLElement>("[data-xray]").forEach(mount);
