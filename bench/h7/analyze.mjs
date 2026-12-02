// H7 summary: rho, kappa, break-even revert fractions and model error.
//   node bench/h7/analyze.mjs [dir-with-results-1..4.json]   (default research/h7)
import { readFileSync } from "node:fs";
const runs = [1,2,3,4].map(i => JSON.parse(readFileSync(process.argv[2] ? `${process.argv[2]}/results-${i}.json` : `research/h7/results-${i}.json`, "utf8")));
const med = a => { const s=a.slice().sort((x,y)=>x-y); return s.length%2?s[s.length>>1]:(s[s.length/2-1]+s[s.length/2])/2; };
console.log("runners:", runs.map(r => `${r.cpu.replace(/AMD |-Core Processor| Processor/g,"")} rounds=${r.rounds} verified=${r.verified.length} cells=${r.summary.length}`).join(" | "));
const get = (r, d, k, q) => r.summary.find(s => s.d===d && s.kase===k && s.q===q);
const rho = (r,d,q) => get(r,d,"revert",q).nextOverForce;
const kap = (r,d,q) => med(["change-first","change-middle","change-last","revert"].map(k=>get(r,d,k,q)).filter(Boolean).map(s=>s.forceOverQuant));
const rstar = (rho,kap,x) => (1+rho*x-1/kap)/(1+rho*x-rho);
const rpol = (rho,x) => rho*x/(1+rho*x-rho);
for (const q of [0, 64, 1024, 16384]) {
  console.log(`\nq=${q}  (median of 4 runners)`);
  console.log("d | first n/f | middle n/f | last n/f | rho | kappa | r*_last vs Quant | r*_last policy");
  for (const d of [1,8,64,256,1024,4096]) {
    const m = k => get(runs[0],d,k,q) ? med(runs.map(r=>get(r,d,k,q).nextOverForce)).toFixed(3) : "—";
    const R = med(runs.map(r=>rho(r,d,q))), K = med(runs.map(r=>kap(r,d,q)));
    console.log(`${d} | ${m("change-first")} | ${m("change-middle")} | ${m("change-last")} | ${R.toFixed(3)} | ${K.toFixed(3)} | ${(100*rstar(R,K,1)).toFixed(1)}% | ${(100*rpol(R,1)).toFixed(1)}%`);
  }
}
console.log("\nper runner, d=4096 q=0: cpu rho kappa r*_last | ns/edge: proof(next revert) execA(force) execQ(quant)");
for (const r of runs) {
  const R = rho(r,4096,0), K = kap(r,4096,0), s = get(r,4096,"revert",0);
  console.log(r.cpu.trim(), R.toFixed(3), K.toFixed(3), (100*rstar(R,K,1)).toFixed(1)+"%", (s.e2e["alien-next"]/4096).toFixed(2), (s.e2e["alien-force"]/4096).toFixed(2), (s.e2e.quant/4096).toFixed(2));
}
// model error, d>=64, x = 0, .5, 1
const errNF = [], errNQ = [];
for (const r of runs) for (const q of [0,64,1024,16384]) for (const d of [64,256,1024,4096]) {
  const R = rho(r,d,q), K = kap(r,d,q);
  for (const [k,x] of [["change-first",0],["change-middle",.5],["change-last",1]]) {
    const s = get(r,d,k,q);
    errNF.push(Math.abs((1+R*x) - s.nextOverForce));
    errNQ.push(Math.abs(K*(1+R*x)/s.nextOverQuant - 1));
  }
}
console.log(`\nmodel |next/force err| median ${(100*med(errNF)).toFixed(2)} pp, max ${(100*Math.max(...errNF)).toFixed(2)} pp; next/quant rel err median ${(100*med(errNQ)).toFixed(2)}%, max ${(100*Math.max(...errNQ)).toFixed(2)}%  (n=${errNF.length})`);
// where is the max error; and what kappa is made of (mutation vs demand), d=4096 q=0 change-last
let worst = null;
for (const [ri, r] of runs.entries()) for (const q of [0,64,1024,16384]) for (const d of [64,256,1024,4096]) {
  const R = rho(r,d,q);
  for (const [k,x] of [["change-first",0],["change-middle",.5],["change-last",1]]) {
    const s = get(r,d,k,q); const e = Math.abs((1+R*x) - s.nextOverForce);
    if (!worst || e > worst.e) worst = { e, runner: ri+1, cpu: r.cpu.trim(), d, k, q, measured: s.nextOverForce, predicted: 1+R*x };
  }
}
console.log("worst next/force cell:", JSON.stringify(worst));
for (const d of [64, 4096]) for (const r of runs) {
  const s = get(r,d,"change-last",0);
  console.log(`d=${d} ${r.cpu.slice(9,13)} mutation force/quant ${s.mutation["alien-force"].toFixed(0)}/${s.mutation.quant.toFixed(0)} ns, demand force/quant ${s.demand["alien-force"].toFixed(0)}/${s.demand.quant.toFixed(0)} ns`);
}
