// Mechanism ablation: remove one mechanism of the quant runtime at a time and
// record which tests fail. A mechanism no test needs is a candidate for
// deletion; the failing test is its smallest known counterexample.
//
//   node research/mutants.mjs [id ...]      results -> research/mutants.json
//   node research/mutants.mjs --part 1/4 --out <file.json>
//        one of four parts of the list; the parts together, in order, are it
//   node research/mutants.mjs --validation [--mode production]
//        requires each validation mutant to fail its named public witness
//   node research/mutants.mjs --emulate-reflex
//        builds quant with Reflex's failure choices (D3, D4, D5) and prints
//        the directory, for QUANT_SRC=<dir> (test/tools/attribution.test.ts)
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cache = path.join(root, ".cache/mutants");
const K = "kernel.ts";
const T = "kernel.ts";
const H = "host.ts";
const I = "index.ts";
const G = "graph.ts";

// Causal certificate (Node.witness with witness.to === node): the edge whose mark alone made a node
// STALE. Ablations below remove one condition that keeps it a proof; the
// additive mutants here build a push-side use of it (retract, confirm) that
// is missing one condition, so the pins in test/witness/evidence-lifetime.test.ts
// stay the gate for any future one.
const commit = "cutDeps(n, next.prevDep);\n  if (compare(value, n.value) === false) {\n    n.value = value;\n    bump(n);\n  }\n}";
/** A node proved unchanged (clean walk or cutoff) clears the STALE it alone caused below. */
const retract = (cond) => [
  [K, "        if (__DEV__) n.flags &= ~Flag.Checking;\n      }",
    "        if (__DEV__) n.flags &= ~Flag.Checking;\n        if ((n.flags & Flag.Pending) === 0 && n.firstSub !== null) retract(n.firstSub);\n      }"],
  [K, commit, `${commit.slice(0, -2)} else if ((n.flags & (Flag.Pending | Flag.Watch)) === 0 && n.firstSub !== null) retract(n.firstSub);
}
function retract(first: Edge): void {
  const base = top;
  let e: Edge | null = first;
  for (;;) {
    while (e !== null) {
      const m: Node = e.to;
      const f = m.flags;
      if ((f & Flag.Stale) !== 0 && ${cond} && (f & (Flag.Watch | Flag.Dirty | Flag.Unverified | Flag.Busy | Flag.Uncertified)) === 0) {
        m.flags = f & ~Flag.Stale;
        const subs = m.firstSub;
        if (subs !== null) {
          const next = e.nextSub;
          if (next !== null) stack[top++] = next;
          e = subs;
          continue;
        }
      }
      e = e.nextSub;
    }
    if (top === base) return;
    e = stack[--top] as Edge;
    stack[top] = null;
  }
}`],
];
/** A changed node turns the subscribers it alone made STALE DIRTY: a durable obligation. */
const confirmAsDirty = [K, commit, `${commit.slice(0, -4)}    if ((n.flags & (Flag.Pending | Flag.Watch)) === 0) {
      for (let e = n.firstSub; e !== null; e = e.nextSub) {
        const m = e.to;
        const f = m.flags;
        if ((f & Flag.Stale) !== 0 && m.witness === e && (f & (Flag.Watch | Flag.Dirty | Flag.Unverified | Flag.Busy | Flag.Uncertified)) === 0) m.flags = f | Flag.Dirty;
      }
    }
  }
}`];

