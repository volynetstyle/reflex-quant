// The dead effect, with alien-signals alone.
import { signal, computed, effect } from "alien-signals";

const price = signal("10");
const coupon = signal(0);
const total = computed(() => {
  const n = Number(price());
  if (Number.isNaN(n)) throw new Error("bad price");
  return n * 2;
});

let runs = 0;
effect(() => {
  runs++;
  coupon();
  try {
    console.log("render", total());
  } catch {
    console.log("render error state");
  }
});

try {
  price("1O"); // typo: letter O
} catch (e) {
  console.log("write threw:", e.message);
}
price("20"); // fixed
for (let i = 1; i <= 1000; i++) coupon(i); // never failed
console.log(`total is ${total()}, effect ran ${runs} time(s)`);
