import * as quant from "reflex-quant/inspect";
import { fan } from "./cause";
import { onScreen, still, within } from "./util";

const N = 256;
function mount(root: HTMLElement) {
  const $ = within(root);
  const sensors = fan(quant as any, N);
  const grid = (el: HTMLElement) => { el.replaceChildren(...Array.from({ length: N }, () => document.createElement("i"))); return [...el.children] as HTMLElement[]; };
  const walk = grid($("[data-c-walk]")), jump = grid($("[data-c-jump]"));
  const outWalk = $("[data-c-n-walk]"), outJump = $("[data-c-n-jump]");
  let raf = 0;

  const play = (ids: number[]) => {
    cancelAnimationFrame(raf);
    const { seen } = sensors.move(ids);
    for (const lane of [walk, jump]) lane.forEach((c, k) => (c.className = ids.includes(k) ? "src" : ""));
    $("[data-c-said]").textContent = ids.length === 1
      ? `Sensor ${ids[0] + 1} moved by one degree and is still far below the limit. One edge made the alarm STALE, so that edge is proof: every other source is where the alarm left it.`
      : `Sensors ${ids.map((i) => i + 1).join(" and ")} changed. With two causes neither is proof of the rest, so Quant checks every source in order, like any other runtime.`;
    const order = Array.from({ length: N }, (_, k) => k), t0 = performance.now(), PER = 5.5;
    const frame = (now: number) => {
      const t = still ? 1e9 : now - t0;
      const a = Math.min(N, Math.floor(t / PER)), b = Math.min(seen.length, Math.floor(t / PER));
      for (let k = 0; k < a; k++) walk[order[k]].classList.add("on");
      for (let k = 0; k < b; k++) jump[seen[k]].classList.add("on");
      outWalk.textContent = String(a); outJump.textContent = String(b);
      if (a < N || b < seen.length) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
  };
  const any = () => 8 + Math.floor(Math.random() * (N - 16));
  root.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-c]")?.dataset.c;
    if (a === "one") play([any()]);
    else if (a === "two") { const i = any(); play([i, (i + 90) % N].sort((x, y) => x - y)); }
    else {
      const cell = (e.target as Element).closest("[data-c-jump] i, [data-c-walk] i");
      if (cell) play([[...cell.parentElement!.children].indexOf(cell)]);
    }
  });
  onScreen(root, () => {}, () => play([170]), 0.5);
  if (still) play([170]);
}
document.querySelectorAll<HTMLElement>("[data-cause]").forEach(mount);
