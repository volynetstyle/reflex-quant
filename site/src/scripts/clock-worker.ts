// Speed tests of the site (race.ts): one library and one job in a worker of its own, so neither
// library's warm-up or garbage touches the other's time. Production builds only.
import * as alien from "alien-signals";
import * as quant from "reflex-quant";
import { alienBoard, climb, quantBoard } from "./standings";
import type { Job, Lib } from "./race";

const SIZE = 256, SENSORS = 4096, ROUNDS = 15, CHECKED = 2000, BLOCK_MS = 10;

function board(lib: Lib, moves: boolean) {
  const points = Array.from({ length: SIZE }, (_, i) => SIZE - i);
  const orders = [Array.from({ length: SIZE }, (_, i) => i)];
  for (let k = 1; k < 256; k++) { const at = 1 + ((k * 37) % (SIZE - 1)); orders.push(moves ? climb(orders[k - 1], at, at - 1) : [...orders[0]]); }
  const b = lib === "quant" ? quantBoard(quant, points) : alienBoard(alien, points);
  return (i: number) => { b.play(i % SIZE, i, orders[i & 255]); return b.total(); };
}

/** One alarm over 4,096 sensors; each step moves one sensor by a degree, far below the limit. */
function sensors(lib: Lib) {
  const now = new Array<number>(SENSORS).fill(20), at = (i: number) => (i * 37) % SENSORS;
  if (lib === "quant") {
    const temp = now.map((t) => quant.signal(t)), hot = temp.map((t) => quant.computed(() => quant.read(t) > 90));
    const alarm = quant.computed(() => { let n = 0; for (const h of hot) if (quant.read(h)) n++; return n; });
    quant.peek(alarm);
    return (i: number) => { const k = at(i); quant.set(temp[k], (now[k] = 41 - now[k])); return quant.peek(alarm); };
  }
  const temp = now.map((t) => alien.signal(t)), hot = temp.map((t) => alien.computed(() => t() > 90));
  const alarm = alien.computed(() => { let n = 0; for (const h of hot) if (h()) n++; return n; });
  alarm();
  return (i: number) => { const k = at(i); temp[k]((now[k] = 41 - now[k])); return alarm(); };
}

addEventListener("message", (e: MessageEvent<{ lib: Lib; job: Job }>) => {
  const { lib, job } = e.data;
  const step = job === "sensors" ? sensors(lib) : board(lib, job === "climb");
  let i = 0, sum = 0;
  const run = (steps: number) => {
    const t = performance.now();
    for (let k = 0; k < steps; k++) sum = (sum * 31 + step(i++)) | 0;
    return performance.now() - t;
  };
  run(CHECKED);
  const checked = sum;                                   // both libraries must agree on these steps
  let steps = 256;
  while (run(steps) < BLOCK_MS) steps *= 2;
  const times = Array.from({ length: ROUNDS }, () => (run(steps) * 1000) / steps).sort((a, b) => a - b);
  postMessage({ time: times[ROUNDS >> 1], sum: checked });
});
