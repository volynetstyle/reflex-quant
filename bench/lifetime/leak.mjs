// The other side: what V8 kept before it aged every hidden class. An accessor is a part
// of the hidden class, and its function holds whatever the function holds.
// Prints the heap in use after each of 8 natural full collections, in MB.
import { PerformanceObserver, constants } from "node:perf_hooks";
let major = 0;
new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.detail.kind === constants.NODE_PERFORMANCE_GC_MAJOR) major++; }).observe({ entryTypes: ["gc"] });
const turn = () => new Promise((done) => setTimeout(done, 0));
// V8 keeps only hidden classes that optimized code has used, so every object gets a
// reader of its own that becomes hot.
async function one(i) {
  const big = new Array(250_000).fill(i);
  const o = {};
  Object.defineProperty(o, `p${i}`, { configurable: true, enumerable: true, get() { return big; } });
  const read = new Function("o", `let n = 0; for (let k = 0; k < 2000; k++) n += o.p${i}.length; return n;`);
  for (let k = 0; k < 100; k++) globalThis.last = read(o);
  await turn();
  for (let k = 0; k < 100; k++) globalThis.last = read(o);
}
const cache = new Array(300_000).fill(null);
let slot = 0;
function other(n) {
  for (let i = 0; i < n; i++) cache[(slot = (slot + 1) % cache.length)] = { key: slot, text: `row ${slot}`, list: [slot] };
}
other(600_000);
for (let i = 0; i < 60; i++) await one(i);
globalThis.last = null;
const used = [];
for (let i = 0; i < 8; i++) {
  const from = major;
  while (major === from) { other(20_000); await turn(); }
  used.push(Math.round(process.memoryUsage().heapUsed / 1e6));
}
console.log(JSON.stringify(used));
