// Live 1-bit hero. A 3D scene is drawn into a low-resolution light field with a depth buffer, then
// thresholded with a 4x4 Bayer matrix, so every pixel is either a dot or black, like print halftone.
// At the top of the page a hand (hand.ts) holds a glowing ball, the signal. Scrolling bursts it
// (globe.ts) and sets free the nodes that depend on it. The pieces settle into signal lines that
// stay behind the whole page, and the page's blocks come out of them (dissolve.ts).
// Scrolling back folds everything into the ball again. Past the hero nothing runs unless you scroll.
// Pointer moves the light and the camera; a click writes.
// The graph is real: a reflex-quant signal, five computeds, a sum over them and six effects
// run under the dots. Pulses, flashes and the HUD numbers come from what actually executed.
import { computed, effect, get, signal, update } from "reflex-quant";
import { dissolve } from "./dissolve";
import { N, PLATES, globe, mul, smooth, turn } from "./globe";
import { DUST, dust, hand } from "./hand";
import { still } from "./util";

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const EYE = 5; // camera distance, in ball radii

type V = [number, number, number];
type Pulse = { edge: number; t: number; hit: number; leg: 0 | 1 };
// noise that belongs to the screen, so it does not crawl over a turning ball
const grain = (x: number, y: number) => ((Math.imul(x, 374761393) ^ Math.imul(y, 668265263)) >>> 8 & 1023) / 1023;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

