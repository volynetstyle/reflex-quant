// Quant's public handles are already nodes. The get fallback lets the same
// adapter build a historical main revision that predates the split read API.
import * as quant from "../../src/index.ts";

export const name = "quant";
export const { batch, computed, dispose, effect, set, signal } = quant;
export const readSignal = quant.readSignal ?? quant.get;
export const compute = quant.compute ?? quant.get;
