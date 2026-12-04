// One leaderboard, written the same way for reflex-quant and alien-signals: a computed reads the
// points of every player, from first place to last. `links` lists the connections the library holds
// for it, in read order, so a connection that was rebuilt is a different object than before.
// Used by standings-lab.ts; checked in Node by scripts/validate-anatomy.mjs.
export interface Board {
  play(player: number, points: number, order: number[]): void;
  /** Depends on every player's points and place, so both libraries must agree on it. */
  total(): number;
  /** Only for a build that keeps its field names. */
  links(): object[];
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => i);
const walk = (first: any) => { const out: object[] = []; for (let e = first; e; e = e.nextDep) out.push(e); return out; };

export function quantBoard(q: any, points: number[]): Board {
  const order = q.signal(ids(points.length)), score = points.map((p) => q.signal(p));
  const table = q.computed(() => { let t = 0; for (const id of q.read(order)) t = (t * 31 + q.read(score[id])) | 0; return t; });
  return {
    play(player, p, next) { q.set(score[player], p); q.set(order, next); },
    total: () => q.peek(table),
    links: () => walk(table.firstDep),
  };
}

export function alienBoard(a: any, points: number[]): Board {
  const order = a.signal(ids(points.length)), score = points.map((p) => a.signal(p));
  let node: any;
  const table = a.computed(() => { node ??= a.getActiveSub(); let t = 0; for (const id of order()) t = (t * 31 + score[id]()) | 0; return t; });
  return {
    play(player, p, next) { score[player](p); order(next); },
    total: () => table(),
    links: () => walk(node.deps),
  };
}

/** Runs a change and says, place by place, whether the player's connection was rebuilt. */
export function rebuilt(b: Board, change: () => void): boolean[] {
  const before = new Set(b.links());
  change();
  b.total();
  return b.links().slice(1).map((e) => !before.has(e));      // the first connection is to `order`
}

/** The player at place `from` moves up to place `to`. */
export function climb(order: number[], from: number, to: number) {
  const next = [...order];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
