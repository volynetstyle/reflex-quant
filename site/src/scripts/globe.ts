// The homepage globe: points with one rest pose, a ball of plates, and two ways to leave it.
// Both are pure functions of `q` (0 = whole, 1 = gone), so scrolling scrubs them:
//   burst  the plates fly apart and tumble, each as a rigid piece
//   fold   the ball unrolls into 24 signal lines. A point of a line has twelve coordinates: its
//          place along and across, and five circles that turn; the screen shows their shadow
// `fold` (0..1) mixes the two. At q = 0 they agree, so the mix may change freely.
import { rng } from "./util";

const STRANDS = 24, LONG = innerWidth < 700 ? 480 : 1024;
export const N = STRANDS * LONG;
export const PLATES = 150;
const TAU = Math.PI * 2;

export const smooth = (a: number, b: number, x: number) => { const u = Math.min(1, Math.max(0, (x - a) / (b - a))); return u * u * (3 - 2 * u); };

// Five waves: turns along a line, shift between neighbouring lines, height, speed.
const WAVES = [[0.8, 1.1, 0.2, 0.5], [1.4, -0.8, 0.13, -0.7], [2.3, 1.9, 0.07, 0.9], [3.7, -1.3, 0.035, -1.3], [5.9, 2.3, 0.015, 1.7]];

/** The 3D shadow of R^12, as three rows. `t` turns the five circles; `w` and `h` fit the screen. */
export function shadow(t: number, w: number, h: number) {
  const out = new Float64Array(36);
  out[0] = w; out[13] = h; out[25] = 0.35;
  WAVES.forEach(([, , high, speed], m) => {
    const c = high * Math.cos(t * speed), s = high * Math.sin(t * speed), o = 2 + m * 2;
    out[12 + o] = c; out[13 + o] = -s; out[24 + o] = s * 2; out[25 + o] = c * 2;
  });
  return out;
}

/** Row-major 3x3 rotation about a unit axis. */
export function turn(x: number, y: number, z: number, a: number) {
  const c = Math.cos(a), s = Math.sin(a), d = 1 - c;
  return [c + x * x * d, x * y * d - z * s, x * z * d + y * s, y * x * d + z * s, c + y * y * d, y * z * d - x * s, z * x * d - y * s, z * y * d + x * s, c + z * z * d];
}
export function mul(a: ArrayLike<number>, b: ArrayLike<number>) {
  const o = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return o;
}

