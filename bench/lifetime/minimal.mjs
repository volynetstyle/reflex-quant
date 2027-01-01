// The effect without Quant: objects of one class die all together, the collector
// runs, the same is made again. What it costs, and whether V8 keeps the code.
//
//   node --expose-gc minimal.mjs <variant> <gc|none>
const [variant, collect] = process.argv.slice(2);

class Edge {
  constructor(to, ver, next) {
    this.to = to;
    this.ver = ver;
    this.next = next;
  }
}
const proto = {};
const make = {
  literal: (to, ver, next) => ({ to, ver, next }),
  "literal with a prototype": (to, ver, next) => ({ __proto__: proto, to, ver, next }),
}[variant] ?? ((to, ver, next) => new Edge(to, ver, next));
const node = { value: 1 };
const kept = {
  "an instance is kept": () => new Edge(node, 1, null),
  // Its class of objects comes after Edge's own, and holds it.
  "an instance with one more field is kept": () => Object.assign(new Edge(node, 1, null), { more: 1 }),
  // The same names in the same order under the same prototype, made without the constructor.
  "an object of the same form is kept": () => Object.assign(Object.create(Edge.prototype), { to: node, ver: 1, next: null }),
  "an instance with half of the fields is kept": () => Reflect.construct(function (to) { this.to = to; }, [node], Edge),
}[variant]?.();

function build(n) {
  let first = null;
  for (let i = 0; i < n; i++) first = make(node, 1, first);
  return first;
}
function walk(e) {
  let sum = 0;
  for (; e !== null; e = e.next) sum += e.ver + e.to.value;
  return sum;
}
function round() {
  const first = build(500);
  const from = performance.now();
  for (let i = 0; i < 20; i++) walk(first);
  return performance.now() - from;
}
const times = [];
for (let r = 0; r < 400; r++) {
  times.push(round());
  if (collect === "gc") globalThis.gc();
}
const late = times.slice(200).sort((a, b) => a - b);
console.log(JSON.stringify({ us: late[100] * 1000, kept: kept !== undefined }));
