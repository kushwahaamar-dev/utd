import { DEG } from "./math";
import type { Checkpoint, Course, Gate, HitKind, Motion, Prim } from "./types";

export const GATE_POST = 0.07; // m, gate post and bar thickness

export interface BoxSolid {
  k: "box";
  x: number;
  y: number;
  z0: number;
  z1: number;
  hw: number;
  hd: number;
  c: number;
  s: number;
  kind: HitKind;
  col: string;
  gate?: number; // index of the race gate this belongs to
  pass?: boolean; // drawn, never hit
  win?: { fh: number; lit: boolean }; // ribbon windows: one band per floor of this height
}

export interface CylSolid {
  k: "cyl";
  x: number;
  y: number;
  z0: number;
  z1: number;
  r0: number;
  r1: number;
  diamond: boolean; // a 4-sided cone (roof): diamond footprint
  n: number; // sides, for drawing
  c: number;
  s: number;
  kind: HitKind;
  col: string;
  pass?: boolean;
}

/** A box that moves: its pose at any flight-clock time comes from `moverPose`, never from state. */
export interface MoverSolid {
  k: "mov";
  x: number; // rest pose centre
  y: number;
  z0: number;
  z1: number;
  hw: number;
  hd: number;
  hh: number;
  c: number; // rest yaw
  s: number;
  motion: Motion;
  kind: HitKind;
  col: string;
  pass?: boolean;
}

export type Solid = BoxSolid | CylSolid | MoverSolid;

// default colours, the same as the drawing uses
export const COLS = { box: "#d9d2c3", cyl: "#cfc8b8", trunk: "#bf8a4f", crown: "#6aa86b", roof: "#c96a4e", pole: "#8a8f93", gate: "#ece6d6", house: "#efe6d2" };

const box = (x: number, y: number, z: number, w: number, d: number, h: number, yaw: number, kind: HitKind, col: string = COLS.box): BoxSolid => ({
  k: "box",
  x,
  y,
  z0: z,
  z1: z + h,
  hw: w / 2,
  hd: d / 2,
  c: Math.cos(yaw * DEG),
  s: Math.sin(yaw * DEG),
  kind,
  col,
});

const mover = (p: Extract<Prim, { type: "mover" }>): MoverSolid => {
  const z = p.z ?? 0;
  return {
    k: "mov",
    x: p.x,
    y: p.y,
    z0: z,
    z1: z + p.h,
    hw: p.w / 2,
    hd: p.d / 2,
    hh: p.h / 2,
    c: Math.cos((p.yaw ?? 0) * DEG),
    s: Math.sin((p.yaw ?? 0) * DEG),
    motion: p.motion,
    kind: p.kind ?? "obstacle",
    col: p.col ?? COLS.box,
  };
};

const cyl = (x: number, y: number, z: number, r: number, r1: number, h: number, n: number, rot: number, kind: HitKind, col: string = COLS.cyl): CylSolid => ({
  k: "cyl",
  x,
  y,
  z0: z,
  z1: z + h,
  r0: r,
  r1,
  diamond: n === 4,
  n,
  c: Math.cos(rot * DEG),
  s: Math.sin(rot * DEG),
  kind,
  col,
});

/** Roof of a house: a 4-sided pyramid whose base covers the walls' corners. */
export function roofOf(p: Extract<Prim, { type: "house" }>) {
  const r = (Math.hypot(p.w, p.d) / 2) * 1.02;
  const h = p.roof ?? 0.45 * Math.min(p.w, p.d);
  return { r, h, rot: (p.yaw ?? 0) + 45 };
}

export function treeParts(h: number) {
  return { trunkR: 0.16, trunkH: 0.35 * h, crownR: Math.max(0.5, 0.22 * h), crownZ: 0.3 * h, crownH: 0.7 * h };
}

export function gateSolids(g: Gate, index = 0): BoxSolid[] {
  const z = g.z ?? 0;
  const col = g.col ?? COLS.gate;
  const half = g.w / 2 + GATE_POST / 2;
  const c = Math.cos(g.heading * DEG), s = Math.sin(g.heading * DEG);
  // posts sit across the heading: offset along the left normal (-s, c)
  const px = -s * half, py = c * half;
  const out: BoxSolid[] = [
    box(g.x + px, g.y + py, 0, GATE_POST, GATE_POST, z + g.h + GATE_POST, g.heading, "gate", col),
    box(g.x - px, g.y - py, 0, GATE_POST, GATE_POST, z + g.h + GATE_POST, g.heading, "gate", col),
    box(g.x, g.y, z + g.h, GATE_POST, g.w + 2 * GATE_POST, GATE_POST, g.heading, "gate", col),
  ];
  if (z > 0) out.push(box(g.x, g.y, z - GATE_POST, GATE_POST, g.w + 2 * GATE_POST, GATE_POST, g.heading, "gate", col));
  for (const o of out) o.gate = index;
  return out;
}