export function globe() {
  const rand = rng(1912);
  const home = new Float32Array(N * 3);                 // unit normals of the ball
  const depth = new Float32Array(N);                    // radius: less than 1 on the side walls of a plate
  const plate = new Uint8Array(N), seam = new Uint8Array(N);
  const chaos = new Float32Array(N), line = new Float32Array(N * 12);

  // ball: a Fibonacci lattice, cut into plates around random centres
  const centre = new Float32Array(PLATES * 3), spin = new Float32Array(PLATES * 5); // axis, angle, speed
  const dir = (o: Float32Array, at: number, z: number, a: number) => { const r = Math.sqrt(1 - z * z); o[at] = r * Math.cos(a); o[at + 1] = r * Math.sin(a); o[at + 2] = z; };
  for (let p = 0; p < PLATES; p++) {
    dir(centre, p * 3, 1 - (2 * (p + 0.5)) / PLATES, p * 2.39996 + rand() * 0.5);
    dir(spin, p * 5, rand() * 2 - 1, rand() * TAU);
    spin[p * 5 + 3] = (rand() - 0.5) * 9; spin[p * 5 + 4] = 1.1 + rand() ** 2 * 4.2;
  }
  for (let i = 0; i < N; i++) {
    dir(home, i * 3, 1 - (2 * (i + 0.5)) / N, i * 2.399963229728653);
    let a = -2, b = -2, next = 0;
    for (let p = 0; p < PLATES; p++) {
      const d = home[i * 3] * centre[p * 3] + home[i * 3 + 1] * centre[p * 3 + 1] + home[i * 3 + 2] * centre[p * 3 + 2];
      if (d > a) { b = a; next = plate[i]; a = d; plate[i] = p; } else if (d > b) { b = d; next = p; }
    }
    const u = plate[i] * 3, v = next * 3;                 // distance to the border between the two plates
    seam[i] = (a - b) / Math.hypot(centre[u] - centre[v], centre[u + 1] - centre[v + 1], centre[u + 2] - centre[v + 2]) < 0.017 ? 1 : 0;
    depth[i] = seam[i] ? 0.84 + 0.12 * rand() : 1;
    chaos[i] = rand();
  }

  // lines: each belt of latitude unrolls into one, and longitude runs along it
  for (let n = 0; n < STRANDS; n++) {
    const belt = Array.from({ length: LONG }, (_, k) => n * LONG + k), az = (i: number) => Math.atan2(home[i * 3 + 1], home[i * 3]);
    belt.sort((a, b) => az(a) - az(b)).forEach((i, k) => {
      const u = (2 * (k + 0.5)) / LONG - 1, v = (2 * (n + 0.5)) / STRANDS - 1;
      line[i * 12] = u; line[i * 12 + 1] = v;
      WAVES.forEach(([along, across], m) => { const a = Math.PI * along * u + across * v * 1.6; line[i * 12 + 2 + m * 2] = Math.cos(a); line[i * 12 + 3 + m * 2] = Math.sin(a); });
    });
  }

  const pos = new Float32Array(N * 3), nrm = new Float32Array(N * 3);
  const A = new Float32Array(PLATES * 12);

  /** Fill `pos` and `nrm`. `S` turns the ball, `lift[p]` raises a plate, `t` is in seconds, `w` x `h` the half screen. */
  function pose(q: number, fold: number, t: number, S: number[], lift: Float32Array, w: number, h: number) {
    const open = smooth(0, 0.05, q), b = q ** 1.35, drift = smooth(0, 0.2, q) * t * 0.12, dust = smooth(0.3, 1, q) * 1.6;
    for (let p = 0; p < PLATES; p++) {
      const cx = centre[p * 3], cy = centre[p * 3 + 1], cz = centre[p * 3 + 2], o = p * 5, turns = spin[o + 3];
      const T = turn(spin[o], spin[o + 1], spin[o + 2], turns * (b + drift * 0.4)), m = mul(S, T), far = 1 + lift[p] + b * spin[o + 4];
      const dx = cx * far - (T[0] * cx + T[1] * cy + T[2] * cz), dy = cy * far - (T[3] * cx + T[4] * cy + T[5] * cz), dz = cz * far - (T[6] * cx + T[7] * cy + T[8] * cz);
      for (let k = 0; k < 9; k++) A[p * 12 + k] = m[k];
      for (let r = 0; r < 3; r++) A[p * 12 + 9 + r] = S[r * 3] * dx + S[r * 3 + 1] * dy + S[r * 3 + 2] * dz;
    }
    const mixed = fold > 0.001 && q > 0;
    const k = smooth(0, 0.5, q), keep = 1 - k, M = shadow(t, w, h);
    if (fold === 1 && k === 1) {                          // settled into lines: nothing of the ball is left to compute
      for (let i = 0, j = 0, o = 0; i < N; i++, j += 3) {
        let X = 0, Y = 0, Z = 0;
        for (let m = 0; m < 12; m++, o++) { const c = line[o]; X += c * M[m]; Y += c * M[12 + m]; Z += c * M[24 + m]; }
        pos[j] = X; pos[j + 1] = Y; pos[j + 2] = Z;
      }
      return;
    }
    for (let i = 0, j = 0; i < N; i++, j += 3) {
      const o = plate[i] * 12, nx = home[j], ny = home[j + 1], nz = home[j + 2], d = 1 - open * (1 - depth[i]);
      const ux = A[o] * nx + A[o + 1] * ny + A[o + 2] * nz, uy = A[o + 3] * nx + A[o + 4] * ny + A[o + 5] * nz, uz = A[o + 6] * nx + A[o + 7] * ny + A[o + 8] * nz;
      const loose = 1 + dust * chaos[i] * chaos[i];
      let x = (ux * d + A[o + 9]) * loose, y = (uy * d + A[o + 10]) * loose, z = (uz * d + A[o + 11]) * loose;
      if (mixed) {
        const r = keep * d;
        let X = 0, Y = 0, Z = 0;
        for (let m = 0, o = i * 12; m < 12; m++, o++) { const c = line[o]; X += c * M[m]; Y += c * M[12 + m]; Z += c * M[24 + m]; }
        x += fold * (r * (S[0] * nx + S[1] * ny + S[2] * nz) + k * X - x);
        y += fold * (r * (S[3] * nx + S[4] * ny + S[5] * nz) + k * Y - y);
        z += fold * (r * (S[6] * nx + S[7] * ny + S[8] * nz) + k * Z - z);
      }
      pos[j] = x; pos[j + 1] = y; pos[j + 2] = z;
      nrm[j] = ux; nrm[j + 1] = uy; nrm[j + 2] = uz;
    }
  }
  return { pos, nrm, plate, seam, chaos, centre, pose };
}
