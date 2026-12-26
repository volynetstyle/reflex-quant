// Mechanism ablation: remove one mechanism of the quant runtime at a time and
// record which tests fail. A mechanism no test needs is a candidate for
// deletion; the failing test is its smallest known counterexample.
//
//   node research/mutants.mjs [id ...]      results -> research/mutants.json
//   node research/mutants.mjs --validation [--mode production]
//        requires each validation mutant to fail its named public witness
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const cache = path.join(root, ".cache/mutants");
const K = "kernel.ts";
const H = "host.ts";
const I = "index.ts";
const G = "graph.ts";

/** id, mechanism removed, then [file, find, replace] edits (each find unique). */
export const mutants = [
  // News, and the end of a question.
  ["commit-says-nothing", "P1: a source that has changed says so on the edges to its readers",
    [K, "    e.pos |= Bit.Changed;\n", ""]],
  ["news-in-question-lost", "P5, D6: the end of a question looks at the news that came during it",
    [K, "  if (left) onward(n);", ""]],
  ["answer-forgets-news", "D6: a source that has news again when it is answered is a cause for the next question",
    [K, "  if (unsettled(e.from)) n.flags |= Flag.Stale | Flag.Lost;\n  else if", "  if"]],
  ["unseen-news-lost", "P5: a source that wrote above itself while it was read has news this read has not seen",
    [K, "  if (unsettled(s)) late(c, e);\n  else {\n", "  {\n"]],
  ["no-attachment-handoff", "P5: a new observer receives the news that came before its edge",
    [K, "  const e = link(c, s, last, next);\n\n  if (unsettled(s)) late(c, e);\n", "  const e = link(c, s, last, next);\n\n"]],
  ["repeat-refresh", "P5: a repeated read does not discharge what came after the first one",
    [K, "    if (__STATS__) stats.repeats++;\n    return n.value;", "    open(last);\n    return n.value;", 2],
    [K, "    if (p !== null && p.from === s) {\n      if (__STATS__) stats.dups++;\n", "    if (p !== null && p.from === s) {\n      open(p);\n"],
    [K, "    if (last !== null && found.pos <= (last.pos | Bit.All)) {\n      if (__STATS__) stats.dups++;\n", "    if (last !== null && found.pos <= (last.pos | Bit.All)) {\n      open(found);\n"]],
  // Order.
  ["changed-before-settled", "D1: a source that has changed and has news again is asked before its change decides",
    [K, "        if (f >= Flag.Stale) {", "        if (f >= Flag.Stale && (e.pos & Bit.Changed) === 0) {"]],
  ["given-unsettled", "D1: also where it is the first source, and the walk is left out",
    [K, "    (f & (Flag.Halted | Flag.Many)) !== 0 ||\n    e.from.flags >= Flag.Stale\n", "    (f & (Flag.Halted | Flag.Many)) !== 0\n"]],
  ["mark-keeps-due", "D1: news of a computed takes back what the write of a signal alone has decided",
    [K, "    n.flags = f = f & ~Flag.Due;\n", ""]],
  ["existential-watcher", "P4: the validation of a watcher asks every committed source",
    [K, "        if ((e.pos & Bit.Changed) !== 0) w.flags |= Flag.Dirty;\n", "        if ((e.pos & Bit.Changed) !== 0) {\n          w.flags |= Flag.Dirty;\n          break;\n        }\n"]],
  ["no-check-restart", "P4: news during the validation of a watcher is asked about before its lifecycle",
    [K, "    if ((f & Flag.Stale) === 0) return w.flags;\n    w.flags |= Flag.Lost;\n", "    return w.flags;\n"]],
  ["one-cause-is-all", "P4: a watcher with one cause looks at the news that came while that was asked",
    [K, "w.flags !== (before | Flag.Asked) || unsettled(s)", "unsettled(s)"]],
  ["one-cause-settles", "P4: also at news of the cause itself",
    [K, "w.flags !== (before | Flag.Asked) || unsettled(s)", "w.flags !== (before | Flag.Asked)"]],
  // One cause stays in the node, and its edge says nothing: from when on does it have to?
  ["first-cause-unsaid", "P1: the first cause is said on its edge once there is a second one",
    [K, "    spell(n, f);\n", "    if ((f & Flag.Due) !== 0) spell(n, f);\n"]],
  ["first-signal-unsaid", "D1: also where both are written signals, for what is asked when a computed joins them",
    [K, "    spell(n, f);\n", "    if ((f & Flag.Due) === 0) spell(n, f);\n"]],
  ["reopened-cause-unsaid", "P1, D7: also once the node has to pass news on again",
    [K, "  if (f < Flag.Dirty) spell(s, f);\n", ""]],
  ["halted-unsaid", "D7, D8: the place of a failed validation is a cause of the next one",
    [K, "  e.pos |= Bit.News;\n  // News will ask", "  // News will ask"]],
  ["line-unsaid", "S3: the edges before the place where the line is drawn are shut, and say so",
    [K, "    for (let x = s.firstSub!; x !== e; x = x.nextSub!) x.pos |= news;\n", ""]],
  ["passed-unsaid", "S3: also those behind that place",
    [K, "  e.pos |= news;\n  return Way.Drawn;", "  return Way.Drawn;"]],
  ["lined-cause-unsaid", "S3: also one that is shut now, in a list with a line",
    [K, "      if (way >= Way.Drawn) e.pos |= Bit.Live;\n", ""],
    [K, "        if (way >= Way.Drawn) e.pos |= Bit.News | Bit.Shut;\n", ""]],
  ["one-cause-twice", "news through the edge of the one cause is nothing new (optimization)",
    [K, " || (f < Flag.Dirty && n.cause === e)", ""]],
  ["settled-cause-unsaid", "P1: a cause that another question has settled may have changed",
    [K, "      if ((p & Bit.Changed) === 0) {\n        n.flags = f ^ Flag.Stale;", "      if (true) {\n        n.flags = f ^ Flag.Stale;"]],
  ["decider-stays-shut", "D7: the source that decides is heard again, whether the run comes to read it or not",
    [K, "  answer(n, e);\n  exec(n);\n", "  exec(n);\n"]],
  ["decider-loses-news", "D7: the source that decides may have news again already, and then the way up from it is opened too",
    [K, "  answer(n, e);\n  exec(n);\n", "  open(e);\n  exec(n);\n"]],
  // Failure: what it rests on.
  ["halt-has-no-place", "D7, D8: a failed validation keeps the place it stands at",
    [K, "    return e === at || ((f & Flag.Watch) === 0 && e.pos < at.pos);", "    return true;"]],
  ["behind-is-before", "D8: news of a source behind the place of a failed validation is not news of the computed",
    [K, "((f & Flag.Watch) === 0 && e.pos < at.pos)", "(f & Flag.Watch) === 0"]],
  ["halt-is-fresh", "D7, D8: a validation whose ground had news before it failed is stale at once",
    [K, "  if (over) {\n    shut(e);\n    onward(n);\n  } else if", "  if"]],
  ["run-is-fresh", "D7: a run whose ground had news before it failed is stale at once",
    [K, "  if (over) onward(n);\n", ""]],
  ["all-is-ground", "D7: a failed run hears of what it had read, not of every source",
    [K, "  return (f & Flag.Void) !== 0\n    ? (e.pos & born(f)) === 0\n    : (e.pos & Bit.Ground) !== 0;", "  return true;"]],
  ["failed-read-no-ground", "D7: a source whose read threw is a part of the ground",
    [K, "function lose(c: Node, s: Node): void {\n", "function lose(c: Node, s: Node): void {\n  if (c !== null) return;\n"]],
  ["forgets-outer", "D7: the end of a run takes away only its own reads that threw",
    [K, "  while (misses !== 0 && missed[misses - 1]!.to === n) missed[--misses] = null;", "  while (misses !== 0) missed[--misses] = null;"]],
  ["old-ground-stays", "D7: what the attempt before had read is no ground of this one",
    [K, "    } else e.pos &= ~Bit.Ground;", "    }"]],
  ["no-rearm", "D7: a run that failed before its first read hears of the sources of the last good run",
    [K, "  if (last === null) rearm(n);\n", ""]],
  ["rearm-first-level", "D7: and of everything those rest on",
    [K, "  if (e.from.fn !== null && unsettled(e.from)) stack[top++] = e;\n", ""]],
  ["reopened-unsaid", "D7: a computed whose reader hears again has to pass news on, though it had some",
    [K, "  s.flags = (f & ~(Flag.Quiet | Flag.Due)) | Flag.Ajar;\n", ""]],
  ["reopened-due", "D7: also where only written signals had news",
    [K, "  s.flags = (f & ~(Flag.Quiet | Flag.Due)) | Flag.Ajar;", "  s.flags = (f & ~Flag.Quiet) | Flag.Ajar;"]],
  ["ask-bare-edge", "F3, L3: a source only failed runs have read is not asked for",
    [K, "        if ((e.pos & born(w.flags)) !== 0) {", "        if (false) {"]],
  ["bare-stays-bare", "F3: a run that goes well makes the marks of the next failed ones distinct",
    [K, "n.flags = (f & Flag.Kind) ^ Flag.Odd;", "n.flags = f & Flag.Kind;", 2]],
  ["no-ask-after-failed-read", "P4: a committed source whose read threw is asked by the next validation",
    [K, "      (e.pos & Bit.Shut) !== 0 ||\n      ((was & Flag.Watch) !== 0 && (e.pos & bare) === 0)", "      (e.pos & Bit.Shut) !== 0"]],
  ["idle-after-failure", "F1, F4: a failed run is still owed",
    [K, "    Flag.Dirty |\n    Flag.Fell |", "    Flag.Fell |"]],
  ["defer-after-failure", "D7: the sources of a failed run stay together in its reader's list",
    [K, "(next.pos & Bit.Skipped) !== 0 && (c.flags & Flag.Fell) === 0", "(next.pos & Bit.Skipped) !== 0"]],
  // Lifecycle.
  ["quiet-disposal", "W3: the readers of a failed computed hear of its disposal",
    [K, "    (f & (Flag.Halted | Flag.Fell)) !== 0\n  )\n    tell(n);", "    (f & (Flag.Halted | Flag.Fell)) !== 0\n  )\n    {\n    }"]],
  ["eager-dispose", "W3: a node disposed inside its own question is detached at the end of it",
    [K, "  if (\n    (f & Flag.Active) === 0 ||\n    (f & (Flag.Watch | Flag.Asked)) === (Flag.Watch | Flag.Asked)\n  )\n    gone(n);\n  // The question goes on, and its end sees to the rest, as it does for news.\n  else arrive(n);\n", "  gone(n);\n"]],
  ["disposed-run", "W3: a node disposed during its validation is not run",
    [K, "  if (n.fn === null) return gone(n);\n  answer(n, e);", "  answer(n, e);"]],
  ["dispose-unsaid", "W3: the question to a node that is disposed meanwhile ends without its relations",
    [K, "  else arrive(n);\n", ""]],
  ["self-dispose-drops-value", "W3: a computed disposed in its own successful run commits that run's value",
    [K, "(live || (f & Flag.Watch) === 0) && ", "live && "]],
  ["self-dispose-keeps-cleanup", "W3: a watcher disposed in its own run keeps no returned cleanup (retained memory)",
    [K, "(live || (f & Flag.Watch) === 0) && ", ""]],
  ["no-cursor-restore", "T3: nested execution restores the enclosing pass's cursor",
    [K, "  active = prev;\n  cursor = prevCursor;\n  const f = n.flags;", "  active = prev;\n  const f = n.flags;"]],
  ["no-cycle-check", "C1 (development diagnostic): reject a demand on a node in progress",
    [K, "    if (__DEV__) throw new Error(\"Cycle detected\");\n", ""],
    [K, "            if (__DEV__ && (e.pos & Bit.Changed) === 0)\n              throw new Error(\"Cycle detected\");\n", ""]],
  // Bounds: means of access.
  ["places-tie", "lemma for places: a run that asks the sources gives its unread edges places of their own",
    [K, "  if ((f & Flag.Fell) === 0) spread(c, last, next);\n", ""]],
  ["places-tie-thrown", "lemma for places, D7: also before it says that a source whose read threw had been read",
    [K, "  if (next.pos <= (last.pos | Bit.All)) spread(c, last, next);\n", ""]],
  ["places-overflow", "lemma for places: places are bounded integers",
    [G, "  if (last.pos >= Bit.Max) order(c);\n", ""]],
  ["places-overflow-in-run", "lemma for places: also where the unread edges get new ones",
    [K, "  if (number(next, last === null ? 0 : last.pos & Bit.Place) > Bit.Max)\n    order(c);\n", "  number(next, last === null ? 0 : last.pos & Bit.Place);\n"]],
  ["places-overflow-in-index", "lemma for places: also on the way into the slots",
    [K, "  if (place > Bit.Max) order(c);\n", ""]],
  ["loose-unsaid", "a list whose edges have moved says so",
    [G, "    e.pos &= Bit.All;\n  }\n  c.flags |= Flag.Loose;\n", "    e.pos &= Bit.All;\n  }\n"]],
  ["halt-loose", "D8: a failed validation knows which sources stand before its place",
    [K, "  if ((f & Flag.Loose) !== 0) {\n    order(n);\n    f ^= Flag.Loose;\n  }\n  if ((f & (Flag.Lost", "  if ((f & (Flag.Lost"]],
  ["names-loose", "a validation goes to its causes also after a run that has moved its sources",
    [K, "    if ((f & Flag.Loose) !== 0) {\n      order(n);\n      f ^= Flag.Loose;\n    }\n", ""]],
  ["failed-list-loose", "a wide reader that fails early does not walk through its sources every time",
    [K, "    let place = (was & Flag.Fell) === 0 ? 0 : next.pos & Bit.Place;", "    let place = 0;"]],
  ["early-failure-walks", "a wide reader that fails early, again and again, finds its list in order and walks through nothing",
    [K, "  if ((f & Flag.Fell) === 0) spread(c, last, next);\n", "  spread(c, last, next);\n"]],
  ["early-failure-indexes", "nor does it put its edges into their slots",
    [K, "(f & Flag.Fell) === 0 && e !== e.from.firstSub", "e !== e.from.firstSub"]],
  ["skipped-is-asked", "an edge a read has gone past is unread, whatever its place (optimization)",
    [K, "  if ((found.pos & Bit.Skipped) === 0) {", "  if (true) {"]],
  ["no-line", "S3: the shut readers of a source are passed by once, not by every later news",
    [K, "  if (way === SCAN) {", "  if (false) {"]],
  ["names-as-they-came", "D1: causes with names are asked in read order",
    [K, "    } else arrange(names);\n", "    }\n"]],
  ["no-names", "a validation goes to its causes, not through all sources",
    [K, "  if ((f & Flag.Lost) !== 0) return;\n", "  n.flags = f | Flag.Lost;\n  return;\n"]],
  ["no-index", "S3: a run whose reads are out of order indexes its sources",
    [K, "      if (--budget === 0) break;", ""]],
  ["no-deep-index", "LOG 29: a run whose edges stand behind other readers' indexes its sources (optimization)",
    [K, "  if ((f & Flag.Fell) === 0 && e !== e.from.firstSub) return index(c, next);\n", ""]],
  ["index-always", "a pair found among a source's first readers needs no index (optimization)",
    [K, "    let budget = SCAN;\n    for (let e = s.firstSub;", "    let budget = 1;\n    for (let e = s.firstSub;"]],
  ["no-displaced", "S6: save and restore of an enclosing run's slots",
    [K, "    cell!.from.slot = cell!;\n", ""]],
  ["no-defer", "an edge a read skips twice goes to the end of the list (optimization)",
    [K, "  if ((next.pos & Bit.Skipped) !== 0 && (c.flags & Flag.Fell) === 0) {", "  if (false) {"]],
  ["no-fresh-source", "a source without readers is absent before any scan (optimization)",
    [K, "  const found = first === null ? null : locate(c, s, next);\n", "  const found = locate(c, s, next);\n"]],
  ["no-source-absence", "a source whose at most two readers are others is absent before any scan (optimization)",
    [K, "    if (last === next || alien(first, c)) return", "    if (last === next) return"]],
  ["new-edge-unclaimed", "S6: an indexed run finds a source again that it has read for the first time",
    [K, "    if ((c.flags & Flag.Indexed) !== 0) claim(s, cursor as Edge);\n", ""]],
  ["lost-edge-unclaimed", "S6: also one whose read has thrown",
    [K, "    if ((c.flags & Flag.Indexed) !== 0) claim(s, e);\n", ""]],
  ["no-trim-mark", "a completed push releases capacity without waiting for a later demand",
    [K, "    if (top === base) return trim();\n    e = stack[--top] as Edge | null;", "    if (top === base) return;\n    e = stack[--top] as Edge | null;"]],
  ["way-keeps-slot", "a validation that goes through the sources of an indexed run gives their slots back",
    [K, "        e = n.slot as Edge;\n        n.slot = top === base ? null : replaced(n);\n", "        e = n.slot as Edge;\n        n.slot = null;\n"]],
  ["failed-way-keeps-slot", "also one that fails",
    [K, "    if (n === root) return;\n    e = n.slot as Edge;\n    n.slot = top === base ? null : replaced(n);\n    n = e.to;\n  }\n}", "    if (n === root) return;\n    e = n.slot as Edge;\n    n.slot = null;\n    n = e.to;\n  }\n}"]],
  ["no-trim-unindex", "indexed execution releases capacity on normal, throwing and disposed exits",
    [K, "    if (cell === null) return trim();\n", "    if (cell === null) return;\n"]],
  ["no-trim-missed", "the list of reads that threw gives back what a run with many of them has taken",
    [K, "  if (misses === 0 && missed.length > TRIM) missed.length = KEEP;\n", ""]],
  // Host and surface.
  ["queued-before-grow", "convention (truthful state): a woken watcher is QUEUED only once it holds its slot, after the ring grew",
    [H, "  if (size > mask) grow();\n  queue[(head + size++) & mask] = w;\n  w.flags = flags | Flag.Queued;",
      "  w.flags = flags | Flag.Queued;\n  if (size > mask) grow();\n  queue[(head + size++) & mask] = w;"]],
  ["queued-in-deliver", "convention (truthful state): a watcher taken off the ring loses QUEUED before the call that delivers it",
    [H, "    queuedWatcher.flags = flags;\n", ""]],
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
  ["run-direct", "a construction run happens under an open drain, and a batch defers it (W2, W4)",
    [I, "  start(effectNode);", "  run(effectNode);"],
    [I, "import { drainNow, hold, size, start, stop, watcher } from \"./host\";", "import { drainNow, hold, size, run, stop, watcher } from \"./host\";"]],
  ["start-outside-drain", "a top-level construction run opens the drain it runs under (W2)",
    [H, "  hold = Hold.Drain;\n  try {\n    exec(w);", "  try {\n    exec(w);"]],
  ["construction-queued", "W6: a construction run inside an open drain happens before effect() returns",
    [H, "  if (hold === Hold.Drain) return exec(w);\n", ""]],
  ["construction-ignores-batch", "W4: an open batch defers a construction run, also inside a delivery",
    [H, "  if (hold === Hold.Drain) return exec(w);", "  if (hold !== 0) return exec(w);"]],
  ["no-repeat-check", "immediate repeat recognised before the scans",
    [K, "  if (last !== null && last.from === n) {\n    if (__STATS__) stats.repeats++;\n    return n.value;\n  }\n", "", 2]],
  ["no-tail-scan", "LOG 47: bounded scan of the unread suffix from its end (optimization)",
    [K, "      if (e.from === s) {\n        if (__STATS__) stats.tails++;", "      if (false) {\n        if (__STATS__) stats.tails++;"]],
  ["no-suffix-scan", "O1: bounded scan of the unread suffix before indexing (optimization)",
    [K, "      while (e !== null && e.from !== s && --budget !== 0) e = e.nextDep;\n      if (e !== null && e.from === s) {", "      while (e !== null && e.from !== s && --budget !== 0) e = e.nextDep;\n      if (false) {"]],
  ["no-absence-proof", "O1: a completely scanned reader list proves absence before the subscribers are asked (optimization)",
    [K, "    if (e === null && p === null) return attach(c, s, last, next);\n", ""]],
  ["no-trim", "empty work stacks release oversized capacity after push, validation and indexed runs (retained memory)",
    [K, "  if (stack.length > TRIM && top === 0) {", "  if (false) {"]],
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
        ? suiteErrors.join("\n")
        : `unexpected exit ${result.status}: ${suiteErrors.join("\n") || (result.stderr || result.stdout || "").trim().slice(0, 1500)}`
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
  const places = "test/witness/places.test.ts";
  const news = "test/witness/news.test.ts";
  const demand = "test/contract/demand.test.ts";
  const failed = "test/contract/failed-delivery.test.ts";
  const ground = "test/contract/ground.test.ts";
  const semantics = "test/contract/semantics.test.ts";
  const witnesses = [
    ["commit-says-nothing", demand, "a computed demands nothing behind its first changed source (D1)"],
    ["news-in-question-lost", semantics, "a computed that writes a source it already read converges on the next read (F1)"],
    ["answer-forgets-news", news, "settles unchanged and stays a cause for the next demand (D6)"],
    ["unseen-news-lost", news, "answers a read, and the reader owes another run (P5)"],
    ["no-attachment-handoff", news, "answers the first read of a new source, and the reader owes another run (P5)"],
    ["no-attachment-handoff", delivery, "checks a pending source on demand after the first computed subscription (RQ1b)"],
    ["repeat-refresh", semantics, "A→B→A after the first observation is a change (P1): the next demand executes again"],
    ["changed-before-settled", news, "a source that has changed and has news again is asked before its change decides (D1)"],
    ["given-unsettled", news, "it is asked before its change decides also where it is the first of several causes (D1)"],
    ["mark-keeps-due", semantics, "an earlier source that throws is the answer: x is a signal written after n's run"],
    ["first-cause-unsaid", semantics, "an earlier source that throws is the answer: x is a signal written after n's run"],
    ["first-signal-unsaid", semantics, "of two written signals the first decides, whatever order the writes came in"],
    ["reopened-cause-unsaid", ground, "and that one still answers with its news (P1)"],
    ["halted-unsaid", semantics, "a write during an interrupted validation does not owe a run (D8)"],
    ["existential-watcher", demand, "a watcher demands its whole committed set before it reruns (P4)"],
    ["no-check-restart", delivery, "rechecks a committed source made stale by a later source before cleanup (RQ3, P4)"],
    ["one-cause-is-all", delivery, "rechecks a committed source made stale by a later source before cleanup (RQ3, P4)"],
    ["one-cause-settles", news, "is asked again by a watcher that has no other source, until it has no news left (P4)"],
    ["decider-stays-shut", ground, "a computed too: with many sources, the one whose change started the run"],
    ["decider-loses-news", ground, "a computed too: over one that has changed and has had news again, from its own run"],
    ["halt-has-no-place", ground, "news of a source that had no part in the failure does not, and is asked about later"],
    ["behind-is-before", interrupted, "consumes overlapping pending flags after a causal push (direct true)"],
    ["halt-is-fresh", interrupted, "validates again after a write during the interrupted validation"],
    ["run-is-fresh", ground, "news of what it had read, before the failure ended, delivers it again in the same drain"],
    ["all-is-ground", ground, "rests on what it had read"],
    ["failed-read-no-ground", ground, "rests on a read that threw, though it is no observation (F2)"],
    ["forgets-outer", ground, "also one whose error it has caught, when a run inside has caught another one"],
    ["old-ground-stays", ground, "does not rest on what only the attempt before had read"],
    ["defer-after-failure", ground, "nor when this attempt has passed that source by twice"],
    ["no-rearm", ground, "rests on the sources of the last run that went well: the one that woke it"],
    ["rearm-first-level", ground, "also one that has had news since: a computed over a written signal"],
    ["reopened-unsaid", ground, "also one that has had news since: a computed over another one"],
    ["reopened-due", ground, "also one that has had news since: a computed over a written signal"],
    ["ask-bare-edge", ground, "a source only the failed run has read wakes the watcher and is not demanded (F3, L3)"],
    ["bare-stays-bare", failed, "the whole committed set is validated before the body runs (P4)"],
    ["no-ask-after-failed-read", failed, "the whole committed set is validated before the body runs (P4)"],
    ["idle-after-failure", ground, "rests on a read that threw, though it is no observation (F2)"],
    ["quiet-disposal", ground, "the disposal of the failed computed is news: its last value answers again (W3)"],
    ["disposed-run", semantics, "a computed disposed while it is validated is not run again; its value freezes"],
    ["eager-dispose", semantics, "dispose inside the callback, then more reads: no ghost relation"],
    ["self-dispose-drops-value", semantics, "commits the value of a first run that disposes itself"],
    ["self-dispose-keeps-cleanup", semantics, "a watcher disposing itself keeps no cleanup from that run"],
    ["construction-commits", semantics, "a failed first run leaves no live watcher and no relation"],
    ["places-tie", places, "in a run that asks the sources which edge it is, with all of them on one place (0 other readers)"],
    ["places-tie-thrown", places, "a read that threw is a part of the failure, although its edge shares a place with the cursor's (D7)"],
    ["places-overflow", places, "a new source after the last one (gap 128)"],
    ["places-overflow-in-run", places, "in a run that asks the sources which edge it is, with all of them on one place (0 other readers)"],
    ["places-overflow-in-index", places, "in a run that asks the sources which edge it is, with all of them on one place (10 other readers)"],
    ["loose-unsaid", places, "news of one before the source that threw concerns the failure, news of one behind it does not (D8)"],
    ["halt-loose", places, "news of one before the source that threw concerns the failure, news of one behind it does not (D8), also when it got its news during the question"],
  ];
  const baseline = runSuite(null, `validation-baseline-${mode}`, { mode, files: [interrupted, delivery, places, news, demand, failed, ground, semantics] });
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
  console.log(`validated anchors for ${mutants.length} mutants`);
  process.exit();
}

const only = new Set(process.argv.slice(2));
const results = [];
for (const [id, mechanism, ...edits] of mutants) {
  if (only.size && !only.has(id)) continue;
  const dir = build(id, edits);
  const { failed, total, error } = runSuite(dir, id);
  results.push({ id, mechanism, killed: failed.length > 0, failed });
  console.log(`${error ? "ERROR   " : failed.length ? "KILLED  " : "SURVIVED"} ${id.padEnd(20)} ${failed.length}/${total}  ${error || failed.slice(0, 3).join(" | ")}`);
  if (error) process.exitCode = 1;
}
if (!only.size) writeFileSync(path.join(root, "research/mutants.json"), JSON.stringify(results, null, 2) + "\n");
