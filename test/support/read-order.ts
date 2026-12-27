// A runtime with nothing but the contract in it: no flags, marks, queue or
// certificate. A computed keeps its value and the versions its last committed
// run observed (D6). A demand resolves those sources one at a time in read
// order; the first one that changed makes it run, and one that throws before
// that is the answer (D1, D8). So whatever a kernel happens to know about a
// later source has nowhere to enter here.
//
// Not modelled: watchers and batches (test/support/demand.ts has them), and a
// demand on an evaluation in progress (C1).

interface SignalNode {
  readonly fn: null;
  value: number;
  version: number;
}
interface ComputedNode {
  readonly fn: () => number;
  value: number | undefined;
  version: number;
  deps: Map<OrderNode, number>;
  state: "new" | "valid" | "failed";
  disposed: boolean;
}
export type OrderNode = SignalNode | ComputedNode;

/** What a program needs of a runtime; the public API is the other instance. */
export interface Api<S extends N, N> {
  signal(value: number): S;
  computed(fn: () => number): N;
  read(node: N): number;
  peek(node: N): number;
  set(source: S, value: number): void;
  dispose(node: N): void;
}

export function readOrder(): Api<SignalNode, OrderNode> {
  let reader: Map<OrderNode, number> | null = null;

  const under = <T>(next: typeof reader, action: () => T): T => {
    const outer = reader;
    reader = next;
    try {
      return action();
    } finally {
      reader = outer;
    }
  };
  const run = (n: ComputedNode): void => {
    const deps = new Map<OrderNode, number>();
    let value: number;
    try {
      value = under(deps, n.fn);
    } catch (error) {
      // F1: nothing is committed, and the next demand runs it again.
      if (!n.disposed) n.state = "failed";
      throw error;
    }
    if (n.state === "new" || !Object.is(value, n.value)) n.version++;
    n.value = value;
    n.deps = deps;
    n.state = "valid";
  };
  const resolve = (n: OrderNode): void => {
    if (n.fn === null || n.disposed) return;
    if (n.state !== "valid") return run(n);
    for (const [source, seen] of n.deps) {
      resolve(source);
      // W3: a source's run may have disposed n; then n never runs again.
      if (source.version !== seen) return n.disposed ? undefined : run(n);
    }
  };
  const read = (n: OrderNode): number => {
    resolve(n);
    // F2: only a read that returned is an observation.
    if (reader !== null && !reader.has(n)) reader.set(n, n.version);
    return n.value as number;
  };

  return {
    signal: (value) => ({ fn: null, value, version: 0 }),
    computed: (fn) => ({ fn, value: undefined, version: 0, deps: new Map(), state: "new", disposed: false }),
    read,
    peek: (n) => under(null, () => read(n)),
    set(s, value) {
      if (Object.is(s.value, value)) return;
      s.value = value;
      s.version++;
    },
    dispose(n) {
      if (n.fn !== null) n.disposed = true;
    },
  };
}
