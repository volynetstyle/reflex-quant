// The executable spec with four documented changes (D1, D2, D6, D7), so that every
// difference between quant and the spec can be attributed:
//
//  D1  computed validation is existential: the first changed committed
//      source proves the computed must execute (MODEL §4 "Quantifiers"),
//      where the spec validates the whole frontier;
//  D2  a computed whose last evaluation failed executes on its next demand
//      without validating its old frontier first (SEMANTIC_CONTRACT C3:
//      "its next demand executes the callback exactly once");
//  D6  in-pass invalidation (SPEC P5): a relation keeps the version of its
//      source's first observation in an execution, and the execution is
//      validated as of its start. The spec's track() refreshes the version
//      on every reread, and its validation cache stamps the revision after
//      the execution, so a change the execution makes itself is never seen.
//      The program language has no write inside a computation, so no corpus
//      program can tell D6 apart; test/contract/semantics.test.ts (P5, F1) executes
//      the invariant through the public API.
//  D7  what a failure rests on: a failed run rests on the sources it had read
//      and on a read that threw; if it had read nothing, on the sources of the
//      last run that went well. The spec keeps the whole committed frontier as
//      well, and drops a read that threw.
//
// Everything else is inherited unchanged from SpecRuntime.
import { SpecRuntime, type SpecComputed } from "../../reference/reflex/test/differential/internal/machine/spec-runtime";
import { SpecMachine } from "../../reference/reflex/test/differential/internal/machine/SpecMachine";

type Internals = {
  validationCache: boolean;
  revision: number;
  collector: Map<unknown, number> | undefined;
  withCollector<T>(collector: Map<unknown, number> | undefined, fn: () => T): T;
  markRetry(node: Resting, partial?: Map<unknown, number>): void;
  retrySnapshot(committed: Map<unknown, number>, partial?: Map<unknown, number>): Map<unknown, number>;
};
/** A computed or a watcher: what it has committed, and what its last failure rests on. */
type Resting = { dependencies: Map<unknown, number>; retryDependencies: Map<unknown, number> | undefined };

const failed = new WeakSet<object>();

export class ContractSpecRuntime extends SpecRuntime {
  /** D7: per attempt in progress, the sources whose read threw. */
  private readonly missed = new WeakMap<Map<unknown, number>, Set<unknown>>();
  /** D7: the sources a validation had asked when it was interrupted, the last one threw. */
  private asked = new Map<unknown, number>();

  constructor(
    private readonly d1 = true,
    private readonly d2 = true,
    private readonly d6 = true,
    d7 = true,
  ) {
    super();
    const self = this as unknown as Record<string, unknown>;
    if (d7) this.restOnEvidence();
    if (d6) {
      const internals = this as unknown as Internals;
      self.track = (node: { version: number }) => {
        const collector = internals.collector;
        if (collector !== undefined && !collector.has(node)) collector.set(node, node.version);
      };
    }
    self.dependenciesChanged = (deps: Map<SpecComputed<unknown> | { kind: "producer"; version: number }, number>) =>
      this.changed(deps);
    self.stabilize = (node: SpecComputed<unknown>) => this.stabilizeContract(node);
  }

  /** D7: the ground of a failure takes the place of the spec's retry evidence. */
  private restOnEvidence(): void {
    const self = this as unknown as Internals;
    const readComputed = this.readComputed.bind(this);
    this.readComputed = (node) => {
      const attempt = self.collector;
      try {
        return readComputed(node);
      } catch (error) {
        if (attempt !== undefined) {
          const missed = this.missed.get(attempt) ?? new Set();
          this.missed.set(attempt, missed.add(node));
        }
        throw error;
      }
    };
    const none = new Map<unknown, number>();
    // `partial` is absent for a cleanup that threw: its watcher rests on what it has committed.
    self.markRetry = (node, partial) => {
      const ground = new Map(partial);
      for (const source of (partial && this.missed.get(partial)) ?? []) ground.set(source, 0);
      node.retryDependencies = self.retrySnapshot(ground.size === 0 ? node.dependencies : none, ground);
    };
  }

  private changed(deps: Map<{ kind: string; version: number }, number>): boolean {
    let changed = false;
    const asked = new Map<unknown, number>();
    for (const [dependency, observed] of deps) {
      asked.set(dependency, observed);
      if (dependency.kind === "computed") {
        try {
          (this as unknown as { stabilize(n: unknown): void }).stabilize(dependency);
        } catch (error) {
          this.asked = asked;
          throw error;
        }
      }
      if (dependency.version !== observed) {
        if (this.d1) return true;
        changed = true;
      }
    }
    return changed;
  }

  private stabilizeContract<T>(node: SpecComputed<T>): void {
    const self = this as unknown as Internals;
    const mustExecute = this.d2 && failed.has(node);
    if (!mustExecute && self.validationCache && node.initialized && node.validatedAt === self.revision) return;
    if (!mustExecute && node.initialized) {
      let changed: boolean;
      try {
        changed = this.changed(node.dependencies as never);
      } catch (error) {
        // An interrupted validation rests on the sources it had asked.
        self.markRetry(node as never, this.asked);
        throw error;
      }
      if (!changed) {
        node.validatedAt = self.revision;
        node.retryDependencies = undefined;
        return;
      }
    }
    const next = new Map<unknown, number>();
    // D6: the execution is validated as of its start, so a change it makes
    // itself (after observing the source) is seen by the next demand.
    const start = self.revision;
    try {
      const value = self.withCollector(next, node.compute);
      if (!node.initialized || !Object.is(node.value, value)) {
        node.value = value;
        node.version += 1;
      }
      node.dependencies = next as never;
      node.retryDependencies = undefined;
      node.initialized = true;
      node.validatedAt = this.d6 ? start : self.revision;
      failed.delete(node);
    } catch (error) {
      self.markRetry(node as never, next);
      failed.add(node);
      throw error;
    }
  }
}

export class ContractSpecMachine extends SpecMachine {
  constructor() {
    super(new ContractSpecRuntime());
  }
}
