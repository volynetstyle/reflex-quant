// What reaches the screen when one click changes two values, slowed down so it can be seen.
import * as quant from "reflex-quant";
import { listenerCart, quantCart, unit } from "./flicker-model";
import { onScreen, player, still, within } from "./util";

function mount(root: HTMLElement) {
  const $ = within(root);
  let n = 3, up = true;
  const lanes = { hand: listenerCart(n), quant: quantCart(quant, n) };
  const wrong = { hand: 0, quant: 0 }, paints = { hand: 0, quant: 0 };
  let timers: number[] = [];
  const go = (next: number) => {
    if (next < 1 || next > 6) return;
    n = next;
    timers.forEach(clearTimeout); timers = [];
    $("[data-fl-count]").textContent = `${n} × €${unit(n)}`;
    for (const k of ["hand", "quant"] as const) {
      const from = lanes[k].painted.length;
      lanes[k].set(n);
      const shown = lanes[k].painted.slice(from), right = n * unit(n);
      paints[k] += shown.length; wrong[k] += shown.filter((v) => v !== right).length;
      const log = $(`[data-fl-log=${k}]`);
      log.innerHTML = shown.length ? shown.map((v) => `<span class="${v === right ? "" : "bad"}">€${v}${v === right ? "" : " wrong"}</span>`).join("") : "<span>nothing to repaint</span>";
      shown.forEach((v, i) => timers.push(window.setTimeout(() => {
        const el = $(`[data-fl-sum=${k}]`);
        el.textContent = `€${v}`; el.classList.toggle("bad", v !== right);
      }, still ? 0 : i * 650)));
      $(`[data-fl-wrong=${k}]`).textContent = String(wrong[k]); $(`[data-fl-paints=${k}]`).textContent = String(paints[k]);
    }
  };
  const p = player($("[data-fl=play]"), () => { if (n >= 5) up = false; if (n <= 2) up = true; go(n + (up ? 1 : -1)); }, 2000);
  root.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-fl]")?.dataset.fl;
    if (a === "play") p.toggle(); else if (a) { p.stop(); go(n + (a === "more" ? 1 : -1)); }
  });
  onScreen(root, (v) => { if (!v) p.stop(); }, p.play, 0.5);
}
document.querySelectorAll<HTMLElement>("[data-flicker]").forEach(mount);
