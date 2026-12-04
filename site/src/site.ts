import { BASE, SITE } from "./config.mjs";

export { pageUpdated } from "./config.mjs";
export const ORIGIN = SITE + BASE;
export const REPO = "https://github.com/volynetstyle/reflex-quant";
export const BLOB = `${REPO}/blob/main`;
export const NPM = "https://www.npmjs.com/package/reflex-quant";
export const AUTHOR = { "@type": "Person", name: "Andrii Volynets", url: "https://github.com/volynetstyle" };

/** Site path ("/benchmarks/") -> root-relative href under the base ("/reflex-quant/benchmarks/"). */
export const href = (path: string) => BASE + path;
/** Site path -> absolute URL, for canonical, Open Graph and JSON-LD. */
export const abs = (path: string) => ORIGIN + path;

// Reading order: learn the machine, see it behave, then the evidence. An empty entry is a group break.
export const NAV: [string, string][] = [
  ["/", "Reflex Quant"],
  ["/javascript-signals-runtime/", "Signals runtime"],
  ["/dynamic-dependency-tracking/", "Dependency tracking"],
  ["/reactive-runtime-anatomy/", "Anatomy"],
  ["", ""],
  ["/game-of-life/", "Game of Life"],
  ["/fireflies/", "Fireflies"],
  ["/constraints/", "Constraints"],
  ["", ""],
  ["/benchmarks/", "Benchmarks"],
  ["/alien-signals-comparison/", "vs alien-signals"],
  ["/vue-reactivity-comparison/", "vs Vue reactivity"],
];

export const SOFTWARE = {
  "@type": "SoftwareSourceCode",
  "@id": `${ORIGIN}/#software`,
  name: "Reflex Quant",
  alternateName: "reflex-quant",
  description:
    "A tiny, high-performance JavaScript and TypeScript signals library with exact dynamic dependency tracking, glitch-free propagation, stack-safe execution and defined failure semantics.",
  codeRepository: REPO,
  programmingLanguage: ["TypeScript", "JavaScript"],
  runtimePlatform: "JavaScript",
  license: "https://opensource.org/licenses/MIT",
  author: AUTHOR,
  sameAs: [REPO, NPM],
  keywords: "javascript signals, fine-grained reactivity, reactive programming, computed, effect, dependency tracking",
};

export const EXAMPLE = [
  'import { computed, effect, read, set, signal } from "reflex-quant";',
  "",
  "const seats = signal(2);",
  "const promo = signal(false);",
  "const percent = signal(50);",
  "const total = computed(() =>",
  "  read(promo) ? read(seats) * 60 * (1 - read(percent) / 100) : read(seats) * 60);",
  "",
  'effect(() => console.log("€" + read(total))); // €120',
  "set(percent, 25);  // nothing runs: no code, so percent was never read",
  "set(promo, true);  // €90   total now depends on percent too",
  "set(percent, 50);  // €60",
  "set(promo, false); // €120  and percent is dropped again",
  "set(percent, 90);  // nothing runs",
].join("\n");

export type Faq = [question: string, answer: string][];
