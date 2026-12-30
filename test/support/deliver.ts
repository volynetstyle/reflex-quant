import { Flag } from "../../src/graph";
// One delivery on demand, for watchers that no push schedules (not AUTO).
import type { Node } from "../../src/graph";
import { flush, wake } from "../../src/host";

/**
 * Deliver `w` the way the host does: through the queue and the drain. AUTO only
 * gets it into the queue. Precondition: nothing is being delivered.
 */
export function run(w: Node): void {
  const auto = w.flags & Flag.Auto;

  w.flags |= Flag.Auto;
  wake(w);

  if (auto === 0) w.flags &= ~Flag.Auto;
  flush();
}
