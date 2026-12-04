// The live leaderboard: both libraries run the same table, and each rebuilt connection lights up.
import * as alien from "alien-signals";
import * as inspect from "reflex-quant/inspect";
import { alienBoard, climb, quantBoard, rebuilt } from "./standings";
import { onScreen, player, still, within } from "./util";

const NAMES = ["Ada", "Bo", "Cleo", "Dan", "Eve", "Finn", "Gia", "Hugo", "Ivy", "Jon"];
const START = NAMES.map((_, i) => 960 - i * 40);
const int = (n: number) => Math.floor(Math.random() * n);

function mount(root: HTMLElement) {
  const $ = within(root);
  const boards = { quant: quantBoard(inspect, START), alien: alienBoard(alien, START) };
  boards.quant.total(); boards.alien.total();
  const points = [...START], sums = { quant: 0, alien: 0 };
  let order = NAMES.map((_, i) => i);

  const body = $("[data-st-rows]");
  const rows = NAMES.map((name) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td></td><th scope="row">${name}</th><td></td><td><i></i></td><td><i></i></td>`;
    return tr;
  });
  const draw = () => {
    const top = new Map(rows.map((r) => [r, r.getBoundingClientRect().top]));
    order.forEach((id, k) => { const r = rows[id]; r.cells[0].textContent = String(k + 1); r.cells[2].textContent = String(points[id]); body.append(r); });
    if (!still) for (const r of rows) {
      const dy = top.get(r)! - r.getBoundingClientRect().top;
      if (dy) r.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2,.7,.2,1)" });
    }
  };
  const change = (who: number, next: number[], said: string) => {
    const hit = {} as Record<"quant" | "alien", boolean[]>;
    for (const k of ["quant", "alien"] as const) hit[k] = rebuilt(boards[k], () => boards[k].play(who, points[who], next));
    order = next; draw();
    (["quant", "alien"] as const).forEach((k, c) => {
      const n = hit[k].filter(Boolean).length;
      sums[k] += n;
      $(`[data-st-n=${k}]`).textContent = sums[k].toLocaleString("en");
      order.forEach((id, place) => {
        const cell = rows[id].cells[3 + c].firstElementChild as HTMLElement;
        cell.className = hit[k][place] ? "new" : "";
        if (hit[k][place] && !still) cell.animate([{ transform: "scaleX(0)" }, { transform: "none" }], { duration: 320, delay: 30 * place, fill: "backwards", easing: "cubic-bezier(.2,.7,.2,1)" });
      });
    });
    const n = (k: "quant" | "alien") => hit[k].filter(Boolean).length;
    $("[data-st-said]").textContent = `${said} Rebuilt: Quant ${n("quant")}, alien-signals ${n("alien")} of ${NAMES.length}.`;
  };
  const overtake = () => {
    const from = 1 + int(NAMES.length - 1), to = Math.max(0, from - 1 - int(2)), id = order[from], passed = order[to];
    points[id] = points[passed] + 1 + int(9);
    // Keep the table sorted when the new total also passes players further up.
    let place = to; while (place > 0 && points[order[place - 1]] < points[id]) place--;
    change(id, climb(order, from, place), `${NAMES[id]} moves up to place ${place + 1}.`);
  };
  const shuffle = () => {
    for (let i = 0; i < NAMES.length; i++) points[i] = 500 + int(500);
    for (const [i, p] of points.entries()) for (const b of Object.values(boards)) b.play(i, p, order);
    change(0, [...order].sort((a, b) => points[b] - points[a]), "New round, new order.");
  };

  const auto = player($("[data-st=auto]"), overtake, 1500, "Play");
  root.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>("[data-st]")?.dataset.st;
    if ((e.target as Element).closest("[data-race]")) auto.stop();   // do not disturb the speed test
    if (a === "auto") auto.toggle();
    else if (a === "one") { auto.stop(); overtake(); }
    else if (a === "shuffle") { auto.stop(); shuffle(); }
  });
  onScreen(root, (v) => { if (!v) auto.stop(); }, () => auto.play(), 0.4);
  draw();
}

document.querySelectorAll<HTMLElement>("[data-standings]").forEach(mount);
