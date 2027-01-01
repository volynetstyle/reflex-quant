// node --expose-gc example.mjs          All objects of a class die, and the code with them.
class Point {
  constructor(x, next) { this.x = x; this.next = next; }
}
function sum(p) {
  let s = 0;
  for (; p !== null; p = p.next) s += p.x;
  return s;
}
function measure(title, collect) {
  const times = [];
  for (let round = 0; round < 400; round++) {
    let list = null;
    for (let i = 0; i < 500; i++) list = new Point(i, list);
    const from = performance.now();
    for (let i = 0; i < 20; i++) sum(list);
    times.push(performance.now() - from);
    list = null;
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
