// The one dependency-graph renderer of the site (stack view, ticket booth, x-ray).
// Elements persist between frames, so a state change is a transition, an edge draws in when the
// runtime links it and fades when it is cut, and pulses travel along real edges.
//
// State is ink density, like the hero's halftone: empty = clean, sparse dots = STALE (may have
// changed), dense dots = DIRTY (must run), solid = running.
import { still } from "./util";

export type Kind = "signal" | "computed" | "effect";
export interface GNode { id: string; x: number; y: number; kind: Kind; label?: string }
export type State = "" | "stale" | "dirty" | "running" | "ran" | "changed" | "clean" | "walk";
export interface Frame {
  state: Record<string, string>;
  edges: [from: string, to: string][];
  tag?: Record<string, string>;
  /** "from→to" of the edge the runtime is on. */
  hot?: string;
  /** Edges the work stack holds. */
  saved?: Set<string>;
  /** Edges drawn as the node's cause. */
  cause?: Set<string>;
}

const NS = "http://www.w3.org/2000/svg";
export const svg = <K extends keyof SVGElementTagNameMap>(tag: K, at: Record<string, string | number> = {}, parent?: Element) => {
  const el = document.createElementNS(NS, tag);
  for (const k in at) el.setAttribute(k, String(at[k]));
  parent?.append(el);
  return el;
};

/** Halftone fills shared by every graph on the page. */
function defs() {
  if (document.getElementById("gv-sparse")) return;
  const s = svg("svg", { width: 0, height: 0, "aria-hidden": "true", style: "position:absolute" });
  s.innerHTML = `<defs>
    <pattern id="gv-sparse" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="1.6" height="1.6" fill="#eee"/></pattern>
    <pattern id="gv-dense" width="4" height="4" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="#eee"/><rect x="2" y="2" width="2" height="2" fill="#eee"/></pattern>
    <marker id="gv-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" class="gv-head"/></marker>
  </defs>`;
  document.body.append(s);
}

export interface Options {
  /** Half width and half height of a node's box. */
  box?: [number, number];
  view: [x: number, y: number, w: number, h: number];
  label: string;
}

export class GraphView {
  readonly root: SVGSVGElement;
  private edgeLayer: SVGGElement;
  private pulseLayer: SVGGElement;
  private groups = new Map<string, SVGGElement>();
  private lines = new Map<string, SVGLineElement>();
  private at = new Map<string, GNode>();
  private hw: number;
  private hh: number;

  constructor(host: Element, nodes: GNode[], o: Options) {
    defs();
    [this.hw, this.hh] = o.box ?? [30, 15];
    this.root = svg("svg", { viewBox: o.view.join(" "), role: "img", "aria-label": o.label, class: "gv" });
    this.edgeLayer = svg("g", {}, this.root);
    this.pulseLayer = svg("g", {}, this.root);
    for (const n of nodes) {
      this.at.set(n.id, n);
      const g = svg("g", { class: `gv-n ${n.kind}`, transform: `translate(${n.x} ${n.y})` }, this.root);
      const rx = n.kind === "signal" ? 0 : n.kind === "computed" ? this.hh : 4;
      const box = { x: -this.hw, y: -this.hh, width: 2 * this.hw, height: 2 * this.hh, rx: this.hh > 20 ? 0 : rx };
      svg("rect", { ...box, class: "gv-base" }, g);
      svg("rect", { ...box, class: "gv-ink sparse" }, g);
      svg("rect", { ...box, class: "gv-ink dense" }, g);
      svg("rect", { ...box, class: "gv-ink solid" }, g);
      if (this.hh <= 20) {
        svg("text", { class: "gv-name", y: 4, "text-anchor": "middle" }, g).textContent = n.label ?? n.id;
        svg("text", { class: "gv-tag", y: this.hh + 12, "text-anchor": "middle" }, g);
      }
      this.groups.set(n.id, g);
    }
    host.replaceChildren(this.root);
  }

  group(id: string) { return this.groups.get(id)!; }

  /** Segment between two boxes, clipped to their borders. */
  segment(from: string, to: string): [number, number, number, number] {
    const a = this.at.get(from)!, b = this.at.get(to)!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.min(dx ? this.hw / Math.abs(dx) : Infinity, dy ? this.hh / Math.abs(dy) : Infinity);
    const L = Math.hypot(dx, dy) || 1;
    return [a.x + dx * t, a.y + dy * t, b.x - dx * (t + 3 / L), b.y - dy * (t + 3 / L)];
  }

  draw(f: Frame) {
    for (const [id, g] of this.groups) {
      const n = this.at.get(id)!;
      g.setAttribute("class", `gv-n ${n.kind} ${f.state[id] ?? ""}`);
      const tag = g.querySelector(".gv-tag");
      if (tag) tag.textContent = f.tag?.[id] ?? "";
    }
    const now = new Set<string>();
    for (const [from, to] of f.edges) {
      if (!this.at.has(from) || !this.at.has(to)) continue;
      const k = `${from}→${to}`;
      now.add(k);
      let l = this.lines.get(k);
      if (!l) {
        const [x1, y1, x2, y2] = this.segment(from, to);
        l = svg("line", { x1, y1, x2, y2, "marker-end": "url(#gv-arrow)" }, this.edgeLayer);
        this.lines.set(k, l);
        if (!still) {
          const L = Math.hypot(x2 - x1, y2 - y1);
          l.animate([{ strokeDasharray: `0 ${L}` }, { strokeDasharray: `${L} 0` }], { duration: 420, easing: "cubic-bezier(.2,.7,.2,1)" });
        }
      }
      l.setAttribute("class", `gv-e${k === f.hot ? " hot" : ""}${f.saved?.has(k) ? " saved" : ""}${f.cause?.has(k) ? " cause" : ""}`);
    }
    for (const [k, l] of this.lines) {
      if (now.has(k)) continue;
      this.lines.delete(k);
      if (still) { l.remove(); continue; }
      l.removeAttribute("marker-end");
      l.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: "forwards" }).onfinish = () => l.remove();
    }
  }

  /** A mark travelling along an edge. `back` runs it from the consumer to the source. */
  pulse(from: string, to: string, o: { delay?: number; back?: boolean; ms?: number } = {}) {
    if (still || !this.at.has(from) || !this.at.has(to)) return;
    let [x1, y1, x2, y2] = this.segment(from, to);
    if (o.back) [x1, y1, x2, y2] = [x2, y2, x1, y1];
    const p = svg("rect", { x: -3, y: -3, width: 6, height: 6, class: "gv-pulse" }, this.pulseLayer);
    const a = p.animate(
      [{ transform: `translate(${x1}px,${y1}px)`, opacity: 1 }, { transform: `translate(${x2}px,${y2}px)`, opacity: 1 }],
      { duration: o.ms ?? 380, delay: o.delay ?? 0, easing: "cubic-bezier(.4,0,.3,1)", fill: "both" },
    );
    p.style.opacity = "0";
    a.onfinish = a.oncancel = () => p.remove();
  }
}
