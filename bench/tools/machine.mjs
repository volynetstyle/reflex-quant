// What the optimizing compiler has made of the functions a step runs in, and
// how often a step executes every instruction. instructions.mjs says how much a
// step costs, this says where: which loads and stores are the kernel's own, and
// which are values the compiler could not keep in registers.
//
//   node bench/tools/machine.mjs --suite <name> --only <regexp> --dir <directory> <name>=<checkout> [...]
//
// Two processes of one build do the same up to the point where one of them goes
// on, so the difference of their counts, address by address, is what the further
// steps have executed. The bundles have the names of the sources and the code of
// the timed ones. One file for every row and build, and one more with what the
// engine says about its decisions (`TALK`); a table on the standard output.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { option } from "../protocol.mjs";
import { suiteOf } from "../suites.mjs";
import { bundle, checkouts, child, each, run, warmth } from "./counted.mjs";

const args = process.argv.slice(2);
const only = new RegExp(option(args, "--only", "."));
const dir = path.resolve(option(args, "--dir", "artifacts/machine"));
const refs = checkouts(args);

/** Every piece of optimized code the engine has printed, in the order of its making. */
function printed(text) {
  return text.split("--- Optimized code ---").slice(1).map((part) => {
    const code = [];
    for (const line of part.slice(part.indexOf("Instructions (size = ")).split("\n").slice(1)) {
      if (line.trim() === "") break;
      const m = /^(0x[0-9a-f]+) +([0-9a-f]+) +[0-9a-f]+ +(.*)$/.exec(line);
      if (m !== null) code.push({ at: Number(m[1]), offset: m[2], text: m[3] });
    }
    const inlined = /^Inlined functions \(count = \d+\)\n((?: .*\n)*)/m.exec(part)?.[1] ?? "";
    return {
      name: /^name = (.+)$/m.exec(part)?.[1] ?? "(callback)",
      kind: (/^kind = (.+)$/m.exec(part)?.[1] ?? "?").toLowerCase(),
      code,
      inlined: [...inlined.matchAll(/SharedFunctionInfo ?([^>]*)>/g)].map((m) => m[1] || "(callback)"),
    };
  });
}

/** How often every address was executed, and the function valgrind knows there. */
function executed(text) {
  const counts = new Map();
  let fn = "";
  let inclusive = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("0x")) {
      // The line after `calls=` is the cost of the callee.
      if (!inclusive) {
        const at = Number(line.slice(0, line.indexOf(" ")));
        const count = Number(line.slice(line.lastIndexOf(" ") + 1));
        const known = counts.get(at);
        if (known === undefined) counts.set(at, { count, fn });
        else known.count += count;
      }
      inclusive = false;
    } else if (line.startsWith("fn=")) fn = line.slice(3);
    else if (line.startsWith("calls=")) inclusive = true;
  }
  return counts;
}

async function execute(file, suite, id, warm, steps, out) {
  const { stdout } = await run("valgrind", [
    "--tool=callgrind", "--dump-instr=yes", "--dump-line=no", "--compress-strings=no", "--compress-pos=no", `--callgrind-out-file=${out}`,
    process.execPath, ...child(file, suite, id, warm, steps, ["--print-opt-code"]),
  ], { maxBuffer: 1 << 29 });
  const counts = executed(readFileSync(out, "utf8"));
  rmSync(out);
  return { code: printed(stdout), counts, sink: JSON.parse(stdout.trimEnd().split("\n").pop()).sink };
}

/** What it inlines and what is too large or too rare for that, the shapes it generalizes, the code it gives up. */
const TALK = ["--trace-opt", "--trace-deopt", "--trace-generalization", "--trace-turbo-inlining"];

async function told(file, suite, id, warm, steps, out) {
  const { stdout } = await run(process.execPath, child(file, suite, id, warm, steps, TALK), { maxBuffer: 1 << 29 });
  writeFileSync(out, stdout);
}

const KINDS = ["heap loads", "heap stores", "stack loads", "stack stores", "calls", "jumps"];

