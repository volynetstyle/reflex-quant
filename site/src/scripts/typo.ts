// One typo, then the fix: which screen comes back?
import * as alien from "alien-signals";
import * as quant from "reflex-quant";
import { alienLib, form, quantLib, type Form } from "./typo-model";
import { onScreen, within } from "./util";

function mount(root: HTMLElement) {
  const $ = within(root), input = $<HTMLInputElement>("input");
  let forms: Record<"quant" | "alien", Form>;
  const draw = (errors: Partial<Record<"quant" | "alien", string | null>>) => {
    const n = Number(input.value), right = Number.isNaN(n) ? null : `€${n * 3}`;
    for (const k of ["quant", "alien"] as const) {
      const shown = forms[k].shown(), lost = right !== null && shown !== right;
      $(`[data-ty-sum=${k}]`).textContent = shown;
      $(`[data-ty-sum=${k}]`).classList.toggle("bad", lost);
      $(`[data-ty-say=${k}]`).textContent = right === null ? (errors[k] ? `Error: ${errors[k]}. The last good total stays.` : "No error this time. The last total stays.") : lost ? `Should be ${right}. It no longer updates.` : "Up to date.";
    }
  };
  const type = (v: string) => { input.value = v; draw({ quant: forms.quant.type(v), alien: forms.alien.type(v) }); };
  const reset = () => { forms = { quant: form(quantLib(quant), "45"), alien: form(alienLib(alien), "45") }; input.value = "45"; draw({}); };
  let tour: number[] = [];
  const halt = () => { tour.forEach(clearTimeout); tour = []; };
  input.addEventListener("input", () => { halt(); type(input.value); });
  root.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-ty]")?.dataset.ty;
    if (!a) return;
    halt();
    if (a === "typo") type("4x"); else if (a === "fix") type(String(46 + Math.floor(Math.random() * 40))); else reset();
  });
  reset();
  onScreen(root, (v) => { if (!v) halt(); }, () => { tour = [["4", 1200], ["4x", 2400], ["46", 5200]].map(([v, t]) => window.setTimeout(() => type(v as string), t as number)); }, 0.5);
}
document.querySelectorAll<HTMLElement>("[data-typo]").forEach(mount);