/** Collision solids for a course: scenery plus the race gates. */
export function buildSolids(course: Course): Solid[] {
  const out: Solid[] = [];
  for (const p of course.prims) {
    const from = out.length;
    switch (p.type) {
      case "box": {
        const b = box(p.x, p.y, p.z ?? 0, p.w, p.d, p.h, p.yaw ?? 0, p.kind ?? "obstacle", p.col);
        if (p.win) b.win = { fh: p.win, lit: !!p.lit };
        out.push(b);
        break;
      }
      case "mover":
        out.push(mover(p));
        break;
      case "house": {
        const b = box(p.x, p.y, 0, p.w, p.d, p.h, p.yaw ?? 0, p.kind ?? "building", p.col ?? COLS.house);
        if (p.win) b.win = { fh: p.win, lit: !!p.lit };
        out.push(b);
        const r = roofOf(p);
        out.push(cyl(p.x, p.y, p.h, r.r, 0, r.h, 4, r.rot, "roof", p.roofCol ?? COLS.roof));
        break;
      }
      case "cyl":
        out.push(cyl(p.x, p.y, p.z ?? 0, p.r, p.r1 ?? p.r, p.h, p.n ?? 14, p.rot ?? 0, p.kind ?? "obstacle", p.col));
        break;
      case "tree": {
        const t = treeParts(p.h ?? 3);
        out.push(cyl(p.x, p.y, 0, t.trunkR, t.trunkR, t.trunkH, 8, 0, "tree", COLS.trunk));
        out.push(cyl(p.x, p.y, t.crownZ, t.crownR, 0.03, t.crownH, 12, 0, "tree", p.col ?? COLS.crown));
        break;
      }
      case "pole":
        out.push(cyl(p.x, p.y, 0, p.r ?? 0.08, p.r ?? 0.08, p.h, 8, 0, p.kind ?? "pole", p.col ?? COLS.pole));
        break;
      default:
        break; // decals are flat
    }
    if (p.solid === false) for (let i = from; i < out.length; i++) out[i].pass = true;
  }
  course.gates.forEach((g, i) => out.push(...gateSolids(g, i)));
  return out;
}

/** Rotation about a unit axis (Rodrigues), as rows. */
function axisAngle(a: [number, number, number], th: number): [number, number, number, number, number, number, number, number, number] {
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  const x = a[0] / n, y = a[1] / n, z = a[2] / n;
  const c = Math.cos(th), s = Math.sin(th), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}

const turn = (t: number, period: number, phase = 0) => 2 * Math.PI * (t / period + phase);

/**
 * Where a moving box is at flight-clock time `t` (s): its centre and its local axes as the columns of a row-major
 * 3x3 (r[0], r[3], r[6] is the box's own x axis in the world). Pure in (solid, t).
 */
export function moverPose(o: MoverSolid, t: number): { c: [number, number, number]; r: number[] } {
  const oc = o.c, os = o.s;
  let cx = o.x, cy = o.y, cz = (o.z0 + o.z1) * 0.5;
  let r0 = oc, r1 = -os, r2 = 0;
  let r3 = os, r4 = oc, r5 = 0;
  let r6 = 0, r7 = 0, r8 = 1;
  const sp = o.motion.spin;
  if (sp) {
    const th = sp.sweep !== undefined ? sp.sweep * DEG * Math.sin(turn(t, sp.period, sp.phase)) : turn(t, sp.period, sp.phase);
    const q = axisAngle(sp.axis, th);
    const dx = cx - sp.pivot[0], dy = cy - sp.pivot[1], dz = cz - sp.pivot[2];
    cx = sp.pivot[0] + q[0] * dx + q[1] * dy + q[2] * dz;
    cy = sp.pivot[1] + q[3] * dx + q[4] * dy + q[5] * dz;
    cz = sp.pivot[2] + q[6] * dx + q[7] * dy + q[8] * dz;
    r0 = q[0] * oc + q[1] * os; r1 = -q[0] * os + q[1] * oc; r2 = q[2];
    r3 = q[3] * oc + q[4] * os; r4 = -q[3] * os + q[4] * oc; r5 = q[5];
    r6 = q[6] * oc + q[7] * os; r7 = -q[6] * os + q[7] * oc; r8 = q[8];
  }
  const sl = o.motion.slide;
  if (sl) {
    const k = 0.5 - 0.5 * Math.cos(turn(t, sl.period, sl.phase));
    cx += sl.to[0] * k;
    cy += sl.to[1] * k;
    cz += sl.to[2] * k;
  }
  return { c: [cx, cy, cz], r: [r0, r1, r2, r3, r4, r5, r6, r7, r8] };
}