/** What an instruction does to memory: how many of each of `KINDS`. */
function effects(text) {
  const of = [0, 0, 0, 0, 0, 0];
  // Without what the engine says about the operands.
  const [, name, rest] = /^(?:REX\.W )?(?:lock )?(\S+) *(.*)$/.exec(text.replace(/ *;;.*$/, ""));
  if (name === "push" || name === "pushq") of[3]++;
  else if (name === "pop" || name === "popq") of[2]++;
  else if (name.startsWith("ret")) of[2]++;
  if (name.startsWith("call")) {
    of[4]++;
    of[3]++;
  } else if (name.startsWith("j")) of[5]++;
  const at = rest.indexOf("[");
  if (at < 0 || name.startsWith("lea") || name.startsWith("nop")) return of;
  const stack = /^\[(?:rbp|rsp)/.test(rest.slice(at));
  const first = !rest.slice(0, at).includes(",");
  const compares = /^(?:cmp|test|ucomis|call|jmp|push)/.test(name);
  const moves = /^v?mov/.test(name);
  if (!(first && moves)) of[stack ? 2 : 0]++;
  if (first && !compares && !name.startsWith("pop")) of[stack ? 3 : 1]++;
  return of;
}

const files = await Promise.all(refs.map(([name, checkout]) => bundle(name, checkout, true)));
const { name: suite, scenarios } = suiteOf(args);
const rows = scenarios.filter(({ id }) => only.test(id)).map(({ id }) => ({ id, of: refs.map(() => []) }));
if (rows.length === 0) {
  console.log(`No row of ${suite} matches ${only}.`);
  process.exit(0);
}
mkdirSync(dir, { recursive: true });
for (const row of rows) {
  row.warm = await warmth(files[0], suite, row.id);
  row.steps = row.warm / 4;
}
const named = (id, name, rest) => path.join(dir, `${id.replaceAll(/[^\w.-]/g, "-")}.${name}${rest}`);

await each(rows.flatMap((row, r) => files.flatMap((file, k) => [
  ...[0, row.steps].map((steps, half) => async () => {
    row.of[k][half] = await execute(file, suite, row.id, row.warm, steps, path.join(dir, `callgrind.${r}.${k}.${half}`));
  }),
  () => told(file, suite, row.id, row.warm, row.steps, named(row.id, refs[k][0], ".said.txt")),
])));

const show = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

/** One build of one row: `[function, instructions, ...KINDS]` a step, and the code with its counts. */
function report({ id, steps }, name, [before, after]) {
  const same = before.code.every(({ code }, i) => code[0]?.at === after.code[i]?.code[0]?.at);
  const count = (at) => {
    const now = after.counts.get(at)?.count ?? 0;
    return (now - (before.counts.get(at)?.count ?? 0)) / steps;
  };
  const seen = new Set();
  const pieces = [];
  // The last code at an address is the one in use.
  for (const piece of after.code.toReversed()) {
    const lines = piece.code.filter(({ at }) => !seen.has(at)).map((line) => ({ ...line, count: count(line.at) }));
    for (const { at } of lines) seen.add(at);
    const sum = lines.reduce((all, line) => all + line.count, 0);
    if (sum < 0.005) continue;
    const kinds = KINDS.map(() => 0);
    for (const line of lines) if (line.count > 0) for (const [k, n] of effects(line.text).entries()) kinds[k] += n * line.count;
    pieces.push({ ...piece, lines, sum, kinds });
  }
  const others = new Map();
  for (const [at, { fn }] of after.counts) if (!seen.has(at)) others.set(fn, (others.get(fn) ?? 0) + count(at));
  const rest = [...others].filter(([, sum]) => sum >= 0.05).toSorted((a, b) => b[1] - a[1]);
  pieces.sort((a, b) => b.sum - a.sum);
  const all = pieces.reduce((sum, piece) => sum + piece.sum, 0) + [...others.values()].reduce((sum, n) => sum + n, 0);

  const table = [
    `| function | instructions | ${KINDS.join(" | ")} |`,
    `| --- | ---: | ${KINDS.map(() => "---:").join(" | ")} |`,
    ...pieces.map((piece) => `| ${piece.name} (${piece.kind}) | ${show(piece.sum)} | ${piece.kinds.map(show).join(" | ")} |`),
    ...rest.slice(0, 12).map(([fn, sum]) => `| \`${fn.slice(0, 80)}\` | ${show(sum)} | ${KINDS.map(() => "").join(" | ")} |`),
  ].join("\n");
  const code = pieces.filter((piece) => piece.sum >= all / 100).map((piece) => {
    // All of it: what a rare path needs after a call is what the usual one keeps on the stack.
    const lines = piece.lines.map((line) => `${(line.count < 0.005 ? "." : show(line.count)).padStart(9)}  ${line.offset.padStart(5)}  ${line.text}`);
    return `\n## ${piece.name} (${piece.kind}), ${show(piece.sum)} instructions a step\n\ninlined: ${piece.inlined.join(", ") || "nothing"}\n\n${lines.join("\n")}\n`;
  });
  const head = `# ${id}, ${name}: ${show(all)} instructions a step${same ? "" : "\n\nThe two processes have made different code: the counts are not exact."}`;
  writeFileSync(named(id, name, ".txt"), `${head}\n\n${table}\n${code.join("")}`);
  return `${head}\n\n${table}`;
}

for (const row of rows) {
  if (new Set(row.of.map(([, after]) => after.sink)).size !== 1) throw new Error(`${row.id}: the builds disagree about the result`);
  for (const [k, [name]] of refs.entries()) console.log(`${report(row, name, row.of[k])}\n`);
}