/** id, mechanism removed, then [file, find, replace] edits (each find unique). */
export const mutants = [
  ["retract-foreign-cause", "evidence lifetime: a retract clears only the STALE its proof covers; a mark during the walk is a new cause (P5, D6)",
    ...retract("(e.ver & Seen.Version) === e.from.ver")],
  ["retract-same-cause-moved", "evidence lifetime: a retract needs an observation of the cause's current version, not only the cause's identity (P1)",
    ...retract("m.witness === e")],
  ["confirm-as-dirty", "evidence lifetime: push-time evidence of a change stays evidence, never a durable DIRTY that skips D1 order",
    confirmAsDirty],
  ["busy-write-keeps-cause", "causal certificate: a direct write to a running computed is an obligation of its own (P5), so no certificate survives it",
    [K, "            ? f | Flag.Unproved\n", "            ? f | ((f & Flag.Busy) !== 0 ? Flag.Stale : Flag.Unproved)\n"]],
  ["second-cause-keeps-certificate", "causal certificate: a mark through a second edge leaves no single cause",
    [K, "          if (n.witness !== e) n.flags = f | Flag.Uncertified;\n", ""]],
  ["exit-ignores-mark", "causal certificate: a cause resolved unchanged ends a validation only if the resolution marked nothing on the node (P5)",
    [K, "    (n.flags & (Flag.Pending | Flag.Uncertified)) === 0\n  ) {", "    (n.flags & Flag.Uncertified) === 0\n  ) {"]],
  ["exit-keeps-old-cause", "causal certificate: a walk without one does not end at a cause edge left from an earlier mark (D8)",
    [K, "  if (w !== null && w.to === n) n.witness = null;\n  const flags", "  const flags"]],
  ["cause-displaces-slot", "witness: a first mark leaves an indexing reader's slot in place (tracking needs it; the cause is an optimization)",
    [K, "            (f & Flag.Unverified) === 0 &&\n            (w === null || w.to === n)\n", "            (f & Flag.Unverified) === 0\n"]],
  ["start-takes-slot", "witness: only an inward edge certifies a validation start; a slot is another reader's",
    [K, "    w !== null &&\n    w.to === n &&\n", "    w !== null &&\n"]],
  ["settled-cause-unversioned", "causal certificate: a settled cause ends a validation only at its observed version (P1)",
    [K, "    if (!settled(w)) return w;", "    if ((w.from.flags & Flag.Pending) !== 0) return w;"]],
  ["interrupted-mark-keeps-cause", "causal certificate: a mark of an interrupted node is not its only open question (D8)",
    [K, "            (f & Flag.Unverified) === 0 &&\n", ""]],
  ["unlink-keeps-cause", "causal certificate: an unlinked edge takes its cause along, so a cause is always a dependency (T1, D1)",
    [G, "  if (e.to.witness === e) e.to.witness = null;\n", ""]],
  ["claim-keeps-cause", "witness: a slot displaces a cause for good; giving it back would make it some source's slot",
    [K, "  if (cell !== null && cell.from === s) stack[top++] = cell;", "  if (cell !== null) stack[top++] = cell;"]],
  ["direct-dirty-running", "a running direct subscriber is left to versions (no DIRTY)",
    [K, "Flag.Dirty | Flag.Woken : Flag.Stale);\n", "Flag.Dirty | Flag.Woken : Flag.Stale | Flag.Dirty);\n"],
    [K, "            ? f | Flag.Unproved\n", "            ? f | ((f & Flag.Busy) !== 0 ? Flag.Stale | Flag.Dirty : Flag.Unproved)\n"]],
  ["no-direct-dirty", "O2: a write that is the only cause marks the computed DIRTY, and the walk is skipped (optimization)",
    [K, "          ? f | Flag.Written\n", "          ? f | Flag.Unproved\n"]],
  ["write-beside-mark", "D1: beside a marked source a write does not decide; the read order does",
    [K, "        (f & (Flag.Pending | Flag.Busy)) === 0\n", "        (f & ((Flag.Pending & ~Flag.Stale) | Flag.Busy)) === 0\n"]],
  ["mark-beside-write", "D1: a marked source takes back the DIRTY of a write that came first",
    [K, "          n.flags = f & ~Flag.Dirty;\n", ""]],
  ["write-after-interrupt", "D1, D8: behind an interrupted validation a write does not decide",
    [K, "        (f & (Flag.Pending | Flag.Busy)) === 0\n", "        (f & ((Flag.Pending & ~Flag.Unverified) | Flag.Busy)) === 0\n"]],
  ["write-in-interrupt", "D1, D8: a write during a validation that is then interrupted owes no run",
    [K, "    (flags & Flag.ByWrite) === Flag.Dirty\n", "    (flags & Flag.Dirty) !== 0\n"]],
  ["failure-as-write", "F1, D2: a run a failure owes is not taken back by a later mark, as a write's DIRTY is",
    [K, "  if ((n.flags & Flag.Watch) === 0) n.flags &= ~Flag.Uncertified;\n", ""]],
  ["no-woken", "WOKEN: a watcher woken by signals only skips the vacuous validation (optimization)",
    [K, "Flag.Dirty | Flag.Woken : Flag.Stale);\n", "Flag.Dirty | Flag.Stale : Flag.Stale);\n"]],
  ["woken-when-running", "a running watcher gets STALE (versions decide), not WOKEN|DIRTY",
    [K, "        f | ((f & Flag.Busy) === 0 ? Flag.Dirty", "        f | (n.fn !== null ? Flag.Dirty"]],
  ["no-fresh-source", "a source without subscribers is absent before any scan (optimization)",
    [T, "  if (first === null || alien(first, c)) return attach(c, s, last, next);", "  if (first !== null && alien(first, c)) return attach(c, s, last, next);"]],
  ["no-source-absence", "LOG 49: a source whose at most two subscribers are other readers is absent before any scan (optimization)",
    [T, "  if (first === null || alien(first, c)) return attach(c, s, last, next);", "  if (first === null) return attach(c, s, last, next);"]],
  ["no-suffix-scan", "O1: bounded scan of the unread suffix before indexing (optimization)",
    [T, "    while (e !== null && e.from !== s && --budget !== 0) e = e.nextDep;\n    if (e !== null && e.from === s) {", "    while (e !== null && e.from !== s && --budget !== 0) e = e.nextDep;\n    if (false) {"]],
  ["no-defer", "LOG 47: an edge a read skips twice goes to the end of the list (optimization)",
    [T, "  if (next.ver === Seen.Skipped) {\n    skipDep(c, last, next, e);\n    cursor = e.nextDep;\n    return;\n  }\n", ""]],
  ["no-skip-marker", "LOG 50: an edge a read skips once stays; only a second skip defers it (optimization)",
    [T, "  if (next.ver === Seen.Skipped) {\n    skipDep(c, last, next, e);", "  {\n    skipDep(c, last, next, e);"]],
  ["no-tail-scan", "LOG 47: bounded scan of the unread suffix from its end (optimization)",
    [T, "    if (e.from === s) {\n      if (__STATS__) stats.tails++;", "    if (false) {\n      if (__STATS__) stats.tails++;"]],
  ["no-absence-proof", "O1: a completely scanned reader list proves absence before the subscribers are asked (optimization)",
    [T, "  if (e === null && p === null) return attach(c, s, last, next);\n", ""]],
  ["no-skipped-accept", "SKIPPED lemma: an exact pair tagged SKIPPED is taken without marking the suffix (optimization)",
    [T, "    if (found.ver === Seen.Skipped) {", "    if (false) {"]],
  ["accept-any-found", "SKIPPED lemma: only the SKIPPED tag proves a found pair unread (a repeat must not move)",
    [T, "    if (found.ver === Seen.Skipped) {", "    if (true) {"]],
  ["index-always", "LOG 28: a pair found as the source's first subscriber marks the pass instead of indexing it (optimization)",
    [T, "  if (e !== first) return index(c, next);", "  return index(c, next);"]],
  ["no-mark", "LOG 28: a marked pass sets UNREAD on its unread suffix",
    [T, "    if (__STATS__) stats.indexed++;\n    u.ver = Seen.Unread;", "    if (__STATS__) stats.indexed++;"]],
  ["no-displaced", "save/restore of an enclosing run's slot cells",
    [K, "  if (cell !== null && cell.from === s) stack[top++] = cell;", ""]],
  ["mark-again", "S3: a failed run's marks hold for the next one, so failing early again does not walk the list",
    [T, "    u !== null && u.ver !== Seen.Unread;\n", "    u !== null;\n"]],
  ["no-unread", "UNREAD marking of the suffix while indexing",
    [K, "    if (unread) e.ver = Seen.Unread;\n", ""]],
  ["validate-tentative", "tentative edges excluded from watcher validation",
    [K, "        (s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0 ||\n        e.ver <= Seen.Tentative", "        (s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0"]],
  ["keep-tentative", "removal of earlier failed runs' unread edges",
    [K, "    if (e.ver < Seen.Expired) drop(n, e);\n    else e.ver |= Seen.New;", "    if (e.ver >= Seen.Expired) e.ver |= Seen.New;"]],
  ["cut-on-failure", "committed edges kept after a failure (wake set)",
    [K, "  let end: Edge | null = null;\n", "  cutDeps(n, last);\n  let end: Edge | null = null;\n"]],
  ["fell-unchecked", "P4: a delivery after a failed run validates, also when only signals woke it",
    [H, "  if ((flags & (Flag.Stale | Flag.Fell)) !== 0) {", "  if ((flags & Flag.Stale) !== 0) {"]],
  ["fell-kept", "FELL: a success ends it, so a later wake by signals alone skips the vacuous validation (optimization)",
    [K, "  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare | Flag.Held);", "  n.flags = f & ~(Flag.Busy | Flag.Bare | Flag.Held);"]],
  ["tentative-refreshed", "F1, F3: a tentative edge a later failed run reads again stays tentative",
    [K, "    else e.ver |= Seen.New;\n", ""]],
  ["clear-after", "STALE cleared before the run, so pushes during it survive",
    [K, "n.flags = (due & ~Flag.PendingMarked) | Flag.Busy;", "n.flags = (due & ~(Flag.PendingMarked & ~Flag.Stale)) | Flag.Busy;"],
    [K, "  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare | Flag.Held);", "  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare | Flag.Held | Flag.Stale);"]],
  ["validation-stale", "D8: retaining STALE after interruption blocks the next causal push",
    [K, "      : (flags & ~Flag.Dirty) | Flag.Unverified;", "      : (flags & ~Flag.Dirty) | Flag.Stale;"]],
  ["validation-dirty", "D8: fabricating DIRTY after interruption loses cutoff",
    [K, "      : (flags & ~Flag.Dirty) | Flag.Unverified;", "      : (flags & ~Flag.Uncertified) | Flag.Dirty;"]],
  ["validation-clean", "D8: clearing interrupted validation skips the next demand",
    [K, "      : (flags & ~Flag.Dirty) | Flag.Unverified;", "      : flags & ~Flag.Dirty;"]],
  ["no-check-restart", "P4: a fresh STALE mark requires validation before lifecycle",
    [K, "    if ((flags & Flag.Stale) === 0) return flags;\n    w.flags = flags & ~Flag.Stale;", "    return flags;"]],
  ["no-attachment-handoff", "P5: a new observer receives the invalidation that preceded its edge",
    [K, "  if ((s.flags & Flag.Stale) !== 0) mark(e);\n", ""]],
  ["no-version-expiry", "P1/P5: an observation survives its producer's version wrap",
    [K, "  if (version === 0) expire(n);\n", ""]],
  ["wake-guard", "the kernel wakes a watcher only when it is neither STALE nor WOKEN (re-delivery after a failed validation)",
    [K, "Flag.Dirty | Flag.Woken : Flag.Stale);\n      wake(n);", "Flag.Dirty | Flag.Woken : Flag.Stale);\n      if ((f & (Flag.Stale | Flag.Woken)) === 0) wake(n);"],
    [K, "      if ((f & Flag.Watch) !== 0) {\n        n.flags = f | Flag.Stale;\n        wake(n);", "      if ((f & Flag.Watch) !== 0) {\n        n.flags = f | Flag.Stale;\n        if ((f & (Flag.Stale | Flag.Woken)) === 0) wake(n);"]],
  ["no-retry", "a watcher whose validation threw stays runnable by a plain run (V1)",
    [H, "      w.flags |= Flag.Stale;\n      throw error;", "      throw error;"]],
  ["idle-after-failure", "a failed watcher keeps its execution obligation (R2)",
    [K, "(n.fn !== null ? Flag.Dirty | Flag.Fell : 0);", "(n.fn !== null && (f & Flag.Watch) === 0 ? Flag.Dirty | Flag.Fell : 0);"]],
  ["existential-watcher", "watcher validation covers every committed source (V3)",
    [K, "    let e = w.firstDep;", "    if ((flags & Flag.Dirty) !== 0) return flags;\n    let e = w.firstDep;"],
    [K, "        w.flags |= Flag.Dirty;\n        e = e.nextDep;\n        break;", "        w.flags |= Flag.Dirty;\n        return w.flags;"]],
  ["watcher-detach-keeps-chain", "W3: a disposed watcher's teardown ends the dependency chain, so its validation pulls no further source",
    [K, "  if ((n.flags & Flag.Watch) === 0) cutDeps(n, null);", "  if (true) cutDeps(n, null);"]],
  ["eager-dispose", "disposal deferred to the end of the node's own run",
    [K, "  if ((n.flags & Flag.Busy) === 0) detach(n);\n  else n.flags |= Flag.Gone;\n", "  detach(n);\n"]],
  ["no-cursor-restore", "T3: nested execution restores the enclosing pass's cursor on success and failure",
    [K, "    cursor = prevCursor;\n    // The activation has ended", "    // The activation has ended"],
    [K, "  cursor = prevCursor;\n  const f = n.flags;", "  const f = n.flags;"]],
  ["busy-in-fail", "convention (truthful state): a failed activation ends (BUSY off, a run owed) before the call to its cleanup",
    [K, "    n.flags =\n      (n.flags & ~Flag.Busy) | (n.fn !== null ? Flag.Dirty | Flag.Fell : 0);\n", ""],
    [K, "  if (n.fn === null) {\n    release(base);\n    return detach(n);\n  }\n",
      "  n.flags &= ~Flag.Busy;\n  if (n.fn === null) {\n    release(base);\n    return detach(n);\n  }\n  n.flags |= Flag.Dirty | Flag.Fell;\n"]],
  ["queued-before-grow", "convention (truthful state): a woken watcher is QUEUED only once it holds its slot, after the ring grew",
    [H, "  if (at > mask) grow();\n  queue[(head + at) & mask] = w;\n  size = at + 1;\n  w.flags = flags | Flag.Queued;",
      "  w.flags = flags | Flag.Queued;\n  if (at > mask) grow();\n  queue[(head + at) & mask] = w;\n  size = at + 1;"]],
  ["queued-in-deliver", "convention (truthful state): a watcher taken off the ring loses QUEUED before the call that delivers it",
    [H, "    queuedWatcher.flags = flags;\n", ""]],
  ["no-cycle-check", "C1 (development diagnostic): reject a read of a BUSY node",
    [K, "  if ((n.flags & Flag.Pull) !== 0) pull(n);\n  const c = active;", "  if ((n.flags & (Flag.Pull & ~Flag.Busy)) !== 0) pull(n);\n  const c = active;"],
    [K, "  if ((n.flags & Flag.Pull) !== 0) pull(n);\n  return n.value;", "  if ((n.flags & (Flag.Pull & ~Flag.Busy)) !== 0) pull(n);\n  return n.value;"]],
  ["no-checking-read", "C1 (development diagnostic): CHECKING on read, so a node under validation is a cycle, not its previous value",
    [K, "  if ((n.flags & Flag.Pull) !== 0) pull(n);\n  const c = active;", "  if ((n.flags & (Flag.Pull & ~Flag.Checking)) !== 0) pull(n);\n  const c = active;"],
    [K, "  if ((n.flags & Flag.Pull) !== 0) pull(n);\n  return n.value;", "  if ((n.flags & (Flag.Pull & ~Flag.Checking)) !== 0) pull(n);\n  return n.value;"]],
  ["no-checking-descent", "C1 (development diagnostic): CHECKING on every node a validation descends into, not only on its root",
    [K, "                ? (sf & ~Flag.Validate) | Flag.Checking\n", "                ? sf & ~Flag.Validate\n"]],
  ["checking-kept-when-clean", "C1 (development diagnostic): a node its validation finds clean leaves the walk (its one extra store)",
    [K, "        if (__DEV__) n.flags &= ~Flag.Checking;\n", ""]],
  ["checking-kept-on-run", "C1 (development diagnostic): a node on the walk that runs leaves it as the run starts (folded into exec's store)",
    [K, "n.flags = (due & ~Flag.PendingMarked) | Flag.Busy;", "const pending = __DEV__ && (n.flags & Flag.Watch) === 0 ? Flag.Pending : Flag.PendingMarked;\n  n.flags = (n.flags & ~pending) | Flag.Busy;"]],
  ["checking-kept-on-failure", "C1 (development diagnostic): a failed validation clears CHECKING along its walk",
    [K, "  const flags = n.flags & ~(Flag.Validate | Flag.Checking);", "  const flags = n.flags & ~Flag.Validate;"]],
  ["verify-busy-blind", "C1 (development diagnostic): validation fails on a source on the stack even when no push marked it again",
    [K, "          if ((sf & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0) {", "          if ((sf & Flag.Pending) === 0) {"]],
  ["check-busy-blind", "C1 (development diagnostic): watcher validation pulls a source on the stack, so it fails before the cleanup (P4)",
    [K, "        if ((s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0) {", "        if ((s.flags & Flag.Pending) === 0) {"],
    [K, "        (s.flags & (__DEV__ ? Flag.Pull : Flag.Pending)) === 0 ||", "        (s.flags & Flag.Pending) === 0 ||"]],
  ["disposed-run", "W3: a node disposed during its validation is not run when its own source changed",
    [K, "          if (n.fn !== null) exec(n);\n          break settled;", "          exec(n);\n          break settled;"]],
  ["disposed-run-climb", "W3: a node disposed during its validation is not run when the climb reaches it",
    [K, "        if (n.fn !== null) exec(n);\n      }", "        exec(n);\n      }"]],
  ["disposed-left-dirty", "W3: a failed walk leaves a node disposed during it with no pending validation",
    [K, "      if (n.fn !== null) reopen(n);", "      reopen(n);"]],
  ["self-dispose-drops-value", "W3 (Q4): a computed disposed in its own successful run commits that run's value",
    [K, "  if (n.fn === null) return disposed(n, value);", "  if (n.fn === null) return detach(n);"]],
  ["self-dispose-keeps-cleanup", "W3 (Q4): a watcher disposed in its own run keeps no returned cleanup (retained memory)",
    [K, "  detach(n);\n  if ((n.flags & Flag.Watch) !== 0) return;\n", "  detach(n);\n"]],
  ["no-trim", "empty work stacks release oversized capacity after push, validation and indexed runs (retained memory)",
    [K, "  if (stack.length > Limit.Trim && top === 0) {", "  if (false) {"]],
  ["no-trim-mark", "a completed push releases capacity without waiting for a later demand",
    [K, "    if (top === base) {\n      trim();\n      return;\n    }", "    if (top === base) return;"]],
  ["no-trim-validation", "a successful validation releases its temporary capacity",
    [K, "        if (top === base) {\n          trim();\n          return;\n        }", "        if (top === base) return;"]],
  ["no-trim-failed-validation", "a throwing validation releases capacity after unwinding its entries",
    [K, "      stack[top] = null;\n    }\n    trim();\n    throw error;", "      stack[top] = null;\n    }\n    throw error;"]],
  ["no-trim-unindex", "indexed execution releases capacity on normal, throwing and disposed exits, including direct watchers",
    [K, "    cell.from.witness = cell;\n  }\n  trim();", "    cell.from.witness = cell;\n  }"]],
  ["new-unmarked", "NEW: an edge says that the run which observed its version made it, so a failure finds it tentative",
    [K, "s.ver | Seen.New, next", "s.ver, next"]],
  ["new-is-a-change", "NEW: the bit is no part of the version, so the first validation cuts off",
    [K, "            if (s.ver === (e.ver & Seen.Version)) {\n              e = e.nextDep;\n              if (e !== null)", "            if (s.ver === e.ver) {\n              e = e.nextDep;\n              if (e !== null)"]],
  ["expiry-loses-new", "NEW: a source's version wrap expires the observation, not the bit",
    [K, "    if (e.ver >= 0) e.ver = Seen.Expired | (e.ver & Seen.New);", "    if (e.ver >= 0) e.ver = Seen.Expired;"]],
  ["bare-kept", "BARE: a success ends it, or every later run looks for tentative edges through its whole list",
    [K, "  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare | Flag.Held);", "  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Held);"]],
  ["held-kept", "HELD: it ends with the run, like every fact about the stack",
    [K, "  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare | Flag.Held);", "  n.flags = f & ~(Flag.Busy | Flag.Fell | Flag.Bare);"]],
  ["not-held", "S5: a run after a failure holds the tentative edges, because its reads write over their tags",
    [K, "  if ((due & Flag.Bare) !== 0) hold(n);\n", ""]],
  ["held-past-last", "S5: the last tentative edge says so, and the walk that holds them ends there",
    [K, "      stack[top++] = e;\n      return;\n", "      stack[top++] = e;\n      open = false;\n"]],
  ["all-last", "S5: only one tentative edge is the last, or the walk that holds them ends at the first",
    [K, "    e.ver = Seen.Tentative;\n    end = e;", "    e.ver = Seen.LastTentative;\n    end = e;"]],
  ["rows-kept", "S5: the ends of a row say what lies between them only while the list is as it was",
    [K, "    // Rows of tentative edges end with the order of the list.\n    scatter(c, next);\n", ""]],
  ["row-read-unsaid", "F1, F3: a tentative edge that was read before the list changed is tentative still",
    [K, "      e.ver |= Seen.New;\n      e = e === last ? null : e.nextDep;", "      e = e === last ? null : e.nextDep;"]],
  ["row-unread-lost", "S5: a tentative edge that was not read before the list changed is held by itself",
    [K, "    if (e.ver <= Seen.Tentative) stack[top++] = e;\n", ""]],
  ["scatter-past-end", "S5: the walk over the unread rows ends with the last of them",
    [K, "e = e === end ? null : e.nextDep", "e = e.nextDep"]],
  ["held-as-slots", "S5, W3: an indexed run gives back the slots it displaced, not the edges it holds below them",
    [K, "    if (cell.to === n) break;\n", ""]],
  ["held-after-success", "a run that succeeds after a failure takes the edges it held off the stack",
    [K, "    if ((f & (Flag.Bare | Flag.Held)) !== 0) release(base);\n", ""]],
  ["held-after-disposal", "W3: so does a run that throws after it has disposed its node",
    [K, "    release(base);\n    return detach(n);", "    return detach(n);"]],
  ["held-slots-dirty", "S4: a held edge leaves its slot of the work stack empty, or the slot retains the edge and both its ends",
    [K, "  while (top > base) stack[--top] = null;\n", "  top = base;\n"]],
  ["no-trim-held", "a run that held many edges releases the capacity, also when it fails",
    [K, "  while (top > base) stack[--top] = null;\n  trim();", "  while (top > base) stack[--top] = null;"],
    [K, "    else e.ver |= Seen.New;\n  }\n  trim();", "    else e.ver |= Seen.New;\n  }"]],
  ["indexed-kept", "INDEXED: the end of a run ends its claim on the slots, or the next run trusts slots it has not filled",
    [K, "  n.flags &= ~Flag.Indexed;\n", ""]],
  ["gone-unsaid", "W3: a node disposed in its own run is detached at the end of it",
    [K, "  else n.flags |= Flag.Gone;\n", ""]],
  ["construction-commits", "W5: an effect() call that throws detaches its watcher",
    [I, "      stop(effectNode);\n    } catch {", "    } catch {"]],
  ["rollback-error-replaces", "F5: a throwing rollback cleanup does not replace the failed run's error",
    [I, "    try {\n      stop(effectNode);\n    } catch {\n      /** F5 */\n    }", "    stop(effectNode);"]],
  ["batch-error-replaces", "F5: a deferred watcher's error at the batch end does not replace the body's",
    [H, "      try {\n        flush();\n      } catch {\n        // F5: a later error does not replace the body's.\n      }", "      flush();"]],
  ["no-queue-shrink", "S8: small drains give back a ring four times larger than they need (LOG 48, LOG 50)",
    [H, "      if ((spare += taken) > mask) shrink(calm);\n", ""]],
  ["queue-shrink-eager", "LOG 50: the ring is given back once small drains have delivered a ring's worth, not at the first",
    [H, "      if ((spare += taken) > mask) shrink(calm);", "      shrink(calm);"]],
  ["repeat-refresh", "P5: a repeated read keeps the first observation's version (immediate, prefix-scan and found repeats)",
    // Both copies of the tracking body: kernel read and track (readSignal).
    [T, "      if (__STATS__) stats.repeats++;\n      return n.value;", "      last.ver = n.ver;\n      return n.value;", 2],
    [T, "  if (p !== null && p.from === s) {\n    if (__STATS__) stats.dups++;\n    return;", "  if (p !== null && p.from === s) {\n    if (__STATS__) stats.dups++;\n    p.ver = s.ver;\n    return;"],
    [T, "  if (e.ver !== Seen.Unread) {\n    if (__STATS__) stats.dups++;\n    return;", "  if (e.ver !== Seen.Unread) {\n    if (__STATS__) stats.dups++;\n    e.ver = s.ver;\n    return;"]],
  ["no-repeat-check", "immediate repeat recognised before the scans",
    [T, "    if (last.from === n) {\n      if (__STATS__) stats.repeats++;\n      return n.value;\n    }\n", "", 2]],
  ["run-direct", "a construction run happens under an open drain, and a batch defers it (W2, W4)",
    [I, "  start(effectNode);", "  run(effectNode);"],
    [I, "import { drainNow, hold, size, start, stop, watcher } from \"./host\";", "import { drainNow, hold, size, run, stop, watcher } from \"./host\";"]],
  ["start-outside-drain", "a top-level construction run opens the drain it runs under (W2)",
    [H, "  hold = Hold.Drain;\n  try {\n    exec(w);", "  try {\n    exec(w);"]],
  ["construction-queued", "W6: a construction run inside an open drain happens before effect() returns",
    [H, "  if (hold === Hold.Drain) return exec(w);\n", ""]],
  ["construction-ignores-batch", "W4: an open batch defers a construction run, also inside a delivery",
    [H, "  if (hold === Hold.Drain) return exec(w);", "  if (hold !== 0) return exec(w);"]],
  ["prepend-subs", "subscribers kept in birth order (append after the head's prevSub, the last subscriber)",
    [K, "  if (first !== null) {\n    tail!.nextSub = e;\n    first.prevSub = e;\n  } else {",
      "  if (first !== null) {\n    e.nextSub = first;\n    first.prevSub = e;\n    s.firstSub = e;\n  } else {"]],
];

