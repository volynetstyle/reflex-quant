// "Measure on your device": a button that times both libraries and draws the result.
export type Lib = "quant" | "alien";
export type Job = "climb" | "still" | "sensors";

const clocked = (lib: Lib, job: Job) => new Promise<{ time: number; sum: number }>((done, fail) => {
  const w = new Worker(new URL("./clock-worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e) => { w.terminate(); done(e.data); };
  w.onerror = (e) => { w.terminate(); fail(e); };
  w.postMessage({ lib, job });
});

/** µs per step. Each library runs twice, before and after the other; its time is the mean. */
async function race(job: Job): Promise<Record<Lib, number>> {
  const a = await clocked("quant", job), b = await clocked("alien", job), c = await clocked("alien", job), d = await clocked("quant", job);
  if (new Set([a.sum, b.sum, c.sum, d.sum]).size > 1) throw new Error("the two libraries disagree");
  return { quant: (a.time + d.time) / 2, alien: (b.time + c.time) / 2 };
}

const us = (t: number) => (t < 1 ? `${Math.round(t * 1000)} ns` : `${t.toFixed(t < 10 ? 2 : 1)} µs`);
const times = (r: number) => `${r < 10 ? r.toFixed(1) : Math.round(r)}×`;

document.querySelectorAll<HTMLElement>("[data-race]").forEach((root) => {
  const btn = root.querySelector("button")!, out = root.querySelector("div")!;
  const jobs = JSON.parse(root.dataset.race!) as [title: string, job: Job][];
  btn.addEventListener("click", async () => {
    btn.disabled = true; out.textContent = "Measuring…";
    try {
      let html = "";
      for (const [title, job] of jobs) {
        const t = await race(job), max = Math.max(t.quant, t.alien), r = t.alien / t.quant;
        const bar = (k: Lib, name: string) => `<div><span>${name}</span><i class="${k}" style="width:${(t[k] / max) * 100}%"></i><b>${us(t[k])}</b></div>`;
        html += `<section><h4>${title}</h4>${bar("quant", "Reflex Quant")}${bar("alien", "alien-signals")}<p>${r > 1.1 ? `Quant is ${times(r)} faster here.` : r < 1 / 1.1 ? `alien-signals is ${times(1 / r)} faster here.` : "About the same here."}</p></section>`;
      }
      out.innerHTML = html; btn.textContent = "Measure again";
    } catch { out.textContent = "The speed test could not run in this browser."; }
    btn.disabled = false;
  });
});
