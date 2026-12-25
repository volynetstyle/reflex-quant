// The demand model of L1-L3. It wraps the public API, records what the
// program read and what every run committed, and predicts from that alone
// which computed the open demand must run next. It uses no runtime state, so
// a run the runtime adds, drops or moves shows up as a difference.
//
// Limits: computeds here do not write, dispose or create nodes (D6 and W3
// then need the state of a walk in progress), and the order of different
// watchers is left open, as the contract leaves it.
import * as q from "../../src/index";

interface SignalModel {
  readonly kind: "signal";
  readonly handle: q.Signal<number>;
  version: number;
}
interface ReaderModel {
  readonly kind: "computed" | "effect";
  readonly name: string;
  handle: q.Computed<number> | q.Effect;
  /** Successful reads of the last committed run, in order, at the version seen first. */
  deps: Map<Source, number>;
  /** Reads of a failed run; they wake a watcher (F3) and mean nothing for a computed (F1). */
  attempt: Map<Source, number>;
  state: "new" | "valid" | "failed" | "disposed";
  /** A watcher: left pending by a delivery that failed (D7), until it runs. */
  barred: boolean;
  version: number;
  value: number;
}
export type Source = SignalModel | (ReaderModel & { readonly kind: "computed" });
export type Watcher = ReaderModel & { readonly kind: "effect" };

type Demand =
  /** A read: the runtime must bring `source` up to date, and nothing else. */
  | { readonly kind: "read"; readonly source: Source }
  /** A delivery: any live watcher may be served next. */
  | { readonly kind: "delivery" }
  /** An operation that demands nothing: creation, or a write whose delivery is deferred. */
  | { readonly kind: "none"; readonly why: string };

export class DemandModel {
  /** Every difference between the runtime's runs and the model's. */
  readonly errors: string[] = [];
  /** Names of the bodies that ran, in order. */
  readonly runs: string[] = [];
  private readonly watchers: Watcher[] = [];
  private readonly demands: Demand[] = [];
  private running: ReaderModel | null = null;
  private deferred = 0;

  signal(value: number): SignalModel {
    return { kind: "signal", handle: q.signal(value), version: 0 };
  }

  computed(name: string, body: () => number): Source {
    const c = this.reader("computed", name);
    c.handle = this.under({ kind: "none", why: "computed()" }, () => q.computed(() => this.run(c, body)));
    return c as Source;
  }

  effect(name: string, body: () => void): Watcher {
    const w = this.reader("effect", name) as Watcher;
    this.watchers.push(w);
    try {
      w.handle = this.deliver(() => q.effect(() => void this.run(w, () => (body(), 0))));
    } catch (error) {
      w.state = "disposed";
      throw error;
    }
    return w;
  }

  read(source: Source): number {
    return this.demand(source, () => q.read(source.handle as q.Computed<number>));
  }

  peek(source: Source): number {
    return this.demand(source, () => q.peek(source.handle as q.Computed<number>));
  }

  set(source: SignalModel, value: number): void {
    if (q.peek(source.handle) !== value) source.version++;
    this.deliver(() => q.set(source.handle, value));
  }

  batch(body: () => void): void {
    this.deliver(() =>
      q.batch(() => {
        this.deferred++;
        try {
          body();
        } finally {
          this.deferred--;
        }
      }),
    );
  }

  dispose(w: Watcher): void {
    w.state = "disposed";
    this.under({ kind: "none", why: "dispose()" }, () => q.dispose(w.handle as q.Effect));
  }

  /**
   * After a delivery that raised nothing, no live watcher may owe work, but
   * for those a failed delivery left pending: nothing schedules them (D7).
   */
  checkSettled(): void {
    for (const w of this.owing()) if (!w.barred) this.errors.push(`${w.name} still owes work after its delivery`);
  }

  private owing(): Watcher[] {
    return this.watchers.filter((w) => w.state === "valid" && (this.nextOf(w).length !== 0 || changed(w.deps)));
  }

  private reader(kind: ReaderModel["kind"], name: string): ReaderModel {
    return { kind, name, handle: null as never, deps: new Map(), attempt: new Map(), state: "new", barred: false, version: 0, value: NaN };
  }

