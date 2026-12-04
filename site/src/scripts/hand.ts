// The hand that holds the homepage globe, and the dust the globe sheds.
// Units are ball radii, x right, y down, z towards the viewer, the ball at the origin.
// The hand is a signed distance field of tapered bones. Points are dropped near it and slid onto
// the surface, so it is a point cloud like everything else in the scene and can blow away.
import { rng } from "./util";

type Bone = [ax: number, ay: number, az: number, ar: number, bx: number, by: number, bz: number, br: number];
const small = innerWidth < 700;
export const HAND = small ? 9000 : 26000, DUST = small ? 2600 : 7000;

// An open hand seen from the side: palm up, fingers curled, forearm leaving to the lower right.
// Joints are [x, y, z, radius]; the little finger is nearest to the viewer.
type Joint = [number, number, number, number];
const FINGERS: Joint[][] = [
  [[0.26, 1.43, 0.5, 0.27], [-0.55, 1.27, 0.62, 0.205], [-0.9, 0.86, 0.62, 0.185], [-1.07, 0.46, 0.55, 0.145]],
  [[0.02, 1.53, 0.12, 0.29], [-0.98, 1.31, 0.2, 0.22], [-1.36, 0.8, 0.2, 0.195], [-1.46, 0.3, 0.14, 0.15]],
  [[-0.1, 1.5, -0.27, 0.29], [-1.28, 1.24, -0.22, 0.22], [-1.69, 0.7, -0.22, 0.195], [-1.74, 0.16, -0.24, 0.15]],
  [[-0.05, 1.38, -0.65, 0.27], [-1.15, 1.02, -0.62, 0.21], [-1.5, 0.5, -0.6, 0.185], [-1.44, 0.0, -0.55, 0.145]],
];
const THUMB: Joint[] = [[1.3, 0.8, -0.3, 0.36], [1.36, 0.14, -0.3, 0.235], [1.14, -0.46, -0.22, 0.165]];
const WRIST: Joint = [2.2, 1.3, -0.08, 0.47], ELBOW: Joint = [6.2, 3.35, -0.5, 0.78];

function bones() {
  const bone = (a: Joint, b: Joint): Bone => [...a, ...b];
  const chain = (j: Joint[]) => j.slice(1).map((b, k) => bone(j[k], b));
  const palm = FINGERS.map((f): Bone => bone(f[0], [WRIST[0], WRIST[1], WRIST[2] + f[0][2] * 0.4, 0.37]));
  palm.push(bone(WRIST, ELBOW), bone([2.0, 1.15, -0.2, 0.4], THUMB[0]));
  return { palm, fingers: [...FINGERS.map(chain), chain(THUMB)] };
}

const cone = (b: Bone, x: number, y: number, z: number) => {
  const dx = b[4] - b[0], dy = b[5] - b[1], dz = b[6] - b[2], px = x - b[0], py = y - b[1], pz = z - b[2];
  const u = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(px - dx * u, py - dy * u, pz - dz * u) - (b[3] + (b[7] - b[3]) * u);
};
const melt = (a: number, b: number, k: number) => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.min(a, b) - (h * h * k) / 4; };

