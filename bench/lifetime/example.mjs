// node --expose-gc example.mjs          All objects of a class die, and the code with them.
class Point {
  constructor(x, next) { this.x = x; this.next = next; }
}
function sum(p) {
  let s = 0;
  for (; p !== null; p = p.next) s += p.x;
  return s;
}
// A function of its own: in the frame that calls gc(), a temporary would keep the last Point.
function round() {
  let list = null;
  for (let i = 0; i < 500; i++) list = new Point(i, list);
  const from = performance.now();
  for (let i = 0; i < 20; i++) sum(list);
  return performance.now() - from;
}
function measure(title, collect) {
  const times = [];
  for (let i = 0; i < 400; i++) {
    times.push(round());
    if (collect) gc();
  }
  console.log(title, (times.slice(200).sort((a, b) => a - b)[100] * 1000).toFixed(1), "us");
}
measure("no collection          ", false);
measure("collected              ", true);
globalThis.kept = new Point(0, null);
measure("collected, one is kept ", true);
globalThis.kept = null;
measure("collected              ", true);
