// Same-set permutations whose next source is given only by the user body.
import { permutation, range } from "../scaling.mjs";

function workload(api, n, shape) {
  const tick = api.signal(0);
  const sources = range(n).map((id) => api.signal(id));
  if (shape === "deep") {
    for (let i = 0; i < 8; i++) {
      api.computed(() => {
        let sum = 0;
        for (const s of sources) sum += s.get();
        return sum;
      }).get();
    }
  }
  const orders = range(4).map((i) => permutation(n, 0x3865efaf + i));
  const reader = api.computed(() => {
    const step = tick.get();
    const order = orders[shape === "phases" && step % 24 >= 8 && step % 24 < 16 ? 0 : step & 3];
    let hash = 0;
    for (const id of order) hash = (Math.imul(hash, 31) + sources[id].get()) | 0;
    return hash;
  });
  reader.get();
  const narrow = shape === "mixed"
    ? range(32).map((id) => api.computed(() => (tick.get() + id) & 255))
    : [];
  for (const c of narrow) c.get();
  return (step) => {
    tick.set(step);
    let sum = reader.get();
    for (const c of narrow) sum += c.get();
    return sum | 0;
  };
}

// Repeat of the indexed-only control (research/INDEXED-REPEAT.md). Same deep
// sharing as "deep": eight wide readers make every source's subscriber list
// longer than the bounded search, so a reordering consumer indexes slots.
function deepSources(api, n) {
  const sources = range(n).map((id) => api.signal(id));
  for (let i = 0; i < 8; i++) {
    api.computed(() => {
      let sum = 0;
      for (const s of sources) sum += s.get();
      return sum;
    }).get();
  }
  return sources;
}

const hashOf = (order, sources) => {
  let hash = 0;
  for (const id of order) hash = (Math.imul(hash, 31) + sources[id].get()) | 0;
  return hash;
};

// Specialization switching on and off: 16 shuffled passes (enrolment, three
// qualifying passes, armed passes), then 16 passes in one fixed order (the
// cursor path: two nonqualifying passes remove the wrapper), repeated.
function deepPhases(api, n) {
  const tick = api.signal(0);
  const sources = deepSources(api, n);
  const orders = range(4).map((i) => permutation(n, 0x3865efaf + i));
  const reader = api.computed(() => {
    const step = tick.get();
    return hashOf(orders[step % 32 < 16 ? step & 3 : 0], sources);
  });
  reader.get();
  return (step) => {
    tick.set(step);
    return reader.get();
  };
}

// Admitted consumers created and removed: each step creates an effect over
// the shared sources, runs it in eight shuffled orders (enrolment at the
// second run, armed from the sixth) and disposes it.
function deepChurn(api, n) {
  const sources = deepSources(api, n);
  const orders = range(4).map((i) => permutation(n, 0x3865efaf + i));
  return () => {
    const local = api.signal(0);
    let hash = 0;
    const stop = api.effect(() => {
      hash = (hash + hashOf(orders[local.get() & 3], sources)) | 0;
    });
    for (let pass = 1; pass <= 8; pass++) local.set(pass);
    stop();
    return hash;
  };
}

export const scenarios = [
  { id: "deep-phases@4096", n: 4096, setup: (api) => deepPhases(api, 4096) },
  ...[1024, 4096].map((n) => ({
    id: `deep-churn@${n}`, n, setup: (api) => deepChurn(api, n),
  })),
  ...[1024, 4096].map((n) => ({
    id: `deep-shuffle@${n}`, n, setup: (api) => workload(api, n, "deep"),
  })),
  { id: "phases@512", n: 512, setup: (api) => workload(api, 512, "phases") },
  { id: "mixed@512", n: 512, setup: (api) => workload(api, 512, "mixed") },
];