export function hand() {
  const { palm, fingers } = bones(), rand = rng(77), all = [...palm, ...fingers.flat()];
  const sdf = (x: number, y: number, z: number) => {
    let p = 9, d = 9;
    for (const b of palm) p = melt(p, cone(b, x, y, z), 0.22);
    for (const f of fingers) { let q = 9; for (const b of f) q = melt(q, cone(b, x, y, z), 0.06); d = Math.min(d, melt(p, q, 0.16)); } // fingers join the palm, not each other
    return d;
  };
  const size = all.map((b, k) => (Math.hypot(b[4] - b[0], b[5] - b[1], b[6] - b[2]) * (b[3] + b[7]) + b[7]) * (k === 4 ? 0.42 : 1)), sum = size.reduce((a, x) => a + x, 0);
  const pos = new Float32Array(HAND * 3), nrm = new Float32Array(HAND * 3), chaos = new Float32Array(HAND);
  const out = { pos, nrm, chaos, count: 0, grow };
  // a few milliseconds per frame, so the hand gathers out of nothing instead of blocking the page
  function grow(tries: number) {
    for (; out.count < HAND && tries > 0; tries--) {
      let pick = rand() * sum, k = 0;
      while (k < all.length - 1 && (pick -= size[k]) > 0) k++;
      const b = all[k], u = rand(), a = rand() * Math.PI * 2, h = rand(), r = (b[3] + (b[7] - b[3]) * u) * 1.05, q = Math.sqrt(1 - h * h);
      let x = b[0] + (b[4] - b[0]) * u + Math.cos(a) * q * r, y = b[1] + (b[5] - b[1]) * u + Math.sin(a) * q * r, z = b[2] + (b[6] - b[2]) * u + h * r;
      const e = 0.01;
      let d = sdf(x, y, z), nx = sdf(x + e, y, z) - d, ny = sdf(x, y + e, z) - d, nz = sdf(x, y, z + e) - d;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      x -= nx * d; y -= ny * d; z -= nz * d;
      if (nz < -0.2) continue;                                     // the far side is never seen
      d = sdf(x, y, z); x -= nx * d; y -= ny * d; z -= nz * d;
      if (Math.abs(d) > 0.08) continue;
      const o = out.count * 3;
      pos[o] = x; pos[o + 1] = y; pos[o + 2] = z; nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz; chaos[out.count++] = rand();
    }
  }
  return out;
}

/** Dust leaves the ball in a few plumes: [from, to, width at the start, width at the end, share]. */
const PLUMES: [number[], number[], number, number, number][] = [
  [[0.52, -0.78, 0.1], [1.55, -2.5, -0.2], 0.1, 0.34, 0.3],
  [[-0.72, -0.6, 0.1], [-3.6, -1.7, 0.2], 0.1, 0.75, 0.34],
  [[-0.1, -0.98, 0], [-1.2, -1.9, -0.4], 0.3, 0.7, 0.16],
  [[0.9, -0.1, 0.1], [2.9, -1.1, 0.3], 0.14, 0.6, 0.12],
  [[-0.8, 0.5, 0.2], [-2.1, 1.6, 0.4], 0.16, 0.6, 0.08],
];
export function dust() {
  const rand = rng(5), seed = new Float32Array(DUST * 6), pos = new Float32Array(DUST * 3), glow = new Float32Array(DUST);
  const bell = () => (rand() + rand() + rand() + rand() - 2) * 1.2;
  for (let i = 0; i < DUST; i++) {
    let r = rand(), p = 0;
    while (p < PLUMES.length - 1 && (r -= PLUMES[p][4]) > 0) p++;
    seed.set([p, rand(), 0.5 + rand(), bell(), bell(), bell()], i * 6);
  }
  const move = (t: number) => {
    for (let i = 0; i < DUST; i++) {
      const o = i * 6, [a, b, w0, w1] = PLUMES[seed[o]], v = (seed[o + 1] + t * 0.035 * seed[o + 2]) % 1, u = v * v * 0.6 + v * 0.4, w = w0 + (w1 - w0) * u;
      const bend = Math.sin(u * 3 + t * 0.4 + seed[o]) * 0.16 * u;
      pos[i * 3] = a[0] + (b[0] - a[0]) * u + seed[o + 3] * w + bend; pos[i * 3 + 1] = a[1] + (b[1] - a[1]) * u + seed[o + 4] * w - bend; pos[i * 3 + 2] = a[2] + (b[2] - a[2]) * u + seed[o + 5] * w;
      glow[i] = 0.75 * (1 - u) ** 1.3 * Math.min(1, v * 12);
    }
  };
  return { pos, glow, move };
}
