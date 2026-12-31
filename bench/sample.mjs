// Drawing and summarizing samples, without anything of Node: the same code runs
// in the runners and inside an engine's shell (bench/engines).

export function randomOf(seed) {
  return () => ((seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0) / 2 ** 32);
}

export function shuffle(values, random) {
  const list = [...values];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

export function quantile(values, p) {
  if (values.length === 0) throw new Error("cannot summarize an empty sample");
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  return sorted[lo] + (sorted[Math.ceil(at)] - sorted[lo]) * (at - lo);
}

export const median = (values) => quantile(values, 0.5);

const g = globalThis;

/**
 * The best clock an engine offers, in milliseconds, and its name. In the shell of
 * JavaScriptCore `performance.now` moves in steps of 20 us, `preciseTime` does not.
 */
export function clock() {
  if (typeof g.preciseTime === "function") return ["preciseTime", () => g.preciseTime() * 1000];
  if (typeof g.performance?.now === "function") return ["performance.now", () => g.performance.now()];
  return ["Date.now", () => Date.now()];
}

/** One line of output: a shell has `print`, Node has a console. */
export const say = typeof g.process === "undefined" && typeof g.print === "function" ? (line) => g.print(line) : (line) => console.log(line);