/**
 * Reflex's D5 in full (INVARIANTS В§3: a failed watcher is "otherwise idle"):
 * the obligation and the evidence behind it are both gone. In quant the
 * evidence also lives in edge versions, so emulating idle means marking every
 * observed change consumed, after a cleanup or a callback failure.
 */
const consumeEvidence = "for (let e = w.firstDep; e !== null; e = e.nextDep) e.ver = e.from.ver;";
const reflexIdle = [
  [H, "    untracked(cleanup as Cleanup);\n    if (w.fn === null) return;",
    `    try {\n      untracked(cleanup as Cleanup);\n    } catch (error) {\n      w.flags &= ~Flag.Dirty;\n      ${consumeEvidence}\n      throw error;\n    }\n    if (w.fn === null) return;`],
  [H, "  exec(w);\n}",
    `  try {\n    exec(w);\n  } catch (error) {\n    w.flags &= ~Flag.Dirty;\n    ${consumeEvidence}\n    throw error;\n  }\n}`],
];

function build(id, edits) {
  const dir = path.join(cache, id);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(path.join(root, "src"), dir, { recursive: true });
  // An edit occurs exactly once, unless it names its count (the tracking body
  // is kept in two copies: kernel read and track).
  for (const [file, find, replace, count = 1] of edits) {
    const target = path.join(dir, file);
    // Mutants are written against compact source; the real files carry blank
    // lines for reading, so drop them in this throwaway copy.
    const parts = readFileSync(target, "utf8").replace(/\r?\n([ \t]*\r?\n)+/g, "\n").split(find);
    if (parts.length !== count + 1) throw new Error(`${id}: edit found ${parts.length - 1} times, not ${count}, in ${file}: ${find.slice(0, 60)}`);
    writeFileSync(target, parts.join(replace));
  }
  return dir;
}

