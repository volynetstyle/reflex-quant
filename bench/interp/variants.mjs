// Interpreter levers as source-to-source edits of a copy of src/. Each edit
// names its anchor; a missing anchor throws, so a kernel change cannot turn a
// lever into a silent no-op. Every variant keeps the contract: the edits move
// work between bytecodes, frames and allocations, never between outcomes.
//
//   lit    module-level numeric constants (graph.ts) become literals at use
//   catch  untracked restores `active` with try/catch + the normal path,
//          not try/finally
//   call   update calls untrackedCall(fn, value): no closure, no context
//   fin    catch + call together (untrackedCall in the catch form)
//   is     the commit's Object.is spelled with === (no builtin call)
//   flat   bump, trim and pull inlined at their call sites (fewer frames)
//   max    flat + lit + fin + is

export const CONSTS = {
  UNREAD: "-1",
  SKIPPED: "-2",
  EXPIRED: "-3",
  SETTLE: "0x1fffffff",
  SCAN: "8",
  TAIL: "2",
  KEEP: "256",
  TRIM: "512",
};

function must(text, find, replace, file, all = false) {
  if (!text.includes(find)) throw new Error(`${file}: anchor missing: ${find.slice(0, 70)}`);
  return all ? text.split(find).join(replace) : text.replace(find, replace);
}

function literals(files) {
  for (const [file, original] of Object.entries(files)) {
    let text = original;
    for (const [name, value] of Object.entries(CONSTS)) {
      text = text.replace(new RegExp(String.raw`^export const ${name} = [^;]+;\n`, "m"), "");
      text = text.replace(/import \{([^}]*)\} from "\.\/graph";/g, (_, list) =>
        `import {${list.split(",").filter((s) => s.trim() !== name).join(",")}} from "./graph";`);
      text = text.replace(new RegExp(String.raw`typeof ${name}\b`, "g"), value);
      text = text.replace(new RegExp(String.raw`(?<![\w$.])${name}(?![\w$])`, "g"), `(${value})`);
    }
    files[file] = text;
  }
}

const untrackedFinally = `  try {
    return fn();
  } finally {
    active = prev;
  }
}`;

const untrackedCatch = `  let value: T;

  try {
    value = fn();
  } catch (error) {
    active = prev;
    throw error;
  }
  active = prev;

  return value;
}`;

const callFinally = `

/** \`untracked(() => fn(arg))\` without the closure. */
export function untrackedCall<A, T>(fn: (arg: A) => T, arg: A): T {
  const prev = active;
  active = null;

  try {
    return fn(arg);
  } finally {
    active = prev;
  }
}`;

const callCatch = `

/** \`untracked(() => fn(arg))\` without the closure. */
export function untrackedCall<A, T>(fn: (arg: A) => T, arg: A): T {
  const prev = active;
  active = null;
  let value: T;

  try {
    value = fn(arg);
  } catch (error) {
    active = prev;
    throw error;
  }
  active = prev;

  return value;
}`;

function useUntrackedCall(files) {
  files["index.ts"] = must(files["index.ts"], "  untracked,\n  write,\n} from \"./kernel\";",
    "  untracked,\n  untrackedCall,\n  write,\n} from \"./kernel\";", "index.ts");
  files["index.ts"] = must(files["index.ts"],
    "  set(\n    source,\n    untracked(() => fn((source as unknown as Node).value as T)),\n  );",
    "  set(source, untrackedCall(fn, (source as unknown as Node).value as T));", "index.ts");
}

function catchOnly(files) {
  files["kernel.ts"] = must(files["kernel.ts"], untrackedFinally, untrackedCatch, "kernel.ts");
}

function callOnly(files) {
  files["kernel.ts"] = must(files["kernel.ts"], untrackedFinally, untrackedFinally + callFinally, "kernel.ts");
  useUntrackedCall(files);
}

function catchAndCall(files) {
  files["kernel.ts"] = must(files["kernel.ts"], untrackedFinally, untrackedCatch + callCatch, "kernel.ts");
  useUntrackedCall(files);
}

const spelled = `(value === n.value
      ? value === 0 && 1 / (value as number) !== 1 / (n.value as number)
      : value === value || n.value === n.value)`;

function spelledIs(files) {
  let k = must(files["kernel.ts"], "if (compare(value, n.value) === false) {", `if ${spelled} {`, "kernel.ts", true);
  k = must(k, "const compare = Object.is;\n", "", "kernel.ts");
  files["kernel.ts"] = k;
}

// One commit site at a time: the run's commit in exec, or the commit of a run
// that disposed its own node (disposed, cold in every cell timed here).
const commitSites = {
  exec: "if ((n.gen & SETTLE) === 0) settleDeps(n);\n\n  if (compare(value, n.value) === false) {",
  disposed: "if ((n.flags & Flag.Watch) !== 0) return;\n\n  if (compare(value, n.value) === false) {",
};
const spelledIsAt = (site) => function spelledIsSite(files) {
  const anchor = commitSites[site];
  files["kernel.ts"] = must(files["kernel.ts"], anchor,
    anchor.replace("if (compare(value, n.value) === false) {", `if ${spelled} {`), "kernel.ts");
};

function flatten(files) {
  let k = files["kernel.ts"];
  const trimBody = "if (stack.length > TRIM && top === 0) {\n    if (__STATS__ && stack.length > peak) peak = stack.length;\n    stack.length = KEEP;\n  }";
  k = must(k, "trim();", trimBody, "kernel.ts", true); // call sites only: the definition is "trim(): void"
  const bump = (v) => `{\n    const version = (${v}.ver + 1) & CounterLimit.Mask;\n    if (version === 0) expire(${v});\n    ${v}.ver = version;\n  }`;
  k = must(k, "bump(s);", bump("s"), "kernel.ts", true);
  k = must(k, "bump(n);", bump("n"), "kernel.ts", true);
  const pullRead = `{\n    const nf = n.flags;\n    if ((nf & Flag.Pull) !== 0) {\n      if (__DEV__ && (nf & Flag.Active) !== 0) throw new Error("Cycle detected");\n      if ((nf & Flag.Dirty) !== 0) exec(n);\n      else verify(n, nf);\n    }\n  }`;
  k = must(k, "if ((n.flags & Flag.Pull) !== 0) pull(n);", pullRead, "kernel.ts", true);
  const pullCheck = `{\n          const pf = s.flags;\n          if (__DEV__ && (pf & Flag.Active) !== 0) throw new Error("Cycle detected");\n          if ((pf & Flag.Dirty) !== 0) exec(s);\n          else verify(s, pf);\n        }`;
  k = must(k, "pull(s);", pullCheck, "kernel.ts", true);
  files["kernel.ts"] = k;
}

// Order matters for max: flatten first, so that the inlined trim body's
// TRIM/KEEP are rewritten by literals as well.
export const variants = {
  base: [],
  lit: [literals],
  catch: [catchOnly],
  call: [callOnly],
  fin: [catchAndCall],
  is: [spelledIs],
  isExec: [spelledIsAt("exec")],
  isDisposed: [spelledIsAt("disposed")],
  flat: [flatten],
  max: [flatten, literals, catchAndCall, spelledIs],
};
