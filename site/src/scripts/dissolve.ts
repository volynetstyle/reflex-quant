// Blocks of the page that come together out of particles and fall apart into them again.
// The real text is always in the document; this only drives its opacity and draws the particles
// between it and the scene behind (each particle flies to or from a point of that scene).
// How whole a block is depends only on where it stands, so nothing changes while the page is still
// and small scrolls never make it blink. It starts forming a little before it reaches the screen,
// and is whole once about half of it (or a tenth of the screen) is in view. The particles take
// longer than the text: they keep flying into a block that can already be read, and settle as soon
// as the scroll pauses.
import { smooth } from "./globe";

type Block = { el: HTMLElement; intro: boolean; wait: number; k: number; dust: number; shown: number; pts: Float32Array | null; asked: boolean };
const STEP = 2, MOST = 4500;

/** Where a block has ink: x, y, brightness, random, per particle. */
function sample(el: HTMLElement, box: DOMRect) {
  const cv = document.createElement("canvas"), w = (cv.width = Math.ceil(box.width / STEP)), h = (cv.height = Math.ceil(Math.min(box.height, 1600) / STEP));
  if (!w || !h) return new Float32Array(0);
  const c = cv.getContext("2d", { willReadFrequently: true })!;
  c.setTransform(1 / STEP, 0, 0, 1 / STEP, -box.left / STEP, -box.top / STEP);
  for (const e of [el, ...el.querySelectorAll<HTMLElement>("*")].slice(0, 700)) {
    const r = e.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    if (e instanceof HTMLCanvasElement) { c.drawImage(e, r.left, r.top, r.width, r.height); continue; }
    const s = getComputedStyle(e);
    if (e instanceof SVGElement) { if (e.tagName === "rect") { c.strokeStyle = "#999"; c.strokeRect(r.left, r.top, r.width, r.height); } continue; }
    c.fillStyle = s.backgroundColor; c.fillRect(r.left, r.top, r.width, r.height);
    c.fillStyle = s.borderTopColor;
    const b = parseFloat(s.borderTopWidth), d = parseFloat(s.borderBottomWidth), l = parseFloat(s.borderLeftWidth), g = parseFloat(s.borderRightWidth);
    if (b) c.fillRect(r.left, r.top, r.width, b); if (d) c.fillRect(r.left, r.bottom - d, r.width, d);
    if (l) c.fillRect(r.left, r.top, l, r.height); if (g) c.fillRect(r.right - g, r.top, g, r.height);
  }
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const s = getComputedStyle(n.parentElement!);
    c.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    c.fillStyle = n.parentElement instanceof SVGElement ? s.fill : s.color;
    for (const m of n.nodeValue!.matchAll(/\S+/g)) {
      range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
      const r = range.getBoundingClientRect(), word = s.textTransform === "uppercase" ? m[0].toUpperCase() : m[0], t = c.measureText(word);
      if (!r.width || !t.width) continue;
      c.save();
      c.translate(r.left, r.top + (r.height + t.fontBoundingBoxAscent - t.fontBoundingBoxDescent) / 2);
      c.scale(r.width / t.width, 1); c.fillText(word, 0, 0); c.restore();
    }
  }
  const d = c.getImageData(0, 0, w, h).data, out: number[] = [];
  for (let i = 0; i < w * h; i++) {
    const v = ((d[i * 4] * 0.3 + d[i * 4 + 1] * 0.6 + d[i * 4 + 2] * 0.1) * d[i * 4 + 3]) / 65025;
    if (v > 0.16) out.push((i % w) * STEP, ((i / w) | 0) * STEP, Math.min(1, v * 1.5), Math.random());
  }
  const skip = out.length / 4 / MOST;
  return new Float32Array(skip <= 1 ? out : out.filter((_, i) => ((i >> 2) % Math.ceil(skip)) === 0));
}

const later: (f: () => void) => void = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 400 }) : (f) => setTimeout(f, 30);

