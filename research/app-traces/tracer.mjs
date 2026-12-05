// Quant's push rules replayed on a live reflex-runtime graph.
//
// The apps run on @volynets/reflex-runtime. Its graph is intrusive
// (firstOut/nextOut, firstIn/nextIn, compute === undefined for a producer,
// state & Watcher for a watcher), so at every committed producer write the
// tracer walks the graph as Quant's `write` and `mark` would:
//
//   write(s): each direct consumer becomes DIRTY (it runs, no validation);
//             if it was not STALE yet, its subscribers are marked.
//   mark(e):  a watcher is woken; a computed that is not STALE becomes STALE
//             with cause e and marks its own subscribers; a STALE computed
//             reached through another edge gets a second cause.
//
// A computed's record closes when the runtime refreshes it (recompute or a
// consumer read); its stale upstream closes with it (a pull validates the
// sources it reads). What is recorded per closed computed: in-degree d, the
// distinct causes k and their read positions, DIRTY, and whether each cause
// changed value in this window (the runtime's recompute event). Records still
// open at the end of a window were never demanded.
//
// Only graph structure and value outcomes are taken from reflex-runtime; its
// own algorithm (scheduling, validation order) is not measured here.

const WATCHER = 1 << 4;

export function createTracer() {
  const nodes = new Set(); // every node ever seen (census)
  const windows = [];
  // Quant's STALE state outlives a window: a node stays STALE until it is
  // demanded, and later marks add causes to it.
  const stale = new Map(); // computed -> record
  const ver = new Map(); // computed -> number of value-changing recomputes
  let win = null;
  let auto = 0;

  const isWatcher = (n) => (n.state & WATCHER) !== 0;
  const isProducer = (n) => n.compute === undefined && !isWatcher(n);
  const v = (n) => ver.get(n) ?? 0;

  function inDegree(n) {
    let d = 0;
    for (let e = n.firstIn; e !== null; e = e.nextIn) d++;
    return d;
  }
  function position(e) {
    let p = 1;
    for (let x = e.to.firstIn; x !== null && x !== e; x = x.nextIn) p++;
    return p;
  }

  function open(label) {
    if (win !== null) close();
    win = { label, writes: 0, marks: 0, woken: new Set(), watcherCauses: new Map(), closed: [] };
  }
  function current() {
    if (win === null) open(`background:${++auto}`);
    return win;
  }

  function cause(e) {
    return { p: position(e), ver: v(e.from) };
  }
  function record(n, dirty, e) {
    const causes = new Map();
    if (e !== null) causes.set(e, cause(e));
    return { node: n, d: inDegree(n), dirty, causes };
  }

  function mark(first, w) {
    const stack = [first];
    while (stack.length > 0) {
      for (let e = stack.pop(); e !== null; e = e.nextOut) {
        const n = e.to;
        nodes.add(n);
        w.marks++;
        if (isWatcher(n)) {
          w.woken.add(n);
          let s = w.watcherCauses.get(n);
          if (s === undefined) w.watcherCauses.set(n, (s = new Set()));
          s.add(e);
          continue;
        }
        const r = stale.get(n);
        if (r === undefined) {
          stale.set(n, record(n, false, e));
          if (n.firstOut !== null) stack.push(n.firstOut);
        } else if (!r.causes.has(e)) r.causes.set(e, cause(e));
      }
    }
  }

  function write(s, changed) {
    nodes.add(s);
    if (!changed) return;
    const w = current();
    w.writes++;
    for (let e = s.firstOut; e !== null; e = e.nextOut) {
      const n = e.to;
      nodes.add(n);
      w.marks++;
      if (isWatcher(n)) {
        w.woken.add(n);
        continue;
      }
      const r = stale.get(n);
      if (r === undefined) {
        stale.set(n, record(n, true, null));
        if (n.firstOut !== null) mark(n.firstOut, w);
      } else r.dirty = true;
    }
  }

  // Close n and the stale computeds it reads (the pull validated them).
  function settle(n, demanded) {
    const w = current();
    const st = [n];
    while (st.length > 0) {
      const x = st.pop();
      const r = stale.get(x);
      if (r === undefined) continue;
      stale.delete(x);
      for (const [e] of r.causes) st.push(e.from);
      for (let e = x.firstIn; e !== null; e = e.nextIn) if (stale.has(e.from)) st.push(e.from);
      r.demanded = demanded;
      r.outcomes = [...r.causes].map(([e, c]) => ({ p: c.p, changed: v(e.from) !== c.ver }));
      w.closed.push(r);
    }
  }

  function recompute(n, changed) {
    nodes.add(n);
    if (changed) ver.set(n, v(n) + 1);
    // Its sources were read during the run, so the pull is complete.
    if (stale.has(n)) settle(n, true);
  }
  function read(n) {
    nodes.add(n);
    if (stale.has(n)) settle(n, true);
  }

  function close() {
    const w = win;
    win = null;
    if (w !== null) windows.push(summarize(w));
  }
  // Forget everything before the measured section (mount).
  function reset() {
    win = null;
    stale.clear();
  }
  // Nodes still STALE at the end were never demanded.
  function pending() {
    return [...stale.values()].map((r) => ({ d: r.d, k: r.causes.size, dirty: r.dirty }));
  }

  // Validation loads Quant would spend on a closed computed, from the record:
  //   base: the ordered walk to the first changed cause, or all d.
  //   cert: with one cause, O(1); otherwise as base.
  function loads(r) {
    if (r.dirty || !r.demanded) return { base: 0, cert: 0 };
    const changed = r.outcomes.filter((o) => o.changed).map((o) => o.p);
    const base = changed.length > 0 ? Math.min(...changed) : r.d;
    const cert = r.causes.size === 1 ? Math.min(base, 2) : base;
    return { base, cert };
  }

  function summarize(w) {
    const computeds = w.closed.map((r) => ({
      d: r.d,
      k: r.causes.size,
      dirty: r.dirty,
      demanded: r.demanded,
      causesChanged: r.outcomes.filter((o) => o.changed).length,
      ...loads(r),
    }));
    const watchers = [...w.woken].map((n) => ({ d: inDegree(n), k: w.watcherCauses.get(n)?.size ?? 0 }));
    return { label: w.label, writes: w.writes, marks: w.marks, computeds, watchers };
  }

  // Static census of everything seen: kinds, in/out degree, height.
  function census() {
    const kind = (n) => (isWatcher(n) ? "watcher" : isProducer(n) ? "producer" : "computed");
    const out = (n) => {
      let c = 0;
      for (let e = n.firstOut; e !== null; e = e.nextOut) c++;
      return c;
    };
    const height = new Map();
    const h = (n) => {
      if (height.has(n)) return height.get(n);
      height.set(n, 0);
      let m = 0;
      for (let e = n.firstIn; e !== null; e = e.nextIn) m = Math.max(m, h(e.from) + 1);
      height.set(n, m);
      return m;
    };
    const live = [...nodes].filter((n) => n.firstIn !== null || n.firstOut !== null);
    // Wide nodes carry a short excerpt of their function, to name them.
    const name = (n) => (typeof n.compute === "function" ? n.compute.toString().replace(/\s+/g, " ").slice(0, 140) : undefined);
    return live.map((n) => {
      const o = out(n);
      const i = inDegree(n);
      return { kind: kind(n), in: i, out: o, height: h(n), ...(o >= 32 || i >= 4 ? { src: name(n) ?? `producer=${String(n.payload).slice(0, 60)}` } : {}) };
    });
  }

  return { hooks: { write, recompute, read }, open, close, reset, pending, windows, census };
}
