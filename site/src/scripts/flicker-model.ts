// The same shopping cart twice: hand-written event listeners, and reflex-quant. `painted` is every
// total that reached the screen. Checked by scripts/validate-anatomy.mjs.
export const unit = (n: number) => (n >= 4 ? 45 : 60);
export interface Cart { set(n: number): void; painted: number[] }

/** One value, its listeners, and a call to each when it changes. */
function source(value: number) {
  const listeners: (() => void)[] = [];
  return {
    get: () => value,
    on: (f: () => void) => void listeners.push(f),
    set(v: number) { if (v === value) return; value = v; for (const f of listeners) f(); },
  };
}
export function listenerCart(n: number): Cart {
  const painted: number[] = [];
  const count = source(n), price = source(unit(n));
  const total = () => void painted.push(count.get() * price.get());
  count.on(total);
  count.on(() => price.set(unit(count.get())));
  price.on(total);
  total();
  return { set: count.set, painted };
}
export function quantCart(q: any, n: number): Cart {
  const painted: number[] = [];
  const count = q.signal(n), price = q.computed(() => unit(q.read(count)));
  const total = q.computed(() => q.read(count) * q.read(price));
  q.effect(() => void painted.push(q.read(total)));
  return { set: (v) => q.set(count, v), painted };
}