/** Allocation-free sphere-vs-mover collision test at flight-clock time `t`. */
function hitMover(o: MoverSolid, x: number, y: number, z: number, m2: number, t: number): boolean {
  const oc = o.c, os = o.s;
  let cx = o.x, cy = o.y, cz = (o.z0 + o.z1) * 0.5;
  let r0 = oc, r1 = -os, r2 = 0;
  let r3 = os, r4 = oc, r5 = 0;
  let r6 = 0, r7 = 0, r8 = 1;
  const sp = o.motion.spin;
  if (sp) {
    const th = sp.sweep !== undefined ? sp.sweep * DEG * Math.sin(turn(t, sp.period, sp.phase)) : turn(t, sp.period, sp.phase);
    const a = sp.axis;
    const n = Math.hypot(a[0], a[1], a[2]) || 1;
    const ax = a[0] / n, ay = a[1] / n, az = a[2] / n;
    const cc = Math.cos(th), ss = Math.sin(th), kk = 1 - cc;
    const q0 = cc + ax * ax * kk, q1 = ax * ay * kk - az * ss, q2 = ax * az * kk + ay * ss;
    const q3 = ay * ax * kk + az * ss, q4 = cc + ay * ay * kk, q5 = ay * az * kk - ax * ss;
    const q6 = az * ax * kk - ay * ss, q7 = az * ay * kk + ax * ss, q8 = cc + az * az * kk;
    const dx = cx - sp.pivot[0], dy = cy - sp.pivot[1], dz = cz - sp.pivot[2];
    cx = sp.pivot[0] + q0 * dx + q1 * dy + q2 * dz;
    cy = sp.pivot[1] + q3 * dx + q4 * dy + q5 * dz;
    cz = sp.pivot[2] + q6 * dx + q7 * dy + q8 * dz;
    r0 = q0 * oc + q1 * os; r1 = -q0 * os + q1 * oc; r2 = q2;
    r3 = q3 * oc + q4 * os; r4 = -q3 * os + q4 * oc; r5 = q5;
    r6 = q6 * oc + q7 * os; r7 = -q6 * os + q7 * oc; r8 = q8;
  }
  const sl = o.motion.slide;
  if (sl) {
    const k = 0.5 - 0.5 * Math.cos(turn(t, sl.period, sl.phase));
    cx += sl.to[0] * k;
    cy += sl.to[1] * k;
    cz += sl.to[2] * k;
  }
  const dx = x - cx, dy = y - cy, dz = z - cz;
  const lx = dx * r0 + dy * r3 + dz * r6;
  const ly = dx * r1 + dy * r4 + dz * r7;
  const lz = dx * r2 + dy * r5 + dz * r8;
  const ex = Math.max(0, Math.abs(lx) - o.hw);
  const ey = Math.max(0, Math.abs(ly) - o.hd);
  const ez = Math.max(0, Math.abs(lz) - o.hh);
  return ex * ex + ey * ey + ez * ez < m2;
}

/** The axis-aligned box a moving solid sweeps through over a whole cycle: what a route planner must keep clear. */
export function sweptBox(o: MoverSolid): BoxSolid {
  const sp = o.motion.spin;
  const sl = o.motion.slide;
  const span = Math.max(sl?.period ?? 0, sp?.period ?? 0, 1);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  const N = 96;
  const hw = o.hw, hd = o.hd, hh = o.hh;
  for (let i = 0; i < N; i++) {
    const { c, r } = moverPose(o, (i / N) * span);
    // Exact AABB of an oriented box: centre +/- sum of |r_col * half_extent|
    const ex = Math.abs(r[0]) * hw + Math.abs(r[1]) * hd + Math.abs(r[2]) * hh;
    const ey = Math.abs(r[3]) * hw + Math.abs(r[4]) * hd + Math.abs(r[5]) * hh;
    const ez = Math.abs(r[6]) * hw + Math.abs(r[7]) * hd + Math.abs(r[8]) * hh;
    if (c[0] - ex < x0) x0 = c[0] - ex;
    if (c[0] + ex > x1) x1 = c[0] + ex;
    if (c[1] - ey < y0) y0 = c[1] - ey;
    if (c[1] + ey > y1) y1 = c[1] + ey;
    if (c[2] - ez < z0) z0 = c[2] - ez;
    if (c[2] + ez > z1) z1 = c[2] + ez;
  }
  return { k: "box", x: (x0 + x1) / 2, y: (y0 + y1) / 2, z0, z1, hw: (x1 - x0) / 2, hd: (y1 - y0) / 2, c: 1, s: 0, kind: o.kind, col: o.col };
}