export function dissolve(intro: HTMLElement[], rest: HTMLElement[]) {
  const born = performance.now();
  const blocks: Block[] = [...intro, ...rest].map((el, i) => ({
    el, intro: i < intro.length, wait: i < intro.length && scrollY < 40 ? born + 900 + i * 180 : 0, k: 0, dust: 0, shown: -1, pts: null, asked: false,
  }));
  let lastY = scrollY, moved = born;

  /** Advance and draw. `scene` holds screen positions (x, y) to fly from. Returns whether anything still moves. */
  return function draw(ink: Uint32Array, cw: number, ch: number, scene: Float32Array, now: number, dt: number) {
    const vh = innerHeight, n = scene.length / 2, jump = Math.abs(scrollY - lastY) > vh * 0.6, focus = document.activeElement;
    if (scrollY !== lastY) moved = now;
    let busy = now - moved < 250;
    lastY = scrollY;
    const boxes = blocks.map((b) => b.el.getBoundingClientRect());   // read everything, then write
    blocks.forEach((b, id) => {
      const r = boxes[id], near = r.height > 0 && r.bottom > -vh && r.top < vh * 2;
      if (!near) { b.pts = null; b.asked = false; }
      else if (!b.asked) { b.asked = true; later(() => { b.pts = sample(b.el, b.el.getBoundingClientRect()); }); }  // prepared before it is needed
      const part = Math.min(r.height, vh * 0.2) * 0.55 || 1, spare = vh * 0.08;
      let goal = Math.min(b.intro ? 1 : (vh + spare - r.top) / (part + spare), (r.bottom + spare) / (part + spare));
      if (focus !== document.body && b.el.contains(focus)) goal = 1;
      if (now < b.wait && scrollY < 40) { goal = 0; busy = true; }
      goal = Math.min(1, Math.max(0, goal));
      const step = dt * (b.wait && b.k < 1 && scrollY < 40 ? 1.6 : 6);
      b.k = jump ? goal : b.k + Math.max(-step, Math.min(step, goal - b.k));
      if (b.k === 1) b.wait = 0;
      if (b.k !== goal) busy = true;
      const show = Math.round(smooth(0.3, 0.9, b.k) * 50) / 50;
      if (show !== b.shown) { b.shown = show; b.el.style.opacity = show === 1 ? "" : String(show); }
      // the dust around it: arrives once per visit, leaves with the block at the top edge
      if (r.top > vh + spare) b.dust = 0;
      else if (b.dust < 1) {
        const at = b.intro ? b.k : jump ? 1 : busy && now - moved < 250 ? (vh + spare - r.top) / (vh * 0.42) : 1;
        b.dust = Math.min(1, Math.max(b.dust, Math.min(at, b.dust + dt * 2.2)));
        if (near && b.dust < 1) busy = true;
      }
      const fly = Math.min(b.dust, Math.max(0, (r.bottom + spare) / (vh * 0.24)));
      if (fly <= 0 || fly >= 1 || r.bottom < -spare) return;
      const p = b.pts;
      if (!p) return;
      const stay = 1 - smooth(0.8, 1, fly), landed = b.k > 0.8 ? 0.015 : -1;
      for (let i = 0, j = (id * 4801) % n; i < p.length; i += 4, j = (j + 7919) % n) {
        const rnd = p[i + 3];
        if (rnd > stay) continue;
        const e = 1 - Math.min(1, Math.max(0, fly * 1.6 - rnd * 0.5)), f = e * e * (3 - 2 * e), tx = r.left + p[i], ty = r.top + p[i + 1];
        if (f < landed) continue;                                // it has become the text
        const dx = scene[j * 2] - tx, dy = scene[j * 2 + 1] - ty, arc = Math.sin(f * Math.PI) * 0.18;
        const x = (tx + dx * f - dy * arc) | 0, y = (ty + dy * f + dx * arc) | 0;
        if (x < 0 || y < 0 || x >= cw - 1 || y >= ch - 1) continue;
        const v = (80 + 158 * p[i + 2] * (1 - 0.35 * f)) | 0, o = y * cw + x;
        ink[o] = ink[o + 1] = ink[o + cw] = ink[o + cw + 1] = 0xff000000 | (v << 16) | (v << 8) | v;
      }
    });
    return busy;
  };
}
