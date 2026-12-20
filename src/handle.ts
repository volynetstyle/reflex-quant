// A callable handle (src/index.ts): a function that reads its core node,
// holding the node in one symbol-keyed property. The node is unchanged, and
// neither core nor the kernel ever sees a handle. Measured cost
// (research/callable-handles, selfprop): about 2x a signal's memory and
// 1.65-1.80x signal creation; reads 1.05-1.22x.
export const NODE: unique symbol = Symbol("quant.node");

export interface Handle {
  (): unknown;
  [NODE]: unknown;
}

/** The core node behind a handle, typed for whichever core operation takes it. */
export const nodeOf = (handle: unknown): never =>
  (handle as Handle)[NODE] as never;