interface StaticEntry {
  idx: number;
  solid: BoxSolid | CylSolid;
}

interface MoverEntry {
  idx: number;
  solid: MoverSolid;
  x0: number; x1: number;
  y0: number; y1: number;
  z0: number; z1: number;
}

interface SpatialIndex {
  len: number;
  minX: number;
  minY: number;
  invCell: number;
  nx: number;
  ny: number;
  cells: (StaticEntry[] | undefined)[];
  movers: MoverEntry[];
}

const spatialCache = new WeakMap<Solid[], SpatialIndex>();

function buildSpatialIndex(solids: Solid[]): SpatialIndex {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const statics: { idx: number; solid: BoxSolid | CylSolid; x0: number; x1: number; y0: number; y1: number }[] = [];
  const movers: MoverEntry[] = [];
  for (let i = 0; i < solids.length; i++) {
    const o = solids[i];
    if (o.pass) continue;
    if (o.k === "mov") {
      const sb = sweptBox(o);
      movers.push({ idx: i, solid: o, x0: sb.x - sb.hw, x1: sb.x + sb.hw, y0: sb.y - sb.hd, y1: sb.y + sb.hd, z0: sb.z0, z1: sb.z1 });
      continue;
    }
    let rx: number, ry: number;
    if (o.k === "box") {
      const ac = Math.abs(o.c), as = Math.abs(o.s);
      rx = ac * o.hw + as * o.hd;
      ry = as * o.hw + ac * o.hd;
    } else {
      const r = Math.max(o.r0, o.r1);
      rx = r;
      ry = r;
    }
    const x0 = o.x - rx, x1 = o.x + rx, y0 = o.y - ry, y1 = o.y + ry;
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;
    statics.push({ idx: i, solid: o, x0, x1, y0, y1 });
  }
  if (!statics.length) {
    return { len: solids.length, minX: 0, minY: 0, invCell: 1, nx: 1, ny: 1, cells: [undefined], movers };
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const cellSize = Math.max(4, Math.min(16, Math.sqrt((spanX * spanY) / Math.max(1, statics.length)) * 1.5));
  const invCell = 1 / cellSize;
  const nx = Math.max(1, Math.ceil(spanX * invCell));
  const ny = Math.max(1, Math.ceil(spanY * invCell));
  const cells: (StaticEntry[] | undefined)[] = new Array(nx * ny);
  for (let s = 0; s < statics.length; s++) {
    const st = statics[s];
    const gx0 = Math.max(0, Math.min(nx - 1, Math.floor((st.x0 - minX) * invCell)));
    const gx1 = Math.max(0, Math.min(nx - 1, Math.floor((st.x1 - minX) * invCell)));
    const gy0 = Math.max(0, Math.min(ny - 1, Math.floor((st.y0 - minY) * invCell)));
    const gy1 = Math.max(0, Math.min(ny - 1, Math.floor((st.y1 - minY) * invCell)));
    const entry: StaticEntry = { idx: st.idx, solid: st.solid };
    for (let gy = gy0; gy <= gy1; gy++) {
      const row = gy * nx;
      for (let gx = gx0; gx <= gx1; gx++) {
        const ci = row + gx;
        let bucket = cells[ci];
        if (!bucket) {
          bucket = [];
          cells[ci] = bucket;
        }
        bucket.push(entry);
      }
    }
  }
  return { len: solids.length, minX, minY, invCell, nx, ny, cells, movers };
}

function hitStatic(o: BoxSolid | CylSolid, x: number, y: number, z: number, m: number): boolean {
  if (z < o.z0 - m || z > o.z1 + m) return false;
  const dx = x - o.x, dy = y - o.y;
  const lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c;
  if (o.k === "box") {
    return Math.abs(lx) < o.hw + m && Math.abs(ly) < o.hd + m;
  }
  const k = Math.max(0, Math.min(1, (z - o.z0) / Math.max(1e-6, o.z1 - o.z0)));
  const r = o.r0 + (o.r1 - o.r0) * k;
  const rm = r + m;
  return o.diamond ? Math.abs(lx) + Math.abs(ly) < rm : lx * lx + ly * ly < rm * rm;
}

/** The first solid the sphere (x, y, z, radius m) touches at flight-clock time `t`, or null. */
export function collide(solids: Solid[], x: number, y: number, z: number, m: number, t = 0): Solid | null {
  const m2 = m * m;
  if (solids.length >= 24) {
    let grid = spatialCache.get(solids);
    if (!grid || grid.len !== solids.length) {
      grid = buildSpatialIndex(solids);
      spatialCache.set(solids, grid);
    }
    let bestIdx = solids.length;
    let best: Solid | null = null;
    const gx0 = Math.floor((x - m - grid.minX) * grid.invCell);
    const gx1 = Math.floor((x + m - grid.minX) * grid.invCell);
    const gy0 = Math.floor((y - m - grid.minY) * grid.invCell);
    const gy1 = Math.floor((y + m - grid.minY) * grid.invCell);
    if (gx1 >= 0 && gx0 < grid.nx && gy1 >= 0 && gy0 < grid.ny) {
      const cx0 = gx0 < 0 ? 0 : gx0;
      const cx1 = gx1 >= grid.nx ? grid.nx - 1 : gx1;
      const cy0 = gy0 < 0 ? 0 : gy0;
      const cy1 = gy1 >= grid.ny ? grid.ny - 1 : gy1;
      const nx = grid.nx;
      const cells = grid.cells;
      for (let gy = cy0; gy <= cy1; gy++) {
        const row = gy * nx;
        for (let gx = cx0; gx <= cx1; gx++) {
          const bucket = cells[row + gx];
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const e = bucket[b];
            if (e.idx >= bestIdx) break; // bucket is sorted by original index
            if (hitStatic(e.solid, x, y, z, m)) {
              bestIdx = e.idx;
              best = e.solid;
              break;
            }
          }
        }
      }
    }
    const movers = grid.movers;
    for (let i = 0; i < movers.length; i++) {
      const mv = movers[i];
      if (mv.idx >= bestIdx) break;
      if (x + m < mv.x0 || x - m > mv.x1 || y + m < mv.y0 || y - m > mv.y1 || z + m < mv.z0 || z - m > mv.z1) continue;
      if (hitMover(mv.solid, x, y, z, m2, t)) {
        bestIdx = mv.idx;
        best = mv.solid;
        break;
      }
    }
    return best;
  }
  for (let i = 0; i < solids.length; i++) {
    const o = solids[i];
    if (o.pass) continue;
    if (o.k === "mov") {
      if (hitMover(o, x, y, z, m2, t)) return o;
      continue;
    }
    if (hitStatic(o, x, y, z, m)) return o;
  }
  return null;
}