function runSuite(dir, id, { mode, files = [] } = {}) {
  const out = path.join(cache, `${id}.json`);
  rmSync(out, { force: true });
  const env = { ...process.env, QUANT_RUNS: "3000" };
  if (dir === null) delete env.QUANT_SRC;
  else env.QUANT_SRC = dir;
  const result = spawnSync(
    process.execPath,
    [path.join(root, "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.config.ts",
      "--reporter=json", `--outputFile=${out}`, ...(mode ? ["--mode", mode] : []), ...files],
    { cwd: root, env, encoding: "utf8", timeout: 600_000 },
  );
  try {
    const report = JSON.parse(readFileSync(out, "utf8"));
    const failed = report.testResults.flatMap((file) =>
      file.assertionResults.filter((t) => t.status === "failed").map((t) => `${path.basename(file.name)} > ${t.title}`),
    );
    const suiteErrors = report.testResults
      .filter((f) => f.status === "failed" && f.assertionResults.length === 0)
      .map((f) => `${path.basename(f.name)}: ${f.message.split("\n")[0]}`);
    const error = result.error?.message ?? result.signal ?? (
      result.status === 0 || (result.status === 1 && failed.length > 0)
        ? suiteErrors.join("\n") : `unexpected exit ${result.status}`
    );
    return { failed, total: report.numTotalTests, status: result.status, error };
  } catch {
    return {
      failed: [],
      total: 0,
      status: result.status,
      error: result.error?.message ?? `no Vitest report: ${(result.stderr || result.stdout || "").trim()}`,
    };
  }
}

if (process.argv.includes("--validation")) {
  const modeAt = process.argv.indexOf("--mode");
  const mode = modeAt < 0 ? "development" : process.argv[modeAt + 1];
  if (mode !== "development" && mode !== "production") throw new Error("expected development or production mode");
  mkdirSync(cache, { recursive: true });
  const interrupted = "test/witness/interrupted-validation.test.ts";
  const delivery = "test/witness/validation-delivery.test.ts";
  const rollover = "test/witness/version-rollover.test.ts";
  const evidence = "test/witness/evidence-lifetime.test.ts";
  const witness = "test/witness/witness.test.ts";
  const semantics = "test/contract/semantics.test.ts";
  const retry = "retries an interrupted validation on demand and preserves cutoff (D8)";
  const witnesses = [
    ["watcher-detach-keeps-chain", delivery, "ends a disposed watcher's validation after the current pull (Q1, changed)"],
    ["no-version-expiry", rollover, "retains an in-pass obligation across a signal version wrap (RQ5, P5)"],
    ["no-version-expiry", rollover, "expires an unvalidated computed observation when its source wraps (RQ5, P1)"],
    ["validation-stale", interrupted, "delivers again through the interrupted path after a causal write (D8)"],
    ["validation-dirty", interrupted, retry],
    ["validation-clean", interrupted, retry],
    ["no-check-restart", delivery, "rechecks a committed source made stale by a later source before cleanup (RQ3, P4)"],
    ["no-attachment-handoff", delivery, "checks a pending source on demand after the first computed subscription (RQ1b)"],
    ["retract-foreign-cause", evidence, "a mark made during a validation is not discharged by a source that validation proves unchanged (P5, D6)"],
    ["retract-same-cause-moved", evidence, "a cause proved unchanged since its last change does not clear an observation from before that change (P1)"],
    ["confirm-as-dirty", evidence, "an earlier source that now throws interrupts validation after a later one changed (D1)"],
    ["busy-write-keeps-cause", evidence, "an in-pass obligation on a source read before the cause survives (P5)"],
    ["exit-ignores-mark", evidence, "a source marked while the cause resolves does not become the walk's next cause (D6)"],
    ["second-cause-keeps-certificate", evidence, "a second cause leaves no single cause to validate from (D1)"],
    ["interrupted-mark-keeps-cause", evidence, "a mark after an interrupted validation does not cover what that one still owes (D8)"],
    ["exit-keeps-old-cause", evidence, "a cause left from an interrupted validation does not certify a later one (D8)"],
    ["settled-cause-unversioned", evidence, "a cause another demand resolved as changed still makes its node run (P1)"],
    ["unlink-keeps-cause", evidence, "a cause its own run cuts does not certify a later validation (T1, D1)"],
    ["unlink-keeps-cause", evidence, "a cause a run cut is not left for a later single-dependency mark (T1, D1)"],
    ["cause-displaces-slot", witness, "a first mark during an indexed run leaves the reader's slot in place"],
    ["start-takes-slot", witness, "a source holding its reader's slot is validated from its first dependency"],
    ["claim-keeps-cause", witness, "an indexed run drops a cause it displaces instead of giving it back"],
    ["write-beside-mark", semantics, "an earlier source that throws is the answer: x is a signal written after n's run"],
    ["mark-beside-write", semantics, "an earlier source that throws is the answer: x is a signal written after n's run"],
    ["write-after-interrupt", semantics, "a write after an interrupted validation does not decide either (D8)"],
    ["write-in-interrupt", semantics, "a write during an interrupted validation does not owe a run (D8)"],
    ["failure-as-write", semantics, "a run a failure owes needs no validation, whatever was written since (F1, D2)"],
  ];
  const baseline = runSuite(null, `validation-baseline-${mode}`, { mode, files: [interrupted, delivery, rollover, evidence, witness, semantics] });
  if (baseline.status !== 0 || baseline.total === 0 || baseline.failed.length || baseline.error) {
    throw new Error(`validation baseline failed in ${mode}: ${JSON.stringify(baseline)}`);
  }
  const results = [];
  for (const [id, file, test] of witnesses) {
    const [, mechanism, ...edits] = mutants.find((candidate) => candidate[0] === id);
    const cacheId = `${id}-${mode}`;
    const suite = runSuite(build(cacheId, edits), cacheId, { mode, files: [file] });
    const witness = `${path.basename(file)} > ${test}`;
    const killed = suite.status === 1 && !suite.error && suite.failed.includes(witness);
    const verdict = killed ? "KILLED" : "FAILED";
    results.push({ id, mechanism, witness, node: process.versions.node, killed, verdict, ...suite });
    console.log(`${verdict} ${id} (${mode}, node ${process.versions.node}) ${suite.error || witness}`);
  }
  writeFileSync(path.join(cache, `validation-${mode}.json`), JSON.stringify({ mode, baseline, results }, null, 2) + "\n");
  if (results.some(({ verdict }) => verdict === "FAILED")) process.exitCode = 1;
  process.exit();
}

if (process.argv.includes("--validate-anchors")) {
  for (const [id, , ...edits] of mutants) build(id, edits);
  build("reflex-idle-anchors", reflexIdle);
  console.log(`validated anchors for ${mutants.length} mutants and Reflex idle`);
  process.exit();
}

if (process.argv.includes("--emulate-reflex")) {
  const pick = (id) => mutants.find((m) => m[0] === id).slice(2);
  const edits = ["validate-tentative", "keep-tentative"].flatMap(pick);
  console.log(build("emulate-reflex", [...edits, ...reflexIdle]));
  process.exit();
}

const args = process.argv.slice(2);
/** The value after `name`, taken out of `args`. */
const taken = (name) => {
  const at = args.indexOf(name);
  return at < 0 ? undefined : args.splice(at, 2)[1];
};
const [part, parts] = (taken("--part") ?? "1/1").split("/").map(Number);
if (!(part >= 1 && part <= parts)) throw new Error("--part takes <number>/<of>, from 1");
const out = taken("--out");
if (parts > 1 && out === undefined) throw new Error("a part is not the record: name a file with --out");
const only = new Set(args);
const chosen = mutants.slice(Math.floor(((part - 1) * mutants.length) / parts), Math.floor((part * mutants.length) / parts));
const results = [];
for (const [id, mechanism, ...edits] of chosen) {
  if (only.size && !only.has(id)) continue;
  const dir = build(id, edits);
  const { failed, total, error } = runSuite(dir, id);
  results.push({ id, mechanism, killed: failed.length > 0, failed });
  console.log(`${error ? "ERROR   " : failed.length ? "KILLED  " : "SURVIVED"} ${id.padEnd(20)} ${failed.length}/${total}  ${error || failed.slice(0, 3).join(" | ")}`);
  if (error) process.exitCode = 1;
}
if (out !== undefined || !only.size) writeFileSync(out ?? path.join(root, "research/mutants.json"), JSON.stringify(results, null, 2) + "\n");
