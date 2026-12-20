// Callable handles (src/index.ts): a surface over the core API. Each test
// states which core fact a callable operation exposes; the layer adds no
// reactive state, and its handles reach the same graph as core's.
import { describe, expect, it } from "vitest";
import * as core from "../../src/core";
import {
  batch,
  compute,
  computed,
  dispose,
  effect,
  get,
  peek,
  read,
  readSignal,
  set,
  signal,
  typeOf,
  untracked,
  update,
} from "../../src/index";
import { nodeOf } from "../../src/handle";
import type { Node } from "../../src/graph";
import { checkGraph } from "../support/graph";
import { dev } from "../support/mode";

const node = (handle: unknown): Node => nodeOf(handle);
const sources = (target: Node): Node[] => {
  const out: Node[] = [];
  for (let e = target.firstDep; e !== null; e = e.nextDep) out.push(e.from);
  return out;
};

describe("calling a handle reads it", () => {
  it("a signal handle is a function that returns its value and is tracked", () => {
    const a = signal(1);
    const b = signal(10);
    const sum = computed(() => a() + b());

    expect(typeof a).toBe("function");
    expect(sum()).toBe(11);
    expect(sources(node(sum))).toEqual([node(a), node(b)]);
    set(a, 2);
    expect(sum()).toBe(12);
    checkGraph([node(a), node(b), node(sum)]);
  });

  it("a computed handle brings the computed up to date, as compute does", () => {
    const a = signal(1);
    let runs = 0;
    const doubled = computed(() => (runs++, a() * 2));
    const outer = computed(() => doubled() + 1);

    expect(runs).toBe(0);
    expect(outer()).toBe(3);
    set(a, 5);
    expect(outer()).toBe(11);
    expect(runs).toBe(2);
    expect(sources(node(outer))).toEqual([node(doubled)]);
  });

  it("an effect tracks handle calls, and dispose stops it", () => {
    const a = signal(1);
    const seen: number[] = [];
    const e = effect(() => void seen.push(a()));

    batch(() => {
      set(a, 2);
      set(a, 3);
    });
    dispose(e);
    set(a, 4);
    expect(seen).toEqual([1, 3]);
  });

  it("untracked and peek read without a dependency", () => {
    const a = signal(1);
    const b = signal(2);
    const c = computed(() => a() + untracked(() => b()) + peek(b));

    expect(c()).toBe(5);
    expect(sources(node(c))).toEqual([node(a)]);
  });

  it("a handle can be the computation of a computed", () => {
    const a = signal(3);
    const same = computed(a);

    expect(same()).toBe(3);
    set(a, 4);
    expect(same()).toBe(4);
  });
});

describe("function operations take callable handles", () => {
  it("read, get, readSignal and compute equal the call", () => {
    const a = signal(2);
    const c = computed(() => a() * 3);

    expect([read(a), get(a), readSignal(a), read(c), compute(c)]).toEqual([2, 2, 2, 6, 6]);
  });

  it("update writes fn(current), untracked", () => {
    const a = signal(1);
    const other = signal(10);
    const c = computed(() => (update(a, (v) => v + other()), 0));

    c();
    expect(a()).toBe(11);
    expect(sources(node(c))).toEqual([]);
  });

  it("typeOf identifies handles; dispose detaches a computed", () => {
    const a = signal(1);
    const c = computed(() => a());
    const e = effect(() => {});

    expect([typeOf(a), typeOf(c), typeOf(e)]).toEqual(["signal", "computed", "effect"]);
    c();
    dispose(c);
    expect(sources(node(c))).toEqual([]);
    checkGraph([node(a), node(c)]);
    dispose(e);
  });

  it.runIf(dev)("readSignal rejects a computed in development", () => {
    const c = computed(() => 1);
    expect(() => readSignal(c as never)).toThrow(TypeError);
  });
});

describe("one graph with core", () => {
  it("a handle's node is a core node, and core consumers track it", () => {
    const a = signal(1);
    const viaCore = core.computed(() => core.readSignal(nodeOf(a)) * 2);
    const viaHandle = computed(() => core.compute(viaCore) + 1);

    expect(viaHandle()).toBe(3);
    set(a, 5);
    expect(viaHandle()).toBe(11);
    expect(sources(viaCore as unknown as Node)).toEqual([node(a)]);
  });
});

describe("construction through the main entry (W6)", () => {
  it("effect() returns after the first run, also inside another effect", () => {
    const x = signal(0);
    const log: string[] = [];
    const outer = effect(() => {
      log.push("outer");
      const child = effect(() => void log.push(`child ${x()}`));
      log.push(`created ${typeOf(child)}`);
      set(x, 1);
      log.push("outer end");
    });
    expect(log).toEqual(["outer", "child 0", "created effect", "outer end", "child 1"]);
    dispose(outer);
  });
});