/** Did the segment a→b fly through the gate's opening along its heading? */
export function throughGate(g: Gate, a: [number, number, number], b: [number, number, number]): boolean {
  const c = Math.cos(g.heading * DEG), s = Math.sin(g.heading * DEG);
  const da = (a[0] - g.x) * c + (a[1] - g.y) * s;
  const db = (b[0] - g.x) * c + (b[1] - g.y) * s;
  if (!(da < 0 && db >= 0)) return false;
  const k = da / (da - db);
  const px = a[0] + (b[0] - a[0]) * k, py = a[1] + (b[1] - a[1]) * k, pz = a[2] + (b[2] - a[2]) * k;
  const lateral = -(px - g.x) * s + (py - g.y) * c;
  const z0 = g.z ?? 0;
  return Math.abs(lateral) < g.w / 2 && pz > z0 + 0.05 && pz < z0 + g.h;
}

/** Did the segment a→b pass the checkpoint (ring: crossed along the heading inside r; sphere: touched)? */
export function passCheckpoint(cp: Checkpoint, a: [number, number, number], b: [number, number, number], speed: number): boolean {
  if (cp.heading === undefined) {
    const d = Math.hypot(b[0] - cp.x, b[1] - cp.y, b[2] - cp.z);
    if (cp.land) return d < cp.r && b[2] < 0.3 && speed < 1.5;
    return d < cp.r;
  }
  const c = Math.cos(cp.heading * DEG), s = Math.sin(cp.heading * DEG);
  const da = (a[0] - cp.x) * c + (a[1] - cp.y) * s;
  const db = (b[0] - cp.x) * c + (b[1] - cp.y) * s;
  if (!(da < 0 && db >= 0)) return false;
  const k = da / (da - db);
  const px = a[0] + (b[0] - a[0]) * k, py = a[1] + (b[1] - a[1]) * k, pz = a[2] + (b[2] - a[2]) * k;
  const lateral = -(px - cp.x) * s + (py - cp.y) * c;
  return Math.hypot(lateral, pz - cp.z) < cp.r;
}
