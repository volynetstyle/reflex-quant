// UI for the stack visualization. Steps come from sim.ts, whose Quant recorder reproduces the
// real library's callback order and output on every scenario (checked by validate-sim).
import { GraphView } from "./graphview";
import { SCENARIOS, naive, quant, type Scenario, type Step } from "./sim";
import { onScreen, player, still } from "./util";

const TAG: Record<string, string> = { changed: "set", dirty: "DIRTY", stale: "STALE", walk: "checking", ran: "ran", running: "running", clean: "fresh" };
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** The work stack as a tower. Slots persist, so a push drops in and a pop lifts out. */
function tower(host: HTMLElement, s: Step) {
  let box = host.querySelector<HTMLElement>(".sv-tower");
  if (!box) {
    host.innerHTML = `<div class="sv-tower"></div><div class="sv-running"></div>`;
    box = host.querySelector<HTMLElement>(".sv-tower")!;
  }
  const live = [...box.querySelectorAll<HTMLElement>(".sv-slot:not(.out)")].reverse();   // oldest first
  let same = 0;
  while (same < live.length && same < s.stack.length && live[same].dataset.k === s.stack[same].edge + s.stack[same].why) same++;
  for (const el of live.slice(same)) {
    if (still) { el.remove(); continue; }
    el.classList.add("out");
    el.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(-14px)", opacity: 0 }], { duration: 220 }).onfinish = () => el.remove();
  }
  for (const x of s.stack.slice(same)) {
    const el = Object.assign(document.createElement("div"), { className: "sv-slot", innerHTML: `<b>${x.edge}</b><span>${x.why}</span>` });
    el.dataset.k = x.edge + x.why;
    box.prepend(el);
    if (!still) el.animate([{ transform: "translateY(-18px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 300, easing: "cubic-bezier(.2,.7,.2,1)" });
  }
  box.classList.toggle("empty", !s.stack.length);
  host.querySelector(".sv-running")!.innerHTML = `<em>running:</em> ${s.running.length
    ? s.running.map((id, k) => `<span class="${k === s.running.length - 1 ? "now" : ""}">${id}</span>`).join("<i>›</i>")
    : "no callback"}`;
}

function frames(fs: Step["frames"]): string {
  if (!fs.length) return `<div class="idle">(no user closure running)</div>`;
  const out: string[] = [];
  const opens = fs.filter((f) => !f.get).length;
  let d = 0;
  for (const f of fs) {
    if (f.get) out.push(`<div class="get" style="padding-left:${d * 2}ch">${esc(f.t)}</div>`);
    else out.push(`<div class="${d === opens - 1 ? "top" : ""}" style="padding-left:${d++ * 2}ch">${esc(f.t)} {</div>`);
  }
  for (let k = d - 1; k >= 0; k--) out.push(`<div class="close" style="padding-left:${k * 2}ch">}</div>`);
  return out.join("");
}

function mount(root: HTMLElement) {
  const $ = <T extends Element = HTMLElement>(q: string) => root.querySelector<T>(q)!;
  const playBtn = $<HTMLButtonElement>("[data-sv=play]");
  let sc = SCENARIOS[0], mode: "quant" | "naive" = "quant";
  let steps: Step[] = [], i = 0, view: GraphView;
  const cache = new Map<string, Step[]>();
  const kindsOf = (s: Scenario) => {
    const k: Record<string, string> = {};
    s.build({
      signal: (id) => ((k[id] = "signal"), id), computed: (id) => ((k[id] = "computed"), id),
      effect: (id) => ((k[id] = "effect"), id), get: () => undefined as never, set: () => {}, log: () => {},
    });
    return k;
  };
  let kinds = kindsOf(sc);

  const load = () => {
    $(".sv-left").replaceChildren();
    const key = `${sc.id}:${mode}`;
    if (!cache.has(key)) cache.set(key, mode === "quant" ? quant(sc) : naive(sc));
    steps = cache.get(key)!;
    i = 0;
    kinds = kindsOf(sc);
    const ys = Object.values(sc.layout).map((p) => p[1]), top = Math.min(...ys) - 24;
    view = new GraphView($(".sv-graph"), Object.entries(sc.layout).map(([id, [x, y]]) => ({ id, x, y, kind: kinds[id] as never })),
      { view: [0, top, 570, Math.max(...ys) + 40 - top], box: [31, 15], label: "Dependency graph" });
    $(".sv-app").innerHTML = sc.code.map(([id, t]) => `<span data-l="${id}">${esc(t) || " "}</span>`).join("");
    $(".sv-blurb").textContent = sc.blurb;
    $(".sv-left-h").textContent = mode === "quant" ? "Quant's stack[]: saved edges, newest on top" : "JS call stack: your closures, nested";
    root.querySelectorAll<HTMLElement>("[data-sc]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.sc === sc.id)));
    root.querySelectorAll<HTMLElement>("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  };

  const render = (forward = false) => {
    const s = steps[i];
    view.draw({
      state: s.marks, edges: s.edges, hot: s.hot, saved: new Set(s.stack.map((x) => x.edge)),
      tag: Object.fromEntries(Object.entries(s.marks).map(([id, st]) => [id, TAG[st] ?? ""])),
    });
    if (s.hot && forward) { const [from, to] = s.hot.split("→"); view.pulse(from, to, { back: s.note.startsWith("Pop") && s.marks[to] !== "stale" }); }
    if (mode === "quant") tower($(".sv-left"), s);
    else $(".sv-left").innerHTML = `<pre class="sv-frames">${frames(s.frames)}</pre>`;
    const seen = steps.slice(0, i + 1);
    const peakStack = Math.max(0, ...seen.map((x) => x.stack.length));
    const peakNest = Math.max(0, ...seen.map((x) => x.running.length));
    $(".sv-meter").textContent = mode === "quant"
      ? `stack[]: ${s.stack.length} (peak ${peakStack}) · callbacks nested: ${s.running.length} (peak ${peakNest})`
      : `user closures on the JS stack: ${s.running.length} (peak ${peakNest})`;
    root.querySelectorAll<HTMLElement>(".sv-app [data-l]").forEach((el) => el.classList.toggle("hl", el.dataset.l === s.line));
    $(".sv-log").innerHTML = s.log.length ? s.log.map((l) => `<div>› ${esc(l)}</div>`).join("") : `<div class="sv-empty">console</div>`;
    $(".sv-note").textContent = s.note;
    $(".sv-count").textContent = `${i + 1} / ${steps.length}`;
  };
  const p = player(playBtn, () => { if (i >= steps.length - 1) return false; i++; render(true); return i < steps.length - 1; }, 1500);
  const play = () => { if (i >= steps.length - 1) { i = 0; render(); } p.play(); };
  const stop = p.stop;
  root.addEventListener("click", (ev) => {
    const b = (ev.target as Element).closest<HTMLElement>("[data-sv],[data-sc],[data-mode]");
    if (!b) return;
    if (b.dataset.sc || b.dataset.mode) {
      stop();
      if (b.dataset.sc) sc = SCENARIOS.find((x) => x.id === b.dataset.sc)!;
      if (b.dataset.mode) mode = b.dataset.mode as typeof mode;
      load(); render(); play();
      return;
    }
    const a = b.dataset.sv;
    if (a === "play") return p.running ? stop() : play();
    stop();
    if (a === "prev") i = Math.max(0, i - 1);
    else if (a === "next") { i = Math.min(steps.length - 1, i + 1); return render(true); }
    else if (a === "reset") i = 0;
    render();
  });
  load(); render();
  onScreen(root, (v) => { if (!v) stop(); }, play, 0.4);
}

document.querySelectorAll<HTMLElement>("[data-stackviz]").forEach(mount);