function start(cv: HTMLCanvasElement) {
  const host = cv.closest<HTMLElement>(".hero")!, front = host.querySelector<HTMLElement>(".hero-in")!;
  const ctx = cv.getContext("2d")!, ball = globe(), held = hand(), haze = dust(), scene = new Float32Array(N * 2);
  const article = document.querySelector<HTMLElement>("main article")!;
  if (!still) document.documentElement.classList.add("space");
  const blocks = still ? null : dissolve([...front.querySelectorAll<HTMLElement>(":scope > :is(h1, p)")], [...article.children] as HTMLElement[]);
  let W = 0, H = 0, cell = 3, fold0 = 0, textTop = 0, textEnd = 0; // in cells: height of the first screen, where its text starts and ends
  let img: ImageData, ink: Uint32Array, field = new Float32Array(0), zbuf = new Float32Array(0), trail = new Float32Array(0), lit = new Uint8Array(0), star = new Uint8Array(0);
  let mx = 0.35, my = 0.25, tmx = mx, tmy = my; // light direction source (0..1)
  let q = 0, goal = 0, back = 0, fold = 0, dims = 3;  // scroll: where the ball is, and which way it goes
  const pulses: Pulse[] = [], fired = new Float32Array(6), lift = new Float32Array(PLATES);
  let past = 0, flow = 1, turnAt = 0; // screens scrolled beyond the hero; how fast time runs; where the scroll last turned
  let hop = -1e9, from: V = [0, 0, 1], S = turn(0, 1, 0, 0);

  // ---- the real graph: src -> ring[0..4] -> total, one effect on each computed
  const SHAPES = [(v: number) => v, (v: number) => v >> 1, (v: number) => v % 3, (v: number) => v >> 2, (v: number) => v & 1];
  const stat = { writes: 0, runs: 0, cut: 0, fx: 0 };
  const hit = new Uint8Array(6);                      // which effects ran in the last write
  const src = signal(0);
  const ring = SHAPES.map((f) => computed(() => (stat.runs++, f(get(src)))));
  ring.forEach((c, k) => effect(() => { get(c); stat.fx++; hit[k] = 1; }));
  const total = computed(() => { stat.runs++; let n = 0; for (const c of ring) n += get(c); return n; });
  effect(() => { get(total); stat.fx++; hit[5] = 1; });
  stat.runs = stat.fx = 0;                            // do not count construction
  const NODES = 1 + 6 + 6, EDGES = 5 + 5 + 5 + 1;
  const hint = host.querySelector<HTMLElement>(".hero-hint");
  const hud = host.querySelector<HTMLElement>(".hero-hud");
  const pad = (n: number, w: number) => String(n).padStart(w, "0");
  const showHud = () => {
    if (hud) hud.textContent = `LIVE GRAPH  reflex-quant
WRITE  ${pad(stat.writes, 4)}
RUNS   ${pad(stat.runs, 4)}
CUTOFF ${pad(stat.cut, 4)}
EFFECT ${pad(stat.fx, 4)}
NODES ${NODES}  EDGES ${EDGES}
SPACE  ${dims}D`;
  };
  let visible = true, raf = 0, last = performance.now();
  let clock = 0, busy = true, lastY = -1;

  const resize = () => {
    // as tall as the screen with the browser's bars hidden, so a phone's address bar never resizes it
    cv.style.height = still ? "" : "100lvh";
    const w = document.documentElement.clientWidth, h = still ? front.offsetHeight : Math.max(innerHeight, cv.clientHeight);
    cell = w * h > 3e6 ? 4 : 3;
    const nw = Math.ceil(w / cell), nh = Math.ceil(h / cell), same = nw === W && nh === H;
    W = nw; H = nh; fold0 = Math.min(H, front.offsetHeight / cell);
    const [h1, lede] = [...front.querySelectorAll<HTMLElement>(":scope > :is(h1, p)")];
    textTop = h1.offsetTop / cell; textEnd = (lede.offsetLeft + lede.offsetWidth) / cell;
    cv.style.width = `${W * cell}px`; cv.style.height = `${H * cell}px`;
    if (same) return;
    cv.width = W * cell; cv.height = H * cell;                    // one canvas pixel per CSS pixel, so particles land on the text
    img = ctx.createImageData(cv.width, cv.height); ink = new Uint32Array(img.data.buffer);
    field = new Float32Array(W * H); zbuf = new Float32Array(W * H); trail = new Float32Array(W * H); lit = new Uint8Array(W * H);
    star = Uint8Array.from({ length: W * H }, (_, o) => ((((o % W) * 73856093) ^ (((o / W) | 0) * 19349663)) >>> 0 & 1023) < 2 ? 1 : 0);
  };

  // Where the ball sits: beside the headline at first, in the middle once the headline has left.
  const place = () => {
    const wide = W > fold0 * 1.3, m = smooth(0.05, 0.6, q);
    // beside the text when there is room, above it on a narrow screen
    const R = wide ? Math.min(W * 0.082, fold0 * 0.21) : Math.min(W * 0.2, textTop * 0.27);
    const x = wide ? Math.min(W - R * 1.3, Math.max(W * 0.72, textEnd + R * 2)) : W * 0.45;
    const y = (wide ? fold0 * 0.42 : textTop * 0.5) + (still ? 0 : Math.max(0, host.offsetTop / cell) * (1 - m));
    return { cx: x + (W / 2 - x) * m, cy: y + (H / 2 - y) * m, R: R * (1 + 0.9 * m) };
  };

  const write = (at?: V) => {
    hit.fill(0);
    update(src, (v) => v + 1);                                  // the write; everything below is its trace
    stat.writes++;
    for (let k = 0; k < 5; k++) if (!hit[k]) stat.cut++;        // ran, same value: effect not run
    showHud();
    for (let e = 0; e < 5; e++) pulses.push({ edge: e, t: -e * 0.04, hit: hit[e], leg: 0 });
    // the plates hop in a wave that starts where the ball was touched
    const [x, y, z] = at ?? [-0.4, -0.5, 0.77];
    from = [S[0] * x + S[3] * y + S[6] * z, S[1] * x + S[4] * y + S[7] * z, S[2] * x + S[5] * y + S[8] * z];
    hop = performance.now();
  };

  const frame = (now: number) => {
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    // past the hero time runs only while the page moves, and slows down gently when it stops
    flow += ((visible || scrollY !== lastY ? 1 : 0) - flow) * (1 - Math.exp(-dt * 5));
    const t = (clock += dt * flow), follow = 1 - Math.exp(-dt * 6);
    mx += (tmx - mx) * follow; my += (tmy - my) * follow;

    // ---- scroll
    if (!still) {
      const box = host.getBoundingClientRect(), view = H * cell, next = clamp((scrollY - 4) / (host.offsetTop + box.height - view * 0.6));
      past += (Math.max(0, view * 0.6 - box.bottom) / view - past) * (1 - Math.exp(-dt * 8));
      // a small correction of the scroll does not turn the scene around
      if (back ? next < turnAt : next > turnAt) turnAt = next;
      else if (Math.abs(next - turnAt) > 0.04) { back = next < turnAt ? 1 : 0; turnAt = next; }
      goal = next;
      q += (goal - q) * (1 - Math.exp(-dt * 13));
      if (Math.abs(goal - q) < 0.0004) q = goal;
      fold = q === 0 ? 0 : fold + ((back || smooth(0.45, 0.85, q)) - fold) * (1 - Math.exp(-dt * 6));   // the pieces end up in R^12 either way
      if (fold > 0.997) fold = 1;
      if (hint) hint.style.opacity = String(1 - smooth(0, 0.12, q));
      const d = 3 + Math.round(9 * fold * smooth(0, 0.5, q));
      if (d !== dims) { dims = d; showHud(); }
    }

    const { cx, cy, R } = place(), f = field, whole = 1 - smooth(0, 0.12, q), gone = 1 - smooth(0.55, 0.9, q);
    let lx = (mx - 0.5) * 2.2, ly = (my - 0.5) * 2.2, lz = 0.75;
    const ln = Math.hypot(lx, ly, lz); lx /= ln; ly /= ln; lz /= ln;
    const cam = mul(turn(1, 0, 0, 0.35 - (my - 0.5) * 0.5), turn(0, 1, 0, (mx - 0.5) * 0.7));
    S = mul(cam, turn(0, 1, 0, t * 0.22));
    for (let p = 0; p < PLATES; p++) {
      const c = ball.centre, a = Math.acos(Math.max(-1, Math.min(1, c[p * 3] * from[0] + c[p * 3 + 1] * from[1] + c[p * 3 + 2] * from[2])));
      const u = (now - hop) / 1000 - a * 0.32;
      lift[p] = (u > 0 && u < 0.7 ? 0.2 * Math.sin((u / 0.7) * Math.PI) : 0);
    }
    ball.pose(q, fold, t * 0.6 + past * 1.6, S, lift, ((W / 2 + Math.abs(W / 2 - cx)) / R) * 1.3, ((H / 2 + Math.abs(H / 2 - cy)) / R) * 1.2); // a little wider than the screen

    // ---- glow behind everything; it flares as the ball opens
    const flare = smooth(0, 0.08, q) * (1 - smooth(0.1, 0.5, q)) * (1 - fold), glow = (0.1 * whole + 0.4 * flare) * gone, wideGlow = (3.2 - 1.2 * flare) / R;
    if (glow < 0.02) f.fill(0);
    else for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o++) {
      const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) - R;
      f[o] = d > R * 2 ? 0 : Math.max(0, glow * Math.exp(-Math.max(0, d) * wideGlow) - 0.02);
    }
    zbuf.fill(-1e9);

    // ---- the nodes, set free by the burst
    const free = smooth(0.02, 0.25, q) * gone;
    const nodes = Array.from({ length: 6 }, (_, k) => {
      const a = t * (0.16 + 0.03 * k) * (k % 2 ? 1 : -1) + k * 1.9, tilt = 0.5 * Math.sin(k * 2.3), rr = (k === 5 ? 2.15 : 1.5 + 0.11 * k) * (1 + q * 3);
      const x = Math.cos(a) * rr, z0 = Math.sin(a) * rr, y = z0 * Math.sin(tilt) + (k === 5 ? 0.35 : 0), z = z0 * Math.cos(tilt);
      return { x: cam[0] * x + cam[1] * y + cam[2] * z, y: cam[3] * x + cam[4] * y + cam[5] * z, z: cam[6] * x + cam[7] * y + cam[8] * z, r: k === 5 ? 0.2 : 0.12 + 0.025 * (k % 3) };
    });

    // ---- solid points: the ball and the hand share one depth buffer
    const splat = (px: number, py: number, z: number, v: number, n: number) => {
      for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
        const X = px + a, Y = py + b;
        if (X >= W || Y >= H) continue;
        const o = Y * W + X;
        if (z > zbuf[o]) { zbuf[o] = z; f[o] = v; }
      }
    };
    const { pos, nrm, seam, chaos, plate } = ball, step = R * Math.sqrt((4 * Math.PI) / N) * 1.3, loose = fold * smooth(0, 0.25, q), crack = smooth(0, 0.04, q);
    const hx = 0.28, hy = -0.12, hz = Math.sqrt(1 - hx * hx - hy * hy); // where the ball glows brightest
    for (let i = 0, j = 0; i < N; i++, j += 3) {
      const x = pos[j], y = pos[j + 1], z = pos[j + 2];
      if (z > EYE * 0.85) { scene[i * 2] = W * cell / 2; scene[i * 2 + 1] = -50; continue; } // flew past the camera
      const s = EYE / (EYE - z), fx = cx + x * R * s, fy = cy + y * R * s, px = fx | 0, py = fy | 0;
      scene[i * 2] = fx * cell; scene[i * 2 + 1] = fy * cell;
      if (fx < 0 || fy < 0 || px >= W || py >= H) continue;
      if (chaos[i] < loose) { f[py * W + px] += 0.42 + 0.25 * Math.max(-1, Math.min(1, z)); continue; } // on its way through R^12: light adds up
      const nx = nrm[j], ny = nrm[j + 1], nz = nrm[j + 2];
      // whole: lit from inside, with one worn patch. broken: plates lit from outside and from the core
      const spot = Math.max(0, nx * hx + ny * hy + nz * hz);
      let glowing = 0.36 + 0.7 * spot ** 5 + 0.25 * spot - 0.3 * smooth(0.45, 0.95, ny) + lift[plate[i]] * 1.5;
      const worn = 1 - Math.hypot((nx - 0.2) / 0.5, (ny - 0.52 + 0.25 * nx) / 0.26);
      if (nz > 0 && worn > 0 && grain(px, py) < (0.25 + worn * 0.9) * (1 - crack)) glowing = 0.02;
      const lam = nx * lx + ny * ly + nz * lz;
      // plates glow on both faces while they are close together, so a turned one is not a dark hole
      let v = glowing * whole + (1 - whole) * (0.05 + 0.4 * (1 - smooth(0.15, 0.45, q)) + (0.82 + 0.06 * ((plate[i] * 7) % 5)) * Math.max(0, lam) ** 1.1 + (nz > 0 ? 0.3 * (1 - nz) ** 4 : 0.55 * flare));
      if (seam[i]) v += (0.06 + 0.9 * flare - v) * crack;
      splat(px, py, z, v, Math.min(5, Math.max(1, Math.ceil(step * s - 0.2))));
    }
    const grip = 1 - smooth(0.01, 0.3, q);
    held.grow(still ? 1e6 : 2200);
    if (grip > 0) {
      const blow = smooth(0, 0.3, q), sway = mul(turn(1, 0, 0, -(my - 0.5) * 0.16), turn(0, 1, 0, (mx - 0.5) * 0.2)), n0 = Math.max(1, Math.round(R / 26));
      for (let i = 0, j = 0; i < held.count; i++, j += 3) {
        const c = held.chaos[i];
        if (c > grip * 1.5) continue;
        const a = held.pos[j], b = held.pos[j + 1], d = held.pos[j + 2], out = 1 + blow * (0.4 + c * 2.2);
        const x = (sway[0] * a + sway[1] * b + sway[2] * d) * out, y = (sway[3] * a + sway[4] * b + sway[5] * d) * out, z = (sway[6] * a + sway[7] * b + sway[8] * d) * out;
        if (z > EYE * 0.8) continue;
        const s = EYE / (EYE - z), px = (cx + x * R * s) | 0, py = (cy + y * R * s) | 0;
        if (px < 0 || py < 0 || px >= W || py >= H) continue;
        // lit by the ball it holds, and a little from the front
        const r = Math.hypot(a, b, d), nx = held.nrm[j], ny = held.nrm[j + 1], nz = held.nrm[j + 2], toward = -(nx * a + ny * b + nz * d) / r;
        const v = (1.05 * Math.max(0, toward * 0.9 + 0.1)) / (0.45 + 0.26 * r * r) + 0.5 * Math.max(0, nz * 0.42 - ny * 0.45 + nx * 0.4) * Math.exp(-(r - 1) * 0.2);
        splat(px, py, z, v * (0.82 + 0.36 * c) * Math.exp(-Math.max(0, r - 3.4) * 0.7), n0);
      }
    }

    // ---- small things in space, hidden by whatever is in front of them
    const dot = (x: number, y: number, z: number, v: number, w = 0) => {
      const s = EYE / (EYE - z), px = cx + x * R * s, py = cy + y * R * s;
      for (let Y = (py - w) | 0; Y <= py + w; Y++) for (let X = (px - w) | 0; X <= px + w; X++) {
        if (X < 0 || Y < 0 || X >= W || Y >= H || z < zbuf[Y * W + X]) continue;
        f[Y * W + X] += w ? v * Math.exp(-((X - px) ** 2 + (Y - py) ** 2) / 3) : v;
      }
    };
    if (grip > 0) {
      haze.move(t);
      const p = haze.pos, out = 1 + smooth(0, 0.3, q) * 2.5;
      for (let i = 0; i < DUST; i++) dot(p[i * 3] * out, p[i * 3 + 1] * out, Math.min(3, p[i * 3 + 2] * out), haze.glow[i] * grip);
    }
    const orb = (c: { x: number; y: number; z: number }, r: number, shade: (nx: number, ny: number, nz: number) => number, halo: number) => {
      if (c.z > EYE * 0.8) return;
      const s = EYE / (EYE - c.z), px = cx + c.x * R * s, py = cy + c.y * R * s, pr = Math.max(0.5, r * R * s), e = pr * 2.4;
      for (let Y = Math.max(0, (py - e) | 0); Y <= Math.min(H - 1, py + e); Y++) for (let X = Math.max(0, (px - e) | 0); X <= Math.min(W - 1, px + e); X++) {
        const nx = (X - px) / pr, ny = (Y - py) / pr, d2 = nx * nx + ny * ny, o = Y * W + X;
        if (d2 >= 1) { if (c.z > zbuf[o]) f[o] += halo * Math.exp(-(Math.sqrt(d2) - 1) * 3.2); continue; }
        const nz = Math.sqrt(1 - d2), z = c.z + nz * r;
        if (z > zbuf[o]) { zbuf[o] = z; f[o] = shade(nx, ny, nz); }
      }
    };
    if (flare > 0.01) orb({ x: 0, y: 0, z: 0 }, 0.75 * (1 - smooth(0.02, 0.5, q)), (_x, _y, nz) => 0.5 + 0.8 * nz, 0.5 * flare); // the core
    nodes.forEach((n, k) => {
      fired[k] *= 0.95;
      if (free > 0.02) orb(n, n.r * free * (1 + fired[k] * 0.4), (x, y, z) => (0.1 + 0.85 * Math.max(0, x * lx + y * ly + z * lz) + fired[k] * 0.6) * free, (0.1 + fired[k] * 0.6) * free);
    });
    const zero = { x: 0, y: 0, z: 0 }, ends = (edge: number, leg: 0 | 1) => leg === 0 ? [zero, nodes[edge]] : [nodes[edge], nodes[5]];
    if (free > 0.02) for (const leg of [0, 1] as const) for (let k = 0; k < 5; k++) {
      const [a, b] = ends(k, leg), n = (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) * R / 3) | 0;
      for (let i = 1; i < n; i++) { const u = i / n; dot(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, a.z + (b.z - a.z) * u, (leg ? 0.22 : 0.5) * free * (1 - 0.9 * loose)); }
    }
    // pulses along edges: a write reaching each dependent
    for (let k = pulses.length - 1; k >= 0; k--) {
      const p = pulses[k]; p.t += dt * 0.6;
      if (p.t >= 1) {
        pulses.splice(k, 1);
        if (p.leg === 0) {
          fired[p.edge] = p.hit ? 1 : 0.3;                       // cutoff: a dim blink, no flash
          if (p.hit) pulses.push({ edge: p.edge, t: 0, hit: hit[5], leg: 1 });
        } else fired[5] = Math.max(fired[5], p.hit ? 1 : 0.3);
      } else if (p.t > 0) {
        const [a, b] = ends(p.edge, p.leg), u = p.t;
        dot(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u, a.z + (b.z - a.z) * u, 1.4 * free, 3);
      }
    }
    // the fold leaves short trails
    const keep = 0.7 * Math.min(1, loose * 2);
    const calmer = 0.65 * (1 - smooth(0, 0.03, q)) * (still ? 0 : 1); // at rest, frames blend into each other
    for (let o = 0; o < f.length; o++) { const b = trail[o], v = b * keep; f[o] = Math.max(v, f[o] + (b - f[o]) * calmer); trail[o] = f[o]; }

    // ---- dither to dots, with a few fixed stars
    ink.fill(0);
    // behind the article the same dots are kept dark, darkest under the text
    const calm = smooth(0.82, 1, q), gray = (v: number) => { v |= 0; return 0xff000000 | (v << 16) | (v << 8) | v; };
    const open = gray(238 - 170 * calm), under = gray(238 - 212 * calm), col = article.getBoundingClientRect(), x0 = (col.left - 24) / cell, x1 = (col.right + 24) / cell;
    const menu = still ? 0 : host.getBoundingClientRect().top / cell - 5; // no dots under the menu
    const cw = W * cell;
    for (let y = 0, o = 0; y < H; y++) for (let x = 0; x < W; x++, o++) {
      let v = y < menu && x > x0 && x < x1 ? 0 : f[o];
      if (star[o] && v < 0.5 && (x < x0 || x > x1)) v += 0.5;
      // a dot switches only on a clear change, so nothing flickers around its threshold
      if (!(lit[o] = v > BAYER[(y & 3) * 4 + (x & 3)] + (lit[o] ? -0.03 : 0.03) ? 1 : 0)) continue;
      const at = y * cell * cw + x * cell, tone = x > x0 && x < x1 ? under : open;
      for (let j = 0; j < cell - 1; j++) for (let i = 0; i < cell - 1; i++) ink[at + j * cw + i] = tone;
    }
    if (blocks) busy = blocks(ink, cw, cv.height, scene, now, dt);
    ctx.putImageData(img, 0, 0);
  };

  // In the hero: 30 fps at rest, every frame in motion. Past it: only while the page moves.
  let odd = false;
  const loop = (now: number) => {
    odd = !odd;
    const moving = busy || scrollY !== lastY || q !== goal || (!visible && flow > 0.02);
    visible = host.getBoundingClientRect().bottom > 0;
    if (moving || (visible && odd)) frame(now);
    lastY = scrollY;
    raf = moving || visible ? requestAnimationFrame(loop) : 0;
  };
  const kick = () => { if (!raf && !still) raf = requestAnimationFrame(loop); };

  resize();
  if (still) frame(last + 16); else kick();
  addEventListener("scroll", kick, { passive: true });
  addEventListener("resize", () => { resize(); frame(performance.now()); busy = true; kick(); });
  host.addEventListener("pointermove", (e) => {
    const r = cv.getBoundingClientRect();
    tmx = (e.clientX - r.left) / r.width; tmy = (e.clientY - r.top) / r.height;
  });
  host.addEventListener("pointerleave", () => { tmx = 0.35; tmy = 0.25; });
  host.addEventListener("click", (e) => {
    if ((e.target as Element).closest("a")) return;
    const r = cv.getBoundingClientRect(), g = place();
    let x = (((e.clientX - r.left) / r.width) * W - g.cx) / g.R, y = (((e.clientY - r.top) / r.height) * H - g.cy) / g.R;
    const d = Math.max(1, Math.hypot(x, y)); x /= d; y /= d;
    write([x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))]);
    if (still) frame(performance.now());
  });
  showHud();
  if (!still) setTimeout(() => write(), 900);
  // heartbeat: the graph takes a write every few seconds while it is on screen
  if (!still) setInterval(() => { if (visible && !document.hidden) write(); }, 6000);
}

document.querySelectorAll<HTMLCanvasElement>(".hero-cv").forEach(start);