  private under<T>(demand: Demand, action: () => T): T {
    this.demands.push(demand);
    try {
      return action();
    } finally {
      this.demands.pop();
    }
  }

  private deliver<T>(action: () => T): T {
    if (this.deferred !== 0 || this.running !== null) return this.under({ kind: "none", why: "deferred delivery" }, action);
    try {
      return this.under({ kind: "delivery" }, action);
    } catch (error) {
      for (const w of this.owing()) w.barred = true;
      throw error;
    }
  }

  private demand(source: Source, action: () => number): number {
    const value = this.under({ kind: "read", source }, action);
    const [next] = nextRuns(source);
    if (next !== undefined) this.errors.push(`a demand was answered while ${next.name} still had to run`);
    if (this.running !== null && !this.running.attempt.has(source)) this.running.attempt.set(source, source.version);
    return value;
  }

  /** The computeds this watcher's validation may run next; none when it is done. */
  private nextOf(w: Watcher): ReaderModel[] {
    for (const deps of w.state === "failed" ? [w.deps, w.attempt] : [w.deps])
      for (const source of deps.keys()) {
        const next = nextRuns(source);
        if (next.length !== 0) return next;
      }
    return [];
  }

  private admit(n: ReaderModel): void {
    const demand = this.demands.at(-1);
    const wrong = (reason: string) => this.errors.push(`${n.name} ran ${reason}`);
    if (n.state === "disposed") wrong("after its disposal");
    else if (demand === undefined || demand.kind === "none") wrong(`under ${demand?.why ?? "no operation"}, which demands nothing`);
    else if (demand.kind === "read") {
      const next = nextRuns(demand.source);
      if (!next.includes(n)) wrong(`where the demand needed ${next[0]?.name ?? "nothing"}`);
    } else if (n.kind === "computed") {
      if (!this.watchers.some((w) => w.state !== "disposed" && this.nextOf(w).includes(n))) wrong("where no live watcher needed it next");
    } else {
      if (n.state === "valid" && !changed(n.deps)) wrong("though nothing it read had changed");
      if (n.state === "valid" && this.nextOf(n as Watcher).length !== 0) wrong("before its sources were validated");
    }
  }

  private run(n: ReaderModel, body: () => number): number {
    this.admit(n);
    this.runs.push(n.name);
    n.barred = false;
    const outer = this.running;
    const attempt = (n.attempt = new Map());
    this.running = n;
    try {
      const value = body();
      if (n.state === "new" || !Object.is(value, n.value)) n.version++;
      n.value = value;
      n.deps = attempt;
      if (n.state !== "disposed") n.state = "valid";
      return value;
    } catch (error) {
      if (n.state !== "disposed") n.state = "failed";
      throw error;
    } finally {
      this.running = outer;
    }
  }
}

const changed = (deps: Map<Source, number>): boolean => {
  for (const [source, seen] of deps) if (source.version !== seen) return true;
  return false;
};

/**
 * The run a demand on `n` needs next, or null when its committed result
 * stands. A computed that never ran or failed runs itself (F1). Otherwise the
 * first source in read order that does not resolve unchanged decides (D1).
 *
 * `written` is the one choice the contract leaves open (research/REPORT.md,
 * "Demand"): whether a written signal makes its reader owe the run at once,
 * so that the sources read before it are not validated first.
 */
function nextRun(n: ReaderModel, written: boolean, settled = new Set<ReaderModel>()): ReaderModel | null {
  if (settled.has(n) || n.state === "disposed") return null;
  if (n.state !== "valid") return n;
  if (written) for (const [source, seen] of n.deps) if (source.kind === "signal" && source.version !== seen) return n;
  for (const [source, seen] of n.deps) {
    if (source.kind !== "signal") {
      const next = nextRun(source, written, settled);
      if (next !== null) return next;
    }
    if (source.version !== seen) return n;
  }
  settled.add(n);
  return null;
}

/** The runs a demand on `source` may start with: one, unless `written` matters. */
function nextRuns(source: Source): ReaderModel[] {
  if (source.kind === "signal") return [];
  return [nextRun(source, false), nextRun(source, true)].filter((n) => n !== null);
}
