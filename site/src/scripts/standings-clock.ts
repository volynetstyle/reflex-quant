// Speed test of the leaderboard (standings-lab.ts): one library and one workload in a worker of its
// own, so neither library's warm-up or garbage touches the other's time.
import * as alien from "alien-signals";
import * as quant from "reflex-quant";
import { alienBoard, climb, quantBoard } from "./standings";

const SIZE = 256, ROUNDS = 15, STEPS = 3000;
addEventListener("message", (e: MessageEvent<{ lib: "quant" | "alien"; moves: boolean }>) => {
  const { lib, moves } = e.data;
  const points = Array.from({ length: SIZE }, (_, i) => SIZE - i);
  const orders = [Array.from({ length: SIZE }, (_, i) => i)];
  for (let k = 1; k < 256; k++) { const at = 1 + ((k * 37) % (SIZE - 1)); orders.push(moves ? climb(orders[k - 1], at, at - 1) : [...orders[0]]); }
  const board = lib === "quant" ? quantBoard(quant, points) : alienBoard(alien, points);
  let step = 0, sum = 0;
  const run = () => {
    const t = performance.now();
    for (let i = 0; i < STEPS; i++, step++) { board.play(step % SIZE, step, orders[step & 255]); sum = (sum + board.total()) | 0; }
    return ((performance.now() - t) * 1000) / STEPS;
  };
  run(); run();
  const times = Array.from({ length: ROUNDS }, run).sort((a, b) => a - b);
  postMessage({ time: times[ROUNDS >> 1], sum });
});
