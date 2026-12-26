// The site explains the kernel it ships (reflex-quant in site/package.json), whose edges carry versions. The labs that
// predict its counters can be checked against src/ only while src/ is that kernel.
import { readFileSync } from "node:fs";
import path from "node:path";

export function describes(Q, what) {
  if ("witness" in Q.signal(0)) return true;
  const shipped = JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../node_modules/reflex-quant/package.json"), "utf8")).version;
  console.log(`${what}: SKIPPED, src/ is not the kernel of reflex-quant ${shipped} that the site describes`);
  return false;
}
