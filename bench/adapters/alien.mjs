// alien-signals under the neutral bench API.
import { computed as c, effect as e, endBatch, signal as s, startBatch } from "alien-signals";
export const name = "alien";
export const signal = s;
export const computed = c;
export const readSignal = (node) => node();
export const compute = (node) => node();
export const set = (node, value) => node(value);
export const effect = e;
export const dispose = (stop) => stop();
export function batch(fn) {
  startBatch();
  try {
    return fn();
  } finally {
    endBatch();
  }
}
