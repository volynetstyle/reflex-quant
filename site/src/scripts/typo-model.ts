// A price typed by hand, parsed by one computed, multiplied by another and shown by an effect.
// The same program on reflex-quant and alien-signals; checked by scripts/validate-anatomy.mjs.
export interface Form { type(text: string): string | null; shown(): string }
export interface Lib { signal(v: string): any; computed(fn: () => any): any; effect(fn: () => void): any; read(x: any): any; set(x: any, v: any): void }

export const quantLib = (q: any): Lib => ({ signal: q.signal, computed: q.computed, effect: q.effect, read: q.read, set: q.set });
export const alienLib = (a: any): Lib => ({ signal: a.signal, computed: a.computed, effect: a.effect, read: (x) => x(), set: (x, v) => x(v) });

export function form(lib: Lib, start: string): Form {
  let screen = "";
  const text = lib.signal(start);
  const price = lib.computed(() => {
    const n = Number(lib.read(text));
    if (Number.isNaN(n)) throw new Error("not a number");
    return n;
  });
  const total = lib.computed(() => lib.read(price) * 3);
  lib.effect(() => { screen = `€${lib.read(total)}`; });
  return {
    /** The error the write threw, if any. An app would log it and go on. */
    type(v) { try { lib.set(text, v); return null; } catch (e) { return (e as Error).message; } },
    shown: () => screen,
  };
}
