// One tooltip for every chart: an element with data-tip="title|line|line" inside [data-tips].
const tip = Object.assign(document.createElement("div"), { className: "tip", hidden: true });
tip.setAttribute("aria-hidden", "true");                  // the same text is each mark's label
document.body.append(tip);
const show = (t: Element | null) => {
  const el = t?.closest<SVGElement>("[data-tip]");
  if (!el) { tip.hidden = true; return; }
  tip.replaceChildren(...el.dataset.tip!.split("|").map((s, i) => Object.assign(document.createElement(i ? "span" : "b"), { textContent: s })));
  tip.hidden = false;
  const r = el.getBoundingClientRect(), w = tip.offsetWidth;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))}px`;
  tip.style.top = `${Math.max(8, r.top - tip.offsetHeight - 6)}px`;
};
document.querySelectorAll("[data-tips]").forEach((c) => {
  c.addEventListener("pointerover", (e) => show(e.target as Element));
  c.addEventListener("pointerleave", () => show(null));
  c.addEventListener("focusin", (e) => show(e.target as Element));
  c.addEventListener("focusout", () => show(null));
});
addEventListener("scroll", () => show(null), { passive: true });
