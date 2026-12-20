// Quant's core handles are the nodes (reflex-quant/core). The get fallback
// lets the same adapter build a historical main revision that predates the
// split read API; bench/build.mjs resolves core to such a revision's
// src/index.ts, which was the core API before callable handles.
import * as quant from "../../src/core.ts";

export const name = "quant";
export const { batch, computed, dispose, effect, set, signal } = quant;
export const readSignal = quant.readSignal ?? quant.get;
export const compute = quant.compute ?? quant.get;
