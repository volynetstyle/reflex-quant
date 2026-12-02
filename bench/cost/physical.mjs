// Physical probes for validation (research/PHYSICAL-VALIDATE.md): H2, the
// walk's dependent addressing, and H5, which part of an edge the walk needs.
// Raw-handle API (cost/quant-internals). All permutations and copies are made
// at setup, outside the timed step.
//
// Fixture: consumer c reads n settled signals, then one computed `gate` that
// a write to x makes DIRTY and that cuts off (always 0). In the kernel cell, a
// step writes x and reads c. `verify` then walks n unchanged signal edges and
// runs the gate, and c stays clean. The other cells repeat only the walk over
// the same n edges, with verify's per-edge test (settled flags, equal
// version):
//   chain   follow nextDep, as verify does
//   vector  a dense array of the same Edge objects, in the same order
//   split   a dense array of the same source nodes and an Int32Array of the
//           observed versions (the edge is not touched)
//   floor   numeric copies of the sources' flags and versions (no object is
//           touched: a bound, not a representation)
// Layout "ordered": the chain visits edges and sources in allocation order.
// Layout "random": the chain is relinked in a random order (birth rank is a
// placement proxy; V8 may move objects when it promotes them).
import assert from "node:assert/strict";
import { permutation, range } from "../scaling.mjs";

function fixture(q, n, random) {
  const sources = range(n).map((i) => q.signal(i));
  const x = q.signal(0);
  const gate = q.computed(() => q.get(x) & 0);
  let reads = sources;
  const c = q.computed(() => {
    let sum = 0;
    for (const s of reads) sum += q.get(s);
    return sum + q.get(gate);
  });
  assert.equal(q.get(c), (n * (n - 1)) / 2);
  const edges = [];
  for (let e = c.firstDep; e !== null; e = e.nextDep) edges.push(e);
  const gateEdge = edges.pop();
  assert.equal(gateEdge.from, gate);
  const visit = random ? permutation(n, 1777).map((k) => edges[k]) : edges;
  const chain = [...visit, gateEdge];
  for (let k = 0; k < chain.length; k++) {
    chain[k].prevDep = chain[k - 1] ?? null;
    chain[k].nextDep = chain[k + 1] ?? null;
  }
  c.firstDep = chain[0];
  c.lastDep = gateEdge;
  reads = visit.map((e) => e.from);
  // Every walk covers the same n + 1 edges: the gate's is last and, outside
  // the kernel cell, settled.
  for (const e of chain) assert.equal(e.from.flags & q.PENDING_FLAGS, 0);
  return { c, x, visit: chain };
}

function scenario(q, n, layout, variant) {
  const { c, x, visit } = fixture(q, n, layout === "random");
  const P = q.PENDING_FLAGS;
  if (variant === "kernel") {
    return (i) => {
      q.set(x, i);
      return q.get(c);
    };
  }
  if (variant === "chain") {
    return () => {
      let count = 0;
      let e = c.firstDep;
      while (e !== null) {
        const s = e.from;
        if ((s.flags & P) === 0 && s.ver === e.ver) {
          count++;
          e = e.nextDep;
          continue;
        }
        break;
      }
      return count;
    };
  }
  if (variant === "early") {
    return () => {
      let count = 0;
      let e = c.firstDep;
      while (e !== null) {
        const next = e.nextDep;
        const s = e.from;
        if ((s.flags & P) === 0 && s.ver === e.ver) {
          count++;
          e = next;
          continue;
        }
        break;
      }
      return count;
    };
  }
  if (variant === "unroll2") {
    return () => {
      let count = 0;
      let e = c.firstDep;
      while (e !== null) {
        const f = e.nextDep;
        const s = e.from;
        if ((s.flags & P) !== 0 || s.ver !== e.ver) break;
        count++;
        if (f === null) break;
        const g = f.nextDep;
        const t = f.from;
        if ((t.flags & P) !== 0 || t.ver !== f.ver) break;
        count++;
        e = g;
      }
      return count;
    };
  }
  if (variant === "vector") {
    const edges = visit.slice();
    return () => {
      let count = 0;
      for (let k = 0; k < edges.length; k++) {
        const e = edges[k];
        const s = e.from;
        if ((s.flags & P) === 0 && s.ver === e.ver) count++;
        else break;
      }
      return count;
    };
  }
  if (variant === "split") {
    const srcs = visit.map((e) => e.from);
    const vers = Int32Array.from(visit, (e) => e.ver);
    return () => {
      let count = 0;
      for (let k = 0; k < srcs.length; k++) {
        const s = srcs[k];
        if ((s.flags & P) === 0 && s.ver === vers[k]) count++;
        else break;
      }
      return count;
    };
  }
  if (variant === "floor") {
    const flags = Int32Array.from(visit, (e) => e.from.flags);
    const now = Int32Array.from(visit, (e) => e.from.ver);
    const vers = Int32Array.from(visit, (e) => e.ver);
    return () => {
      let count = 0;
      for (let k = 0; k < vers.length; k++) {
        if ((flags[k] & P) === 0 && now[k] === vers[k]) count++;
        else break;
      }
      return count;
    };
  }
  throw new Error(`unknown variant ${variant}`);
}

export const sizes = [256, 1024, 4096, 16384];
export const layouts = ["ordered", "random"];
export const variants = ["kernel", "chain", "early", "unroll2", "vector", "split", "floor"];

export const scenarios = [
  { id: "validate.kernel.ordered@16", n: 16, setup: (q) => scenario(q, 16, "ordered", "kernel") },
  ...sizes.flatMap((n) => layouts.flatMap((layout) => variants.map((variant) => ({
    id: `validate.${variant}.${layout}@${n}`, n, setup: (q) => scenario(q, n, layout, variant),
  })))),
];
