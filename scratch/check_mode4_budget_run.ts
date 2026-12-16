// Rubik's Cube 3x3x3 Solver — Stage 5:
// High-Throughput 3-Axis + Corner-Pruned Shifted 6-Axis Two-Phase Solver (cube * A * B * C = I, B in G1)
// - 16-fold D4h symmetry-reduced FlipSlice x Twist pruning table (0..9 / >=10)
// - 32-bit bit-scan (le8 & ~le7) depth 8->9 table build + Uint32Array L3-cache bitsets (isLe7/8/9)
// - Exact 8-Corner pruning table (CPermSym 2768 x Twist 2187 = 6.05M, exact 0..9 / >=10)
// - Simultaneous 3-axis (UD, RL, FB) + 8-Corner pruning inside Phase 1 whenever rem + maxD2 <= 9
// - Precomputed symmetry-mapped move tables (P1_SYM_M0/M1/M2), MAX_FMD guards, P2_FIRST_MOVES fix
// - Calibrated per-view shift accounting + S>=13 <=18 pruning cap + fair difficulty-aware scheduler (82M, zero clock reads)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generate } from '../kit/program/generator/subject/generate.mjs';

// ---------------------------------------------------------------------------
// 1. Cube Model (URFDLB facelet order, 8 corners, 12 edges, 18 HTM moves)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) MOVE_NAMES.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
const MOVE_FACE = new Uint8Array(18);
for (let m = 0; m < 18; m++) MOVE_FACE[m] = (m / 3) | 0;
const fIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;

const CORNER_FACELET: readonly (readonly number[])[] = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], // 0 URF
  [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)], // 1 UFL
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], // 2 ULB
  [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)], // 3 UBR
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], // 4 DFR
  [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)], // 5 DLF
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], // 6 DBL
  [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)], // 7 DRB
];

const EDGE_FACELET: readonly (readonly number[])[] = [
  [fIdx('U', 6), fIdx('R', 2)], // 0 UR
  [fIdx('U', 8), fIdx('F', 2)], // 1 UF
  [fIdx('U', 4), fIdx('L', 2)], // 2 UL
  [fIdx('U', 2), fIdx('B', 2)], // 3 UB
  [fIdx('D', 6), fIdx('R', 8)], // 4 DR
  [fIdx('D', 2), fIdx('F', 8)], // 5 DF
  [fIdx('D', 4), fIdx('L', 8)], // 6 DL
  [fIdx('D', 8), fIdx('B', 8)], // 7 DB
  [fIdx('F', 6), fIdx('R', 4)], // 8 FR
  [fIdx('F', 4), fIdx('L', 6)], // 9 FL
  [fIdx('B', 6), fIdx('L', 4)], // 10 BL
  [fIdx('B', 4), fIdx('R', 6)], // 11 BR
];

const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie {
  cp: Uint8Array;
  co: Uint8Array;
  ep: Uint8Array;
  eo: Uint8Array;
}

function identityCubie(): Cubie {
  return {
    cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}

function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

function mulCubie(a: Cubie, b: Cubie): Cubie {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) & 1; }
  return { cp, co, ep, eo };
}

function mulCubieInto(a: Cubie, b: Cubie, out: Cubie): void {
  const acp = a.cp, aco = a.co, aep = a.ep, aeo = a.eo;
  const bcp = b.cp, bco = b.co, bep = b.ep, beo = b.eo;
  const ocp = out.cp, oco = out.co, oep = out.ep, oeo = out.eo;
  for (let i = 0; i < 8; i++) { const f = bcp[i]; ocp[i] = acp[f]; const s = aco[f] + bco[i]; oco[i] = s >= 3 ? s - 3 : s; }
  for (let i = 0; i < 12; i++) { const f = bep[i]; oep[i] = aep[f]; oeo[i] = aeo[f] ^ beo[i]; }
}

function invCubie(c: Cubie): Cubie {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

function isSolvedCubie(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function cubieEquals(a: Cubie, b: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}

const BASIC_MOVES: readonly Cubie[] = [
  { cp: new Uint8Array([3,0,1,2,4,5,6,7]), co: new Uint8Array(8), ep: new Uint8Array([3,0,1,2,4,5,6,7,8,9,10,11]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([4,1,2,0,7,5,6,3]), co: new Uint8Array([2,0,0,1,1,0,0,2]), ep: new Uint8Array([8,1,2,3,11,5,6,7,4,9,10,0]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([1,5,2,3,0,4,6,7]), co: new Uint8Array([1,2,0,0,2,1,0,0]), ep: new Uint8Array([0,9,2,3,4,8,6,7,1,5,10,11]), eo: new Uint8Array([0,1,0,0,0,1,0,0,1,1,0,0]) },
  { cp: new Uint8Array([0,1,2,3,5,6,7,4]), co: new Uint8Array(8), ep: new Uint8Array([0,1,2,3,5,6,7,4,8,9,10,11]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([0,2,6,3,4,1,5,7]), co: new Uint8Array([0,1,2,0,0,2,1,0]), ep: new Uint8Array([0,1,10,3,4,5,9,7,8,2,6,11]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([0,1,3,7,4,5,2,6]), co: new Uint8Array([0,0,1,2,0,0,2,1]), ep: new Uint8Array([0,1,2,11,4,5,6,10,8,9,3,7]), eo: new Uint8Array([0,0,0,1,0,0,0,1,0,0,1,1]) },
];

const MOVE_CUBIES: Cubie[] = [];
for (let f = 0; f < 6; f++) {
  const m1 = BASIC_MOVES[f], m2 = mulCubie(m1, m1), m3 = mulCubie(m2, m1);
  MOVE_CUBIES.push(m1, m2, m3);
}

function fromFacelets(s: string): Cubie {
  const c = identityCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const c0 = s[CORNER_FACELET[i][ori]], c1 = s[CORNER_FACELET[i][(ori + 1) % 3]], c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    c.cp[i] = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

function applyMovesCubie(c: Cubie, moves: readonly number[]): Cubie {
  let cur = cloneCubie(c);
  for (let i = 0; i < moves.length; i++) cur = mulCubie(cur, MOVE_CUBIES[moves[i]]);
  return cur;
}

function simplifyMoves(moves: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i], f = MOVE_FACE[m], p = (m % 3) + 1;
    if (out.length > 0) {
      const prev = out[out.length - 1], pf = MOVE_FACE[prev];
      if (pf === f) {
        const np = ((prev % 3) + 1 + p) % 4;
        if (np === 0) out.pop();
        else out[out.length - 1] = f * 3 + (np - 1);
        continue;
      }
      if (out.length > 1 && Math.abs(pf - f) === 3) {
        const prev2 = out[out.length - 2];
        if (MOVE_FACE[prev2] === f) {
          const np = ((prev2 % 3) + 1 + p) % 4;
          if (np === 0) out.splice(out.length - 2, 1);
          else out[out.length - 2] = f * 3 + (np - 1);
          continue;
        }
      }
    }
    out.push(m);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Symmetries (3-fold URF3 axis rotation + 16-fold D4h subgroup)
// ---------------------------------------------------------------------------

const rotFace: Record<string, string> = { U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' };
const invRotFace: Record<string, string> = { R: 'U', F: 'R', U: 'F', L: 'D', B: 'L', D: 'B' };

const symURF3: Cubie = (() => {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let to = 0; to < 8; to++) {
    const colTo = CORNER_COLOR[to];
    const pre = [invRotFace[colTo[0]], invRotFace[colTo[1]], invRotFace[colTo[2]]];
    for (let k = 0; k < 3; k++) if (pre[k] === 'U' || pre[k] === 'D') {
      cp[to] = CORNER_COLOR.findIndex((cc) => cc[0] === pre[k] && cc[1] === pre[(k + 1) % 3] && cc[2] === pre[(k + 2) % 3]);
      co[to] = k; break;
    }
  }
  for (let to = 0; to < 12; to++) {
    const colTo = EDGE_COLOR[to];
    const p0 = invRotFace[colTo[0]], p1 = invRotFace[colTo[1]];
    let from = EDGE_COLOR.findIndex((ec) => ec[0] === p0 && ec[1] === p1), o = 0;
    if (from < 0) { from = EDGE_COLOR.findIndex((ec) => ec[0] === p1 && ec[1] === p0); o = 1; }
    ep[to] = from; eo[to] = o;
  }
  return { cp, co, ep, eo };
})();
const symURF3Inv = invCubie(symURF3);
const moveURF3 = new Uint8Array(18), moveURF3Inv = new Uint8Array(18);
for (let f = 0; f < 6; f++) {
  const nf = FACES.indexOf(rotFace[FACES[f]]), pf = FACES.indexOf(invRotFace[FACES[f]]);
  for (let p = 0; p < 3; p++) { moveURF3[f * 3 + p] = nf * 3 + p; moveURF3Inv[f * 3 + p] = pf * 3 + p; }
}

function conjugateAxis(c: Cubie, axis: number): Cubie {
  if (axis === 0) return cloneCubie(c);
  if (axis === 1) return mulCubie(mulCubie(symURF3Inv, c), symURF3);
  return mulCubie(mulCubie(symURF3, c), symURF3Inv);
}
const tmpConj = identityCubie();
function conjugateAxisInto(c: Cubie, axis: number, out: Cubie): void {
  if (axis === 1) { mulCubieInto(symURF3Inv, c, tmpConj); mulCubieInto(tmpConj, symURF3, out); }
  else { mulCubieInto(symURF3, c, tmpConj); mulCubieInto(tmpConj, symURF3Inv, out); }
}

const S_F2: Cubie = { cp: new Uint8Array([5,4,7,6,1,0,3,2]), co: new Uint8Array(8), ep: new Uint8Array([6,5,4,7,2,1,0,3,9,8,11,10]), eo: new Uint8Array(12) };
const S_U4: Cubie = { cp: new Uint8Array([3,0,1,2,7,4,5,6]), co: new Uint8Array(8), ep: new Uint8Array([3,0,1,2,7,4,5,6,11,8,9,10]), eo: new Uint8Array([0,0,0,0,0,0,0,0,1,1,1,1]) };
const LR2_CP = new Uint8Array([1,0,3,2,5,4,7,6]), LR2_EP = new Uint8Array([2,1,0,3,6,5,4,7,9,8,11,10]);
const SYM_P: Cubie[] = [], SYM_PI: Cubie[] = [];
{
  let cf2 = identityCubie();
  for (let f2 = 0; f2 < 2; f2++) {
    let cu4 = cf2;
    for (let u4 = 0; u4 < 4; u4++) {
      SYM_P.push(cu4); SYM_PI.push(invCubie(cu4));
      cu4 = mulCubie(cu4, S_U4);
    }
    cf2 = mulCubie(cf2, S_F2);
  }
}

function conjD4h(c: Cubie, s: number): Cubie {
  const p = s >> 1;
  let r = mulCubie(mulCubie(SYM_PI[p], c), SYM_P[p]);
  if (s & 1) {
    const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
    for (let i = 0; i < 8; i++) { const src = LR2_CP[i]; cp[i] = LR2_CP[r.cp[src]]; co[i] = (3 - r.co[src]) % 3; }
    for (let i = 0; i < 12; i++) { const src = LR2_EP[i]; ep[i] = LR2_EP[r.ep[src]]; eo[i] = r.eo[src]; }
    r = { cp, co, ep, eo };
  }
  return r;
}

const SYM_MOVE = new Uint8Array(16 * 18);
const SYM_MOVE_A1 = new Uint8Array(16 * 18);
const SYM_MOVE_A2 = new Uint8Array(16 * 18);
const SYM_INV = new Uint8Array(16);
const SYM_MOVE_INV = new Uint8Array(16 * 18);
const SYM_MULT = new Uint8Array(16 * 16);
for (let s = 0; s < 16; s++) for (let m = 0; m < 18; m++) {
  const cm = conjD4h(MOVE_CUBIES[m], s);
  for (let m2 = 0; m2 < 18; m2++) if (cubieEquals(cm, MOVE_CUBIES[m2])) { SYM_MOVE[s * 18 + m] = m2; break; }
}
for (let s = 0; s < 16; s++) for (let m = 0; m < 18; m++) {
  SYM_MOVE_A1[s * 18 + m] = SYM_MOVE[s * 18 + moveURF3[m]];
  SYM_MOVE_A2[s * 18 + m] = SYM_MOVE[s * 18 + moveURF3Inv[m]];
}
{
  const probe = applyMovesCubie(identityCubie(), [0, 3, 6, 1, 10, 14]);
  const imgs = Array.from({ length: 16 }, (_, s) => conjD4h(probe, s));
  for (let s1 = 0; s1 < 16; s1++) {
    for (let s2 = 0; s2 < 16; s2++) {
      const c12 = conjD4h(imgs[s1], s2);
      for (let t = 0; t < 16; t++) if (cubieEquals(c12, imgs[t])) { SYM_MULT[s1 * 16 + s2] = t; break; }
    }
    for (let t = 0; t < 16; t++) if (SYM_MULT[s1 * 16 + t] === 0) { SYM_INV[s1] = t; break; }
  }
  for (let s = 0; s < 16; s++) for (let m = 0; m < 18; m++) SYM_MOVE_INV[s * 18 + m] = SYM_MOVE[SYM_INV[s] * 18 + m];
}

// ---------------------------------------------------------------------------
// 3. Coordinate Encoders & Decoders
// ---------------------------------------------------------------------------

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FS_RAW = N_FLIP * N_SLICE;
const N_SLICE_SORTED = 11880, N_CPERM = 40320, N_EPERM = 40320, N_SPERM = 24, N_COMB = 70, N_U4E_G1 = 1680;

const C_NK = new Int32Array(13 * 13);
for (let n = 0; n <= 12; n++) { C_NK[n * 13] = 1; for (let k = 1; k <= n; k++) C_NK[n * 13 + k] = C_NK[(n - 1) * 13 + k - 1] + C_NK[(n - 1) * 13 + k]; }

function getTwist(c: Cubie): number { let r = 0; for (let i = 0; i < 7; i++) r = r * 3 + c.co[i]; return r; }
function setTwist(c: Cubie, t: number): void { let p = 0; for (let i = 6; i >= 0; i--) { const v = t % 3; c.co[i] = v; p += v; t = (t / 3) | 0; } c.co[7] = (3 - (p % 3)) % 3; }
function getFlip(c: Cubie): number { let r = 0; for (let i = 0; i < 11; i++) r = (r << 1) | c.eo[i]; return r; }
function setFlip(c: Cubie, f: number): void { let p = 0; for (let i = 10; i >= 0; i--) { const v = f & 1; c.eo[i] = v; p ^= v; f >>= 1; } c.eo[11] = p; }

const tmp4 = new Uint8Array(4);
function getPerm4(arr: Uint8Array): number {
  let r = 0;
  for (let i = 0; i < 4; i++) { let cnt = 0; for (let j = i + 1; j < 4; j++) if (arr[j] < arr[i]) cnt++; r = r * (4 - i) + cnt; }
  return r;
}
function setPerm4(arr: Uint8Array, idx: number, base: number): void {
  let used = 0;
  for (let i = 0; i < 4; i++) {
    const f = i === 0 ? 6 : i === 1 ? 2 : 1; let q = (idx / f) | 0; idx %= f;
    for (let v = 0; v < 4; v++) if (!(used & (1 << v))) { if (q === 0) { arr[i] = base + v; used |= 1 << v; break; } q--; }
  }
}

function getSlice(ep: Uint8Array): number { let comb = 0, k = 0; for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; comb += C_NK[i * 13 + k]; } return 494 - comb; }
function setSlice(ep: Uint8Array, sl: number): void { let comb = 494 - sl, k = 4, u = 0, s = 8; for (let i = 11; i >= 0; i--) { const cn = C_NK[i * 13 + k]; if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = s++; } else ep[i] = u++; } }
function getSliceSorted(ep: Uint8Array): number { let comb = 0, k = 0; for (let i = 0; i < 12; i++) if (ep[i] >= 8) { tmp4[k++] = ep[i] - 8; comb += C_NK[i * 13 + k]; } return (494 - comb) * 24 + getPerm4(tmp4); }
function setSliceSorted(ep: Uint8Array, val: number): void { const perm = val % 24; let comb = 494 - ((val / 24) | 0); setPerm4(tmp4, perm, 8); let k = 4, u = 0; for (let i = 11; i >= 0; i--) { const cn = C_NK[i * 13 + k]; if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = tmp4[k]; } else ep[i] = u++; } }
function getU4E(ep: Uint8Array): number { let comb = 0, k = 0; for (let i = 0; i < 12; i++) if (ep[i] < 4) { tmp4[k++] = ep[i]; comb += C_NK[i * 13 + k]; } return comb * 24 + getPerm4(tmp4); }
function setU4E(ep: Uint8Array, val: number): void { const perm = val % 24; let comb = (val / 24) | 0; setPerm4(tmp4, perm, 0); let k = 4, u = 4; for (let i = 11; i >= 0; i--) { const cn = C_NK[i * 13 + k]; if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = tmp4[k]; } else ep[i] = u++; } }
function getD4E(ep: Uint8Array): number { let comb = 0, k = 0; for (let i = 0; i < 12; i++) { const e = ep[i]; if (e >= 4 && e < 8) { tmp4[k++] = e - 4; comb += C_NK[i * 13 + k]; } } return comb * 24 + getPerm4(tmp4); }
function setD4E(ep: Uint8Array, val: number): void { const perm = val % 24; let comb = (val / 24) | 0; setPerm4(tmp4, perm, 4); let k = 4, u = 0; for (let i = 11; i >= 0; i--) { const cn = C_NK[i * 13 + k]; if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = tmp4[k]; } else { if (u === 4) u = 8; ep[i] = u++; } } }
function getComb8(arr: Uint8Array): number { let comb = 0, k = 0; for (let i = 0; i < 8; i++) if (arr[i] < 4) { k++; comb += C_NK[i * 13 + k]; } return comb; }
function setComb8(arr: Uint8Array, comb: number): void { let k = 4, u = 0, d = 4; for (let i = 7; i >= 0; i--) { const cn = C_NK[i * 13 + k]; if (k > 0 && comb >= cn) { comb -= cn; k--; arr[i] = u++; } else arr[i] = d++; } }

const FACT8 = [5040, 720, 120, 24, 6, 2, 1, 1];
function getPerm8(arr: Uint8Array): number {
  let r = 0;
  for (let i = 0; i < 7; i++) { let cnt = 0; const v = arr[i]; for (let j = i + 1; j < 8; j++) if (arr[j] < v) cnt++; r = r * (8 - i) + cnt; }
  return r;
}
function setPerm8(arr: Uint8Array, idx: number): void {
  let used = 0;
  for (let i = 0; i < 8; i++) {
    const f = FACT8[i]; let q = (idx / f) | 0; idx %= f;
    for (let v = 0; v < 8; v++) if (!(used & (1 << v))) { if (q === 0) { arr[i] = v; used |= 1 << v; break; } q--; }
  }
}

// ---------------------------------------------------------------------------
// 4. Move, Symmetry, Pruning Tables, and Uint32Array L3-Cache Bitsets
// ---------------------------------------------------------------------------

const P2_TO_P1 = new Uint8Array([0, 1, 2, 4, 7, 9, 10, 11, 13, 16]);
const P2_FACE = new Uint8Array(10);
for (let k = 0; k < 10; k++) P2_FACE[k] = MOVE_FACE[P2_TO_P1[k]];
const IS_P2_MOVE = new Uint8Array(18);
for (let i = 0; i < 10; i++) IS_P2_MOVE[P2_TO_P1[i]] = 1;
const NON_P2_MOVES = new Uint8Array(8);
{ let p = 0; for (let m = 0; m < 18; m++) if (!IS_P2_MOVE[m]) NON_P2_MOVES[p++] = m; }

const twistMove = new Uint16Array(N_TWIST * 18);
const twistConj = new Uint16Array(N_TWIST * 16);
const flipMove = new Uint16Array(N_FLIP * 18);
const sliceMove = new Uint16Array(N_SLICE * 18);
const sliceSortedMove = new Uint16Array(N_SLICE_SORTED * 18);
const u4eMove = new Uint16Array(N_SLICE_SORTED * 18);
const d4eMove = new Uint16Array(N_SLICE_SORTED * 18);
const cpermMove = new Uint16Array(N_CPERM * 18);
const epermMoveP2 = new Uint16Array(N_EPERM * 10);
const spermMoveP2 = new Uint8Array(N_SPERM * 10);
const ecombMoveP2 = new Uint8Array(N_COMB * 10);
const mergeUD = new Uint16Array(N_U4E_G1 * 24);
const epermToEcomb = new Uint8Array(N_EPERM);

const fsRawToSym = new Uint32Array(N_FS_RAW);
let N_FS = 0;
let MAX_FMD = 0;
let fsMove: Int32Array;
let fsSelfSym: Uint16Array;
let fsMinDist: Uint8Array;
let fsTwistPrun: Uint8Array;
let isLe6: Uint32Array;
let isLe7: Uint32Array;
let fsMaskD1: Int32Array;
let isLe8: Uint32Array;
let isLe9: Uint32Array;
let DEPTH1_CLS = 0;
let DEPTH1_TWIST = 0;
const DEPTH1_FINISH = new Uint8Array(16 * 2);

const cpermSlicePrun = new Uint8Array(N_CPERM * N_SPERM);
const epermSlicePrun = new Uint8Array(N_EPERM * N_SPERM);
const cpermSymClass = new Uint16Array(N_CPERM);
const cpermSymIdx = new Uint8Array(N_CPERM);
let N_CPERM_SYM = 0;
let cpermClassRep: Uint16Array;
const ecombSymConj = new Uint8Array(N_COMB * 16);
let cpermEcombPrun: Uint8Array;
let cornerPrun: Uint8Array;

function initTables(): void {
  const tInit0 = performance.now();
  const c = identityCubie(), tmpEp = new Uint8Array(12), tmpCp = new Uint8Array(8);
  const tInitMark = () => performance.now();
  let tM = tInit0;
  const logStep = (name: string) => { const n = performance.now(); console.log('  init ' + name + ': ' + (n - tM).toFixed(1) + 'ms'); tM = n; };
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(c, t);
    const t18 = t * 18;
    for (let f = 0; f < 6; f++) {
      const m = f * 3, mCp = MOVE_CUBIES[m].cp, mCo = MOVE_CUBIES[m].co;
      let r = 0; for (let i = 0; i < 7; i++) { const s = c.co[mCp[i]] + mCo[i]; r = r * 3 + (s >= 3 ? s - 3 : s); }
      twistMove[t18 + m] = r;
    }
    for (let s = 0; s < 16; s++) twistConj[t * 16 + s] = getTwist(conjD4h(c, s));
  }
  for (let t = 0; t < N_TWIST; t++) {
    const t18 = t * 18;
    for (let f = 0; f < 6; f++) {
      const m = f * 3, t1 = twistMove[t18 + m], t2 = twistMove[t1 * 18 + m];
      twistMove[t18 + m + 1] = t2; twistMove[t18 + m + 2] = twistMove[t2 * 18 + m];
    }
  }
  c.co.fill(0);
  for (let fl = 0; fl < N_FLIP; fl++) {
    setFlip(c, fl);
    const fl18 = fl * 18;
    for (let f = 0; f < 6; f++) {
      const m = f * 3, mEp = MOVE_CUBIES[m].ep, mEo = MOVE_CUBIES[m].eo;
      let r = 0; for (let i = 0; i < 11; i++) r = (r << 1) | (c.eo[mEp[i]] ^ mEo[i]);
      flipMove[fl18 + m] = r;
    }
  }
  for (let fl = 0; fl < N_FLIP; fl++) {
    const fl18 = fl * 18;
    for (let f = 0; f < 6; f++) {
      const m = f * 3, f1 = flipMove[fl18 + m], f2 = flipMove[f1 * 18 + m];
      flipMove[fl18 + m + 1] = f2; flipMove[fl18 + m + 2] = flipMove[f2 * 18 + m];
    }
  }
  c.eo.fill(0);
  for (let sl = 0; sl < N_SLICE; sl++) {
    setSlice(c.ep, sl);
    const sl18 = sl * 18;
    for (let f = 0; f < 6; f++) {
      const m = f * 3, mEp = MOVE_CUBIES[m].ep;
      for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]];
      sliceMove[sl18 + m] = getSlice(tmpEp);
    }
  }
  for (let sl = 0; sl < N_SLICE; sl++) {
    const sl18 = sl * 18;
    for (let f = 0; f < 6; f++) {
      const m = f * 3, s1 = sliceMove[sl18 + m], s2 = sliceMove[s1 * 18 + m];
      sliceMove[sl18 + m + 1] = s2; sliceMove[sl18 + m + 2] = sliceMove[s2 * 18 + m];
    }
  }
  logStep('basic');

  // FlipSlice symmetry classes + packed fsMove + fsMinDist + DEPTH1 constants
  {
    const flipPermSym = new Uint16Array(N_FLIP * 16), sliceSymConj = new Uint16Array(N_SLICE * 16), sliceEoMask = new Uint16Array(N_SLICE * 16);
    const cc = identityCubie();
    for (let fl = 0; fl < N_FLIP; fl++) { setFlip(cc, fl); for (let s = 0; s < 16; s++) flipPermSym[fl * 16 + s] = getFlip(conjD4h(cc, s)); }
    cc.eo.fill(0);
    for (let sl = 0; sl < N_SLICE; sl++) { setSlice(cc.ep, sl); for (let s = 0; s < 16; s++) { const r = conjD4h(cc, s); sliceSymConj[sl * 16 + s] = getSlice(r.ep); sliceEoMask[sl * 16 + s] = getFlip(r); } }
    fsRawToSym.fill(0xffffffff);
    const reps: number[] = [], selfSyms: number[] = [];
    for (let fl = 0; fl < N_FLIP; fl++) {
      const fl16 = fl * 16, flBase = fl * N_SLICE;
      for (let sl = 0; sl < N_SLICE; sl++) {
        const raw = flBase + sl;
        if (fsRawToSym[raw] !== 0xffffffff) continue;
        const cls = reps.length; reps.push(raw);
        const sl16 = sl * 16; let smask = 0;
        for (let s = 0; s < 16; s++) {
          const nraw = (flipPermSym[fl16 + s] ^ sliceEoMask[sl16 + s]) * N_SLICE + sliceSymConj[sl16 + s];
          if (nraw === raw) smask |= 1 << s;
          if (fsRawToSym[nraw] === 0xffffffff) fsRawToSym[nraw] = (cls << 4) | SYM_INV[s];
        }
        selfSyms.push(smask);
      }
    }
    N_FS = reps.length;
    fsSelfSym = new Uint16Array(selfSyms);
    fsMove = new Int32Array(N_FS * 18);
    for (let cls = 0; cls < N_FS; cls++) {
      const raw = reps[cls], fl = (raw / N_SLICE) | 0, sl = raw - fl * N_SLICE;
      const fl18 = fl * 18, sl18 = sl * 18, outBase = cls * 18;
      for (let m = 0; m < 18; m++) fsMove[outBase + m] = fsRawToSym[flipMove[fl18 + m] * N_SLICE + sliceMove[sl18 + m]];
    }
    fsMinDist = new Uint8Array(N_FS); fsMinDist.fill(255); fsMinDist[0] = 0;
    const fq = new Int32Array(N_FS); let head = 0, tail = 1; fq[0] = 0;
    while (head < tail) {
      const cls = fq[head++], d = fsMinDist[cls] + 1, base = cls * 18;
      for (let m = 0; m < 18; m++) {
        const ncls = fsMove[base + m] >>> 4;
        if (fsMinDist[ncls] === 255) { fsMinDist[ncls] = d; if (d > MAX_FMD) MAX_FMD = d; fq[tail++] = ncls; }
      }
    }
    const rFsm = fsMove[3];
    DEPTH1_CLS = rFsm >>> 4;
    DEPTH1_TWIST = twistConj[twistMove[3] * 16 + (rFsm & 15)];
    const repFin: number[] = [];
    for (let m = 0; m < 18; m++) if (!IS_P2_MOVE[m] && (fsMove[DEPTH1_CLS * 18 + m] >>> 4) === 0) repFin.push(m);
    for (let sym = 0; sym < 16; sym++) {
      const invS = SYM_INV[sym];
      DEPTH1_FINISH[sym * 2] = SYM_MOVE[invS * 18 + repFin[0]];
      DEPTH1_FINISH[sym * 2 + 1] = SYM_MOVE[invS * 18 + repFin[1]];
    }
    fsMaskD1 = new Int32Array(N_FS);
    for (let cls = 0; cls < N_FS; cls++) {
      const base = cls * 18; let mask = 0;
      for (let m = 0; m < 18; m++) if ((fsMove[base + m] >>> 4) === DEPTH1_CLS) mask |= 1 << m;
      fsMaskD1[cls] = mask;
    }
  }
  logStep('fsSym');

  // FlipSlice x Twist pruning table (exact 0..9 / >=10) using L1-cache m-outer bit-scan
  const tmT = new Uint16Array(18 * N_TWIST);
  for (let tw = 0; tw < N_TWIST; tw++) for (let m = 0; m < 18; m++) tmT[m * N_TWIST + tw] = twistMove[tw * 18 + m];
  const tcT = new Uint16Array(16 * N_TWIST);
  for (let tw = 0; tw < N_TWIST; tw++) for (let s = 0; s < 16; s++) tcT[s * N_TWIST + tw] = twistConj[tw * 16 + s];
  {
    const TOTAL = N_FS * N_TWIST;
    const byteLen = ((TOTAL + 7) >>> 3) << 2;
    fsTwistPrun = new Uint8Array(byteLen); // zero-initialized: 0 means d >= 6; 6-d (1..6) for d=5..0
    fsTwistPrun[0] = 6; // d=0 -> 6-0=6
    const wLen = (TOTAL + 31) >>> 5;
    isLe6 = new Uint32Array(wLen);
    isLe7 = new Uint32Array(wLen);
    isLe8 = new Uint32Array(wLen);
    isLe9 = new Uint32Array(wLen);
    isLe6[0] = 1;

    const fm = fsMove, fss = fsSelfSym, tm = twistMove, tc = twistConj, prun = fsTwistPrun;
    const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
    let curQ = new Int32Array(450_000), nextQ = new Int32Array(450_000), curLen = 1;
    curQ[0] = 0;
    // Depths 0..5 -> 1..6: only ~380k states total! Store (6-d) in prun for d<=5, and set le6 for d<=6.
    for (let depth = 0; depth <= 5; depth++) {
      const nextD = depth + 1, prunVal = 6 - nextD;
      let nextLen = 0;
      const writePrun = nextD <= 5;
      for (let qi = 0; qi < curLen; qi++) {
        const idx = curQ[qi], cls = (idx / N_TWIST) | 0, tw = idx - cls * N_TWIST;
        const cls18 = cls * 18, tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const fsm = fm[cls18 + m], ncls = fsm >>> 4;
          const ntw = tc[tm[tw18 + m] * 16 + (fsm & 15)];
          const nidx = ncls * N_TWIST + ntw, nwi = nidx >>> 5, nbit = 1 << nidx;
          if ((le6[nwi] & nbit) === 0) {
            le6[nwi] |= nbit;
            if (writePrun) { const b = nidx >>> 1, sh = (nidx & 1) << 2; prun[b] |= prunVal << sh; }
            if (nextD <= 5) nextQ[nextLen++] = nidx;
            const smask = fss[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s], swi = sidx >>> 5, sbit = 1 << sidx;
                if ((le6[swi] & sbit) === 0) {
                  le6[swi] |= sbit;
                  if (writePrun) { const sb = sidx >>> 1, ssh = (sidx & 1) << 2; prun[sb] |= prunVal << ssh; }
                  if (nextD <= 5) nextQ[nextLen++] = sidx;
                }
              }
            }
          }
        }
      }
      if (nextD <= 5) { const t = curQ; curQ = nextQ; nextQ = t; curLen = nextLen; }
    }
    logStep('fs0..6');

    // Helper: expand frontier (srcBit & ~prevBit) into dstBit using m-outer L1-cache loop flip!
    const twList = new Uint16Array(N_TWIST);
    const expandLayer = (srcBit: Uint32Array, prevBit: Uint32Array | null, dstBit: Uint32Array): void => {
      dstBit.set(srcBit);
      for (let cls = 0; cls < N_FS; cls++) {
        const base = cls * N_TWIST, end = base + N_TWIST;
        const wStart = base >>> 5, wEnd = (end - 1) >>> 5;
        const startOff = base & 31, endOff = end & 31;
        let cnt = 0;
        for (let wi = wStart; wi <= wEnd; wi++) {
          let w = prevBit ? (srcBit[wi] & ~prevBit[wi]) : srcBit[wi];
          if (wi === wStart && startOff !== 0) w &= (~0 << startOff);
          if (wi === wEnd && endOff !== 0) w &= ((1 << endOff) - 1);
          if (w === 0) continue;
          const wBase = (wi << 5) - base;
          while (w !== 0) {
            const lsb = w & -w;
            w ^= lsb;
            twList[cnt++] = wBase + (31 - Math.clz32(lsb));
          }
        }
        if (cnt === 0) continue;
        const cls18 = cls * 18;
        for (let m = 0; m < 18; m++) {
          const fsm = fm[cls18 + m], nc = fsm >>> 4, sym = fsm & 15;
          const nbase = nc * N_TWIST, mOff = m * N_TWIST, symOff = sym * N_TWIST;
          const smask = fss[nc];
          if (smask === 1) {
            for (let k = 0; k < cnt; k++) {
              const nidx = nbase + tcT[symOff + tmT[mOff + twList[k]]];
              dstBit[nidx >>> 5] |= 1 << nidx;
            }
          } else {
            for (let k = 0; k < cnt; k++) {
              const ntw = tcT[symOff + tmT[mOff + twList[k]]];
              const nidx = nbase + ntw;
              const nwi = nidx >>> 5, nbit = 1 << nidx;
              if ((dstBit[nwi] & nbit) === 0) {
                dstBit[nwi] |= nbit;
                const ntw16 = ntw * 16;
                for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                  const sidx = nbase + tc[ntw16 + s];
                  dstBit[sidx >>> 5] |= 1 << sidx;
                }
              }
            }
          }
        }
      }
    };

    // Depth 6->7: expand all le6 (380k states -> only ~5% overlap with d<=5, avoids reading 70MB prun!)
    expandLayer(le6, null, le7);
    logStep('fs6->7');
    // Depth 7->8: expand (le7 & ~le6)
    expandLayer(le7, le6, le8);
    logStep('fs7->8');
    // Depth 8->9: expand (le8 & ~le7)
    expandLayer(le8, le7, le9);
    logStep('fs8->9');
  }

  // Phase 2 move tables & CPerm symmetry classes (derive half/inv turns from quarter turns!)
  const derive18 = (tbl: Uint16Array, n: number): void => {
    for (let i = 0; i < n; i++) {
      const b = i * 18;
      for (let f = 0; f < 6; f++) {
        const m = f * 3, v1 = tbl[b + m], v2 = tbl[v1 * 18 + m];
        tbl[b + m + 1] = v2; tbl[b + m + 2] = tbl[v2 * 18 + m];
      }
    }
  };
  for (let ss = 0; ss < N_SLICE_SORTED; ss++) {
    setSliceSorted(c.ep, ss);
    for (let f = 0; f < 6; f++) { const m = f * 3, mEp = MOVE_CUBIES[m].ep; for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]]; sliceSortedMove[ss * 18 + m] = getSliceSorted(tmpEp); }
  }
  derive18(sliceSortedMove, N_SLICE_SORTED);
  for (let sp = 0; sp < N_SPERM; sp++) for (let m2 = 0; m2 < 10; m2++) spermMoveP2[sp * 10 + m2] = sliceSortedMove[sp * 18 + P2_TO_P1[m2]];
  for (let u = 0; u < N_SLICE_SORTED; u++) {
    setU4E(c.ep, u);
    for (let f = 0; f < 6; f++) { const m = f * 3, mEp = MOVE_CUBIES[m].ep; for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]]; u4eMove[u * 18 + m] = getU4E(tmpEp); }
  }
  derive18(u4eMove, N_SLICE_SORTED);
  for (let d = 0; d < N_SLICE_SORTED; d++) {
    setD4E(c.ep, d);
    for (let f = 0; f < 6; f++) { const m = f * 3, mEp = MOVE_CUBIES[m].ep; for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]]; d4eMove[d * 18 + m] = getD4E(tmpEp); }
  }
  derive18(d4eMove, N_SLICE_SORTED);
  {
    const ep = new Uint8Array(8), u4 = new Uint8Array(4), d4 = new Uint8Array(4), isU = new Uint8Array(8);
    for (let u = 0; u < N_U4E_G1; u++) {
      let comb = (u / 24) | 0; const uComb = comb;
      setPerm4(u4, u % 24, 0); isU.fill(0);
      let k = 4; for (let i = 7; i >= 0; i--) { const cn = C_NK[i * 13 + k]; if (k > 0 && comb >= cn) { comb -= cn; k--; isU[i] = 1; } }
      for (let dp = 0; dp < 24; dp++) {
        setPerm4(d4, dp, 4); let ui = 0, di = 0;
        for (let i = 0; i < 8; i++) ep[i] = isU[i] ? u4[ui++] : d4[di++];
        const epIdx = getPerm8(ep); mergeUD[u * 24 + dp] = epIdx; epermToEcomb[epIdx] = uComb;
      }
    }
  }
  const cpermSelfSymList: number[] = [];
  {
    const cc = identityCubie();
    for (let comb = 0; comb < N_COMB; comb++) {
      setComb8(cc.ep, comb); for (let i = 8; i < 12; i++) cc.ep[i] = i;
      for (let m2 = 0; m2 < 10; m2++) { const mEp = MOVE_CUBIES[P2_TO_P1[m2]].ep; for (let i = 0; i < 8; i++) tmpEp[i] = cc.ep[mEp[i]]; ecombMoveP2[comb * 10 + m2] = getComb8(tmpEp); }
      for (let s = 0; s < 16; s++) ecombSymConj[comb * 16 + s] = getComb8(conjD4h(cc, s).ep);
    }
    for (let cp = 0; cp < N_CPERM; cp++) {
      setPerm8(cc.cp, cp);
      for (let f = 0; f < 6; f++) { const m = f * 3, mCp = MOVE_CUBIES[m].cp; for (let i = 0; i < 8; i++) tmpCp[i] = cc.cp[mCp[i]]; cpermMove[cp * 18 + m] = getPerm8(tmpCp); }
    }
    derive18(cpermMove, N_CPERM);
    const seen = new Uint8Array(N_CPERM), reps: number[] = [];
    for (let cp = 0; cp < N_CPERM; cp++) {
      if (seen[cp]) continue;
      const cls = reps.length; reps.push(cp); setPerm8(cc.cp, cp);
      let smask = 0;
      for (let s = 0; s < 16; s++) {
        const cp2 = getPerm8(conjD4h(cc, s).cp);
        if (cp2 === cp) smask |= 1 << s;
        if (!seen[cp2]) { seen[cp2] = 1; cpermSymClass[cp2] = cls; cpermSymIdx[cp2] = SYM_INV[s]; }
      }
      cpermSelfSymList.push(smask);
    }
    N_CPERM_SYM = reps.length; cpermClassRep = new Uint16Array(reps);
    const epBaseIdx = [0, 3, 4, 5, 8, 9];
    for (let e = 0; e < N_EPERM; e++) {
      setPerm8(cc.ep, e);
      const eb = e * 10;
      for (let bi = 0; bi < 6; bi++) {
        const m2 = epBaseIdx[bi], mEp = MOVE_CUBIES[P2_TO_P1[m2]].ep;
        for (let i = 0; i < 8; i++) tmpEp[i] = cc.ep[mEp[i]];
        epermMoveP2[eb + m2] = getPerm8(tmpEp);
      }
    }
    for (let e = 0; e < N_EPERM; e++) {
      const eb = e * 10;
      const u1 = epermMoveP2[eb], u2 = epermMoveP2[u1 * 10];
      epermMoveP2[eb + 1] = u2; epermMoveP2[eb + 2] = epermMoveP2[u2 * 10];
      const d1 = epermMoveP2[eb + 5], d2 = epermMoveP2[d1 * 10 + 5];
      epermMoveP2[eb + 6] = d2; epermMoveP2[eb + 7] = epermMoveP2[d2 * 10 + 5];
    }
  }
  logStep('p2Moves');

  // Exact 8-Corner Pruning Table (N_CPERM_SYM 2768 x N_TWIST 2187 = 6.05M bytes, exact 0..9 / >=10)
  {
    const cSelfSym = new Uint16Array(cpermSelfSymList);
    const cpRepMove = new Int32Array(N_CPERM_SYM * 18);
    for (let cls = 0; cls < N_CPERM_SYM; cls++) {
      const cp18 = cpermClassRep[cls] * 18;
      for (let m = 0; m < 18; m++) {
        const ncp = cpermMove[cp18 + m];
        cpRepMove[cls * 18 + m] = (cpermSymClass[ncp] << 4) | cpermSymIdx[ncp];
      }
    }
    cornerPrun = new Uint8Array(N_CPERM_SYM * N_TWIST);
    cornerPrun.fill(10);
    cornerPrun[0] = 0;
    const cq = new Int32Array(1_700_000);
    let head = 0, tail = 1; cq[0] = 0;
    const tm = twistMove, tc = twistConj, cpPrun = cornerPrun;
    while (head < tail) {
      const idx = cq[head++];
      const d = cpPrun[idx];
      if (d >= 8) continue;
      const nd = d + 1;
      const cls = (idx / N_TWIST) | 0, tw = idx - cls * N_TWIST;
      const cls18 = cls * 18, tw18 = tw * 18;
      for (let m = 0; m < 18; m++) {
        const cm = cpRepMove[cls18 + m], ncls = cm >>> 4;
        const ntw = tc[tm[tw18 + m] * 16 + (cm & 15)];
        const nbase = ncls * N_TWIST, nidx = nbase + ntw;
        if (cpPrun[nidx] === 10) {
          cpPrun[nidx] = nd;
          if (nd < 8) cq[tail++] = nidx;
          const smask = cSelfSym[ncls];
          if (smask !== 1) {
            const ntw16 = ntw * 16;
            for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
              const sidx = nbase + tc[ntw16 + s];
              if (cpPrun[sidx] === 10) { cpPrun[sidx] = nd; if (nd < 8) cq[tail++] = sidx; }
            }
          }
        }
      }
    }
    const cpTwList = new Uint16Array(N_TWIST);
    for (let cls = 0; cls < N_CPERM_SYM; cls++) {
      const base = cls * N_TWIST;
      let cnt = 0;
      for (let tw = 0; tw < N_TWIST; tw++) if (cpPrun[base + tw] === 8) cpTwList[cnt++] = tw;
      if (cnt === 0) continue;
      const cls18 = cls * 18;
      for (let m = 0; m < 18; m++) {
        const cm = cpRepMove[cls18 + m], nc = cm >>> 4, sym = cm & 15;
        const nbase = nc * N_TWIST, mOff = m * N_TWIST, symOff = sym * N_TWIST, smask = cSelfSym[nc];
        if (smask === 1) {
          for (let k = 0; k < cnt; k++) {
            const nidx = nbase + tcT[symOff + tmT[mOff + cpTwList[k]]];
            if (cpPrun[nidx] === 10) cpPrun[nidx] = 9;
          }
        } else {
          for (let k = 0; k < cnt; k++) {
            const ntw = tcT[symOff + tmT[mOff + cpTwList[k]]];
            const nidx = nbase + ntw;
            if (cpPrun[nidx] === 10) {
              cpPrun[nidx] = 9;
              const ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s];
                if (cpPrun[sidx] === 10) cpPrun[sidx] = 9;
              }
            }
          }
        }
      }
    }
  }
  logStep('cornerPrun');

  // Queue-based BFS for Phase 2 pruning tables
  const q = new Int32Array(1_000_000);
  cpermSlicePrun.fill(255); cpermSlicePrun[0] = 0;
  {
    let head = 0, tail = 1; q[0] = 0;
    while (head < tail) {
      const cur = q[head++], d = cpermSlicePrun[cur] + 1;
      const cp = (cur / 24) | 0, sp = cur - cp * 24;
      const cpM = cp * 18, spM = sp * 10;
      for (let m2 = 0; m2 < 10; m2++) {
        const nxt = cpermMove[cpM + P2_TO_P1[m2]] * 24 + spermMoveP2[spM + m2];
        if (cpermSlicePrun[nxt] === 255) { cpermSlicePrun[nxt] = d; q[tail++] = nxt; }
      }
    }
  }
  epermSlicePrun.fill(255); epermSlicePrun[0] = 0;
  {
    let head = 0, tail = 1; q[0] = 0;
    while (head < tail) {
      const cur = q[head++], d = epermSlicePrun[cur] + 1;
      const ep = (cur / 24) | 0, sp = cur - ep * 24;
      const epM = ep * 10, spM = sp * 10;
      for (let m2 = 0; m2 < 10; m2++) {
        const nxt = epermMoveP2[epM + m2] * 24 + spermMoveP2[spM + m2];
        if (epermSlicePrun[nxt] === 255) { epermSlicePrun[nxt] = d; q[tail++] = nxt; }
      }
    }
  }
  cpermEcombPrun = new Uint8Array(N_CPERM_SYM * N_COMB);
  cpermEcombPrun.fill(255); cpermEcombPrun[0] = 0;
  {
    const selfSym = new Uint16Array(cpermSelfSymList);
    let head = 0, tail = 1; q[0] = 0;
    while (head < tail) {
      const cur = q[head++], d = cpermEcombPrun[cur] + 1;
      const cls = (cur / N_COMB) | 0, ec = cur - cls * N_COMB;
      const cpM = cpermClassRep[cls] * 18, ecM = ec * 10;
      for (let m2 = 0; m2 < 10; m2++) {
        const ncp = cpermMove[cpM + P2_TO_P1[m2]];
        const ncls = cpermSymClass[ncp], nsym = cpermSymIdx[ncp];
        const cec = ecombSymConj[ecombMoveP2[ecM + m2] * 16 + nsym];
        const nbase = ncls * N_COMB;
        if (cpermEcombPrun[nbase + cec] === 255) {
          cpermEcombPrun[nbase + cec] = d; q[tail++] = nbase + cec;
          const smask = selfSym[ncls];
          if (smask !== 1) for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
            const sidx = nbase + ecombSymConj[cec * 16 + s];
            if (cpermEcombPrun[sidx] === 255) { cpermEcombPrun[sidx] = d; q[tail++] = sidx; }
          }
        }
      }
    }
  }
  console.log("initTables TOTAL:", (performance.now() - tInit0).toFixed(0) + "ms rss=" + Math.round(process.memoryUsage().rss/1048576) + "MB");
}

// ---------------------------------------------------------------------------
// 5. High-Throughput 3-Axis + Corner-Pruned Shifted 6-Axis Engine & Scheduler
// ---------------------------------------------------------------------------

const P1_NEXT_MOVES: Uint8Array[] = [];
const P1_SYM_M0: Uint8Array[] = new Array(7 * 16);
const P1_SYM_M1: Uint8Array[] = new Array(7 * 16);
const P1_SYM_M2: Uint8Array[] = new Array(7 * 16);
const P2_NEXT_MOVES: Uint8Array[] = [];
const P2_FIRST_MOVES: Uint8Array[] = [];
const MOVE_ALLOWED = new Uint8Array(7 * 18);
for (let lf = 0; lf <= 6; lf++) {
  const m1: number[] = [];
  for (let m = 0; m < 18; m++) {
    const f = MOVE_FACE[m];
    if (lf < 6 && (f === lf || (lf >= 3 && f === lf - 3))) continue;
    m1.push(m);
    MOVE_ALLOWED[lf * 18 + m] = 1;
  }
  const u1 = new Uint8Array(m1);
  P1_NEXT_MOVES.push(u1);
  for (let s = 0; s < 16; s++) {
    const a0 = new Uint8Array(u1.length), a1 = new Uint8Array(u1.length), a2 = new Uint8Array(u1.length);
    for (let i = 0; i < u1.length; i++) {
      const m = u1[i];
      a0[i] = SYM_MOVE[s * 18 + m];
      a1[i] = SYM_MOVE_A1[s * 18 + m];
      a2[i] = SYM_MOVE_A2[s * 18 + m];
    }
    P1_SYM_M0[lf * 16 + s] = a0;
    P1_SYM_M1[lf * 16 + s] = a1;
    P1_SYM_M2[lf * 16 + s] = a2;
  }
  const m2: number[] = [], mf: number[] = [];
  for (let k = 0; k < 10; k++) {
    const f = P2_FACE[k];
    if (lf < 6 && f === lf) continue;
    mf.push(k);
    if (lf < 6 && lf >= 3 && f === lf - 3) continue;
    m2.push(k);
  }
  P2_NEXT_MOVES.push(new Uint8Array(m2));
  P2_FIRST_MOVES.push(new Uint8Array(mf));
}

function unmapSolution(moves: readonly number[], axis: number, inv: boolean): number[] {
  let mapped = moves.slice();
  if (axis === 1) for (let i = 0; i < mapped.length; i++) mapped[i] = moveURF3Inv[mapped[i]];
  else if (axis === 2) for (let i = 0; i < mapped.length; i++) mapped[i] = moveURF3[mapped[i]];
  if (inv) {
    const rev: number[] = new Array(mapped.length);
    for (let i = 0; i < mapped.length; i++) {
      const m = mapped[mapped.length - 1 - i];
      rev[i] = MOVE_FACE[m] * 3 + (2 - (m % 3));
    }
    mapped = rev;
  }
  return simplifyMoves(mapped);
}

interface WorkItem { S: number; cLen: number; d1Min: number; d1Max: number; firstCIdx: number; viewIdx: number; }

interface CubeTask {
  id: string;
  cube: Cubie;
  viewCubies: Cubie[];
  viewAxes: number[];
  viewInvs: boolean[];
  bestSol: number[] | null;
  bestLen: number;
  nodesUsed: number;
  workQueue: WorkItem[];
  workIdx: number;
  done: boolean;
}

function makeCubeTask(id: string, cube: Cubie): CubeTask {
  const viewCubies: Cubie[] = [];
  const viewAxes: number[] = [];
  const viewInvs: boolean[] = [];
  for (let axis = 0; axis < 3; axis++) {
    viewCubies.push(conjugateAxis(cube, axis)); viewAxes.push(axis); viewInvs.push(false);
    viewCubies.push(conjugateAxis(invCubie(cube), axis)); viewAxes.push(axis); viewInvs.push(true);
  }
  const workQueue: WorkItem[] = [];
  // Pass 1 (S <= 12)
  for (let d1 = 0; d1 <= 12; d1++) workQueue.push({ S: d1, cLen: 0, d1Min: d1, d1Max: d1, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 12, cLen: 1, d1Min: 0, d1Max: 11, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 12, cLen: 2, d1Min: 0, d1Max: 10, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 12, cLen: 3, d1Min: 0, d1Max: 9, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 12, cLen: 4, d1Min: 0, d1Max: 8, firstCIdx: -1, viewIdx: -1 });
  // Pass 2 (S = 13): highest-yield cLen=0 first, then 1..4, then sharded cLen=5
  workQueue.push({ S: 13, cLen: 0, d1Min: 13, d1Max: 13, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 1, d1Min: 12, d1Max: 12, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 2, d1Min: 11, d1Max: 11, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 3, d1Min: 10, d1Max: 10, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 4, d1Min: 9, d1Max: 9, firstCIdx: -1, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 13, cLen: 5, d1Min: 0, d1Max: 8, firstCIdx: fc, viewIdx: -1 });
  // Pass 3 (S = 14): cLen=0 first (highest G1 yield/node, sharded by view), then cLen=1..4 sharded by firstCIdx
  for (let v = 0; v < 6; v++) workQueue.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 14, cLen: 1, d1Min: 13, d1Max: 13, firstCIdx: fc, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 14, cLen: 2, d1Min: 12, d1Max: 12, firstCIdx: fc, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 14, cLen: 3, d1Min: 11, d1Max: 11, firstCIdx: fc, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 14, cLen: 4, d1Min: 10, d1Max: 10, firstCIdx: fc, viewIdx: -1 });
  // Pass 4 (S = 15): cLen=0 first, then cLen=1..2
  for (let v = 0; v < 6; v++) workQueue.push({ S: 15, cLen: 0, d1Min: 15, d1Max: 15, firstCIdx: -1, viewIdx: v });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 15, cLen: 1, d1Min: 14, d1Max: 14, firstCIdx: fc, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 15, cLen: 2, d1Min: 13, d1Max: 13, firstCIdx: fc, viewIdx: -1 });

  const solved = isSolvedCubie(cube);
  return {
    id, cube, viewCubies, viewAxes, viewInvs,
    bestSol: solved ? [] : null,
    bestLen: solved ? 0 : 30,
    nodesUsed: 0, workQueue, workIdx: 0, done: solved,
  };
}

const p1Moves = new Int32Array(20);
const p2Moves = new Int32Array(20);
const cMoves = new Int32Array(10);
const ssPath = new Int32Array(22);
const c1Path = new Int32Array(22), s1Path = new Int32Array(22), t1Path = new Int32Array(22);
const c2Path = new Int32Array(22), s2Path = new Int32Array(22), t2Path = new Int32Array(22);
const cpPath = new Int32Array(22);
const cStack: Cubie[] = Array.from({ length: 8 }, () => identityCubie());
const cCur1: Cubie = identityCubie();
const cCur2: Cubie = identityCubie();
const tmpX: Cubie = identityCubie();

function runWorkItem(task: CubeTask, item: WorkItem, nodeLimit: number): number {
  const cLen = item.cLen, d1Min = item.d1Min, d1Max = item.d1Max, firstCIdx = item.firstCIdx, onlyView = item.viewIdx;
  if (task.bestLen <= 14 || cLen + d1Min >= task.bestLen) return 0;

  let localNodes = 0;
  let curD1 = d1Min;
  let curS = cLen + d1Min;
  let curView = 0;
  let curCCur: Cubie = cStack[0];
  let hasSs = false;
  let hasU4D4 = false;
  let hasAux = false;
  let ssValid = 0;
  let auxValid = 0;
  let curHasConj = false;
  let curXU4 = 0, curXD4 = 0;
  let p2TargetDepth = 0;
  let maxD2Cap = 12;

  const viewCubies = task.viewCubies, viewAxes = task.viewAxes, viewInvs = task.viewInvs, cube = task.cube;
  const fm = fsMove, prun = fsTwistPrun, fmd = fsMinDist, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9, maxFmd = MAX_FMD, maskD1 = fsMaskD1, smInv = SYM_MOVE_INV;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2, smult = SYM_MULT;
  const mA1 = moveURF3, mA2 = moveURF3Inv, mFace = MOVE_FACE;

  function searchP2(cp: number, ep: number, sp: number, depth: number, lastFace: number): boolean {
    if (depth === 0) {
      if (cp === 0 && ep === 0 && sp === 0) {
        const raw: number[] = new Array(curD1 + p2TargetDepth + cLen);
        for (let i = 0; i < curD1; i++) raw[i] = p1Moves[i];
        for (let i = 0; i < p2TargetDepth; i++) raw[curD1 + i] = P2_TO_P1[p2Moves[i]];
        for (let i = 0; i < cLen; i++) raw[curD1 + p2TargetDepth + i] = cMoves[i];
        const cand = unmapSolution(raw, viewAxes[curView], viewInvs[curView]);
        if (cand.length < task.bestLen && isSolvedCubie(applyMovesCubie(cube, cand))) {
          task.bestSol = cand;
          task.bestLen = cand.length;
          return true;
        }
      }
      return false;
    }
    localNodes++;
    if (localNodes > nodeLimit) return false;
    const moves = depth === p2TargetDepth ? P2_FIRST_MOVES[lastFace] : P2_NEXT_MOVES[lastFace];
    const cpM = cp * 18, epM = ep * 10, spM = sp * 10, rem = depth - 1;
    for (let i = 0; i < moves.length; i++) {
      const m2 = moves[i];
      const ncp = cpm[cpM + P2_TO_P1[m2]];
      const nsp = spermMoveP2[spM + m2];
      if (cpermSlicePrun[ncp * 24 + nsp] > rem) continue;
      const nep = epermMoveP2[epM + m2];
      if (epermSlicePrun[nep * 24 + nsp] > rem) continue;
      if (rem > 0) {
        const h3 = cpermEcombPrun[csc[ncp] * N_COMB + ecombSymConj[epermToEcomb[nep] * 16 + csi[ncp]]];
        if (h3 > rem) continue;
      }
      p2Moves[p2TargetDepth - depth] = m2;
      if (searchP2(ncp, nep, nsp, rem, P2_FACE[m2])) return true;
      if (localNodes > nodeLimit) return false;
    }
    return false;
  }

  function enterP2(cp: number, lastFace: number): void {
    const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;
    const maxD2 = effBest - 1 - curS;
    if (maxD2 < 0) return;

    if (!hasSs) {
      const vc = viewCubies[curView];
      const cEp = curCCur.ep, vEp = vc.ep;
      for (let i = 0; i < 12; i++) tmpX.ep[i] = cEp[vEp[i]];
      ssPath[0] = getSliceSorted(tmpX.ep);
      ssValid = 0;
      hasSs = true;
    }
    for (let i = ssValid; i < curD1; i++) {
      ssPath[i + 1] = sliceSortedMove[ssPath[i] * 18 + p1Moves[i]];
    }
    ssValid = curD1;
    const ss = ssPath[curD1];
    const h1 = cpermSlicePrun[cp * 24 + ss];
    if (h1 > maxD2) return;

    if (!hasU4D4) {
      curXU4 = getU4E(tmpX.ep);
      curXD4 = getD4E(tmpX.ep);
      hasU4D4 = true;
    }
    let u4 = curXU4, d4 = curXD4;
    for (let i = 0; i < curD1; i++) {
      const m = p1Moves[i];
      u4 = u4eMove[u4 * 18 + m];
      d4 = d4eMove[d4 * 18 + m];
    }
    const ep = mergeUD[u4 * 24 + (d4 % 24)];
    const h2 = epermSlicePrun[ep * 24 + ss];
    if (h2 > maxD2) return;
    const h3 = cpermEcombPrun[csc[cp] * N_COMB + ecombSymConj[epermToEcomb[ep] * 16 + csi[cp]]];
    if (h3 > maxD2) return;

    const h = h1 > h2 ? (h1 > h3 ? h1 : h3) : (h2 > h3 ? h2 : h3);
    if (h === 0) {
      p2TargetDepth = 0;
      searchP2(0, 0, 0, 0, lastFace);
      return;
    }
    const cap = maxD2 < maxD2Cap ? maxD2 : maxD2Cap;
    for (let d2 = h; d2 <= cap; d2++) {
      if (curS + d2 >= task.bestLen) break;
      p2TargetDepth = d2;
      if (searchP2(cp, ep, ss, d2, lastFace)) return;
      if (localNodes > nodeLimit) return;
    }
  }

  function finishDepth1(
    s0: number, t0: number,
    c1: number, s1: number, t1: number,
    c2: number, s2: number, t2: number,
    cp: number, lastFace: number
  ): void {
    const lf18 = lastFace * 18, t0_18 = t0 * 18, cp18 = cp * 18;
    const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;
    const maxD2 = effBest - 1 - curS;
    if (maxD2 < 0) return;
    const exBit = maxD2 <= 6 ? le6 : maxD2 === 7 ? le7 : maxD2 === 8 ? le8 : le9;
    const minExPrun = maxD2 < 6 ? 6 - maxD2 : 0;
    const checkFmdEx = maxD2 < maxFmd;

    for (let k = 0; k < 2; k++) {
      const m = DEPTH1_FINISH[s0 * 2 + k];
      if (!MOVE_ALLOWED[lf18 + m] || tm[t0_18 + m] !== 0) continue;
      const nCp = cpm[cp18 + m];
      if (maxD2 <= 9) {
        const fsm1 = fm[c1 * 18 + sm1[s1 * 18 + m]];
        const nc1 = fsm1 >>> 4;
        if (checkFmdEx && fmd[nc1] > maxD2) continue;
        const ns1 = smult[s1 * 16 + (fsm1 & 15)];
        const nt1 = tm[t1 * 18 + mA1[m]];
        const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
        if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
        if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

        const fsm2 = fm[c2 * 18 + sm2[s2 * 18 + m]];
        const nc2 = fsm2 >>> 4;
        if (checkFmdEx && fmd[nc2] > maxD2) continue;
        const ns2 = smult[s2 * 16 + (fsm2 & 15)];
        const nt2 = tm[t2 * 18 + mA2[m]];
        const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
        if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
        if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

        if (cPrun[csc[nCp] * N_TWIST] > maxD2) continue;
      }
      p1Moves[curD1 - 1] = m;
      if (curD1 - 1 < ssValid) ssValid = curD1 - 1;
      enterP2(nCp, mFace[m]);
      if (localNodes > nodeLimit || curS >= task.bestLen) return;
    }
  }

  function ensureAuxRoot(): void {
    if (hasAux) return;
    const v = curView, cCur = curCCur;
    const cCp = cCur.cp, cCo = cCur.co, cEp = cCur.ep, cEo = cCur.eo;
    const vc = viewCubies[v];
    const vCp = vc.cp;
    for (let i = 0; i < 8; i++) tmpX.cp[i] = cCp[vCp[i]];
    cpPath[0] = getPerm8(tmpX.cp);
    if (!curHasConj) {
      if (cLen === 0) {
        cCur1.cp.set(cCp); cCur1.co.set(cCo); cCur1.ep.set(cEp); cCur1.eo.set(cEo);
        cCur2.cp.set(cCp); cCur2.co.set(cCo); cCur2.ep.set(cEp); cCur2.eo.set(cEo);
      } else {
        conjugateAxisInto(cCur, 1, cCur1);
        conjugateAxisInto(cCur, 2, cCur2);
      }
      curHasConj = true;
    }
    const ax = v >> 1, invBit = v & 1;
    const vc1 = viewCubies[((ax + 1) % 3) * 2 + invBit];
    const v1Ep = vc1.ep, v1Eo = vc1.eo, v1Cp = vc1.cp, v1Co = vc1.co;
    const c1Ep = cCur1.ep, c1Eo = cCur1.eo, c1Co = cCur1.co;
    let comb1 = 0, k1 = 0, fl1 = 0;
    for (let i = 0; i < 11; i++) {
      const e = v1Ep[i];
      if (c1Ep[e] >= 8) { k1++; comb1 += C_NK[i * 13 + k1]; }
      fl1 = (fl1 << 1) | (c1Eo[e] ^ v1Eo[i]);
    }
    if (c1Ep[v1Ep[11]] >= 8) { k1++; comb1 += C_NK[11 * 13 + k1]; }
    const fsm1 = fsRawToSym[fl1 * N_SLICE + (494 - comb1)];
    c1Path[0] = fsm1 >>> 4; s1Path[0] = fsm1 & 15;
    let tw1 = 0;
    for (let i = 0; i < 7; i++) { const s = c1Co[v1Cp[i]] + v1Co[i]; tw1 = tw1 * 3 + (s >= 3 ? s - 3 : s); }
    t1Path[0] = tw1;

    const vc2 = viewCubies[((ax + 2) % 3) * 2 + invBit];
    const v2Ep = vc2.ep, v2Eo = vc2.eo, v2Cp = vc2.cp, v2Co = vc2.co;
    const c2Ep = cCur2.ep, c2Eo = cCur2.eo, c2Co = cCur2.co;
    let comb2 = 0, k2 = 0, fl2 = 0;
    for (let i = 0; i < 11; i++) {
      const e = v2Ep[i];
      if (c2Ep[e] >= 8) { k2++; comb2 += C_NK[i * 13 + k2]; }
      fl2 = (fl2 << 1) | (c2Eo[e] ^ v2Eo[i]);
    }
    if (c2Ep[v2Ep[11]] >= 8) { k2++; comb2 += C_NK[11 * 13 + k2]; }
    const fsm2 = fsRawToSym[fl2 * N_SLICE + (494 - comb2)];
    c2Path[0] = fsm2 >>> 4; s2Path[0] = fsm2 & 15;
    let tw2 = 0;
    for (let i = 0; i < 7; i++) { const s = c2Co[v2Cp[i]] + v2Co[i]; tw2 = tw2 * 3 + (s >= 3 ? s - 3 : s); }
    t2Path[0] = tw2;

    auxValid = 0;
    hasAux = true;
  }

  function syncAux(targetPos: number): void {
    if (!hasAux) ensureAuxRoot();
    let cc1 = c1Path[auxValid], cs1 = s1Path[auxValid], ct1 = t1Path[auxValid];
    let cc2 = c2Path[auxValid], cs2 = s2Path[auxValid], ct2 = t2Path[auxValid];
    let ccp = cpPath[auxValid];
    for (let i = auxValid; i < targetPos; i++) {
      const m = p1Moves[i];
      const fsm1 = fm[cc1 * 18 + sm1[cs1 * 18 + m]];
      cc1 = fsm1 >>> 4; cs1 = smult[cs1 * 16 + (fsm1 & 15)]; ct1 = tm[ct1 * 18 + mA1[m]];
      const fsm2 = fm[cc2 * 18 + sm2[cs2 * 18 + m]];
      cc2 = fsm2 >>> 4; cs2 = smult[cs2 * 16 + (fsm2 & 15)]; ct2 = tm[ct2 * 18 + mA2[m]];
      ccp = cpm[ccp * 18 + m];
      const ni = i + 1;
      c1Path[ni] = cc1; s1Path[ni] = cs1; t1Path[ni] = ct1;
      c2Path[ni] = cc2; s2Path[ni] = cs2; t2Path[ni] = ct2;
      cpPath[ni] = ccp;
    }
    auxValid = targetPos;
  }

  function searchP1Fast(c0: number, s0: number, t0: number, depth: number, lastFace: number): void {
    const rem = depth - 1;
    const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;
    const remTotal = rem + (effBest - 1 - curS);
    if (remTotal <= 9 || depth <= 1) {
      const pos = curD1 - depth;
      syncAux(pos);
      searchP1(c0, s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], depth, lastFace);
      return;
    }
    localNodes++;
    if (localNodes > nodeLimit) return;
    const moves = P1_NEXT_MOVES[lastFace];
    const mLen = moves.length;
    const symM0 = P1_SYM_M0[lastFace * 16 + s0];
    const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
    const pos = curD1 - depth;
    const nextPos = pos + 1;

    if (rem <= 9) {
      const checkFmd0 = rem < maxFmd;
      const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
      const minUdPrun = rem < 6 ? 6 - rem : 0;
      const nextNeedsAux = remTotal === 10; // next call has remTotal === 9!
      for (let i = 0; i < mLen; i++) {
        const fsm0 = fm[c0_18 + symM0[i]];
        const nc0 = fsm0 >>> 4;
        if (checkFmd0 && fmd[nc0] > rem) continue;
        const m = moves[i];
        const ns0 = smult[s0_16 + (fsm0 & 15)];
        const nt0 = tm[t0_18 + m];
        const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
        if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;

        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        if (pos < auxValid) auxValid = pos;
        if (nextNeedsAux) {
          syncAux(nextPos);
          searchP1(nc0, ns0, nt0, c1Path[nextPos], s1Path[nextPos], t1Path[nextPos], c2Path[nextPos], s2Path[nextPos], t2Path[nextPos], cpPath[nextPos], rem, mFace[m]);
        } else {
          searchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
        }
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    } else {
      for (let i = 0; i < mLen; i++) {
        const m = moves[i];
        const fsm0 = fm[c0_18 + symM0[i]];
        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        if (pos < auxValid) auxValid = pos;
        searchP1Fast(fsm0 >>> 4, smult[s0_16 + (fsm0 & 15)], tm[t0_18 + m], rem, mFace[m]);
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    }
  }

  function searchP1(
    c0: number, s0: number, t0: number,
    c1: number, s1: number, t1: number,
    c2: number, s2: number, t2: number,
    cp: number, depth: number, lastFace: number
  ): void {
    if (depth === 0) {
      if (c0 === 0 && t0 === 0) enterP2(cp, lastFace);
      return;
    }
    if (depth === 1) {
      if (c0 === DEPTH1_CLS && tc[t0 * 16 + s0] === DEPTH1_TWIST) {
        finishDepth1(s0, t0, c1, s1, t1, c2, s2, t2, cp, lastFace);
      }
      return;
    }
    localNodes++;
    if (localNodes > nodeLimit) return;
    const rem = depth - 1;
    const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;
    const remTotal = rem + (effBest - 1 - curS);

    if (rem === 1) {
      let mask = maskD1[c0];
      if (mask === 0) return;
      const pos = curD1 - 2;
      const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16, s0_18 = s0 * 18, lf18 = lastFace * 18;
      if (remTotal <= 9) {
        const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
        const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
        const checkFmdEx = remTotal < maxFmd;
        const c1_18 = c1 * 18, t1_18 = t1 * 18, s1_16 = s1 * 16, s1_18 = s1 * 18;
        const c2_18 = c2 * 18, t2_18 = t2 * 18, s2_16 = s2 * 16, s2_18 = s2 * 18;
        const cp18 = cp * 18;
        while (mask !== 0) {
          const lsb = mask & -mask;
          mask ^= lsb;
          const rm = 31 - Math.clz32(lsb);
          const m = smInv[s0_18 + rm];
          if (!MOVE_ALLOWED[lf18 + m]) continue;
          const fsm0 = fm[c0_18 + rm];
          const ns0 = smult[s0_16 + (fsm0 & 15)];
          const nt0 = tm[t0_18 + m];
          if (tc[nt0 * 16 + ns0] !== DEPTH1_TWIST) continue;

          const fsm1 = fm[c1_18 + sm1[s1_18 + m]];
          const nc1 = fsm1 >>> 4;
          if (checkFmdEx && fmd[nc1] > remTotal) continue;
          const ns1 = smult[s1_16 + (fsm1 & 15)];
          const nt1 = tm[t1_18 + mA1[m]];
          const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
          if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
          if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

          const fsm2 = fm[c2_18 + sm2[s2_18 + m]];
          const nc2 = fsm2 >>> 4;
          if (checkFmdEx && fmd[nc2] > remTotal) continue;
          const ns2 = smult[s2_16 + (fsm2 & 15)];
          const nt2 = tm[t2_18 + mA2[m]];
          const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
          if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
          if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

          const nCp = cpm[cp18 + m];
          if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

          p1Moves[pos] = m;
          if (pos < ssValid) ssValid = pos;
          finishDepth1(ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, nCp, mFace[m]);
          if (localNodes > nodeLimit || curS >= task.bestLen) return;
        }
      } else {
        const c1_18 = c1 * 18, t1_18 = t1 * 18, s1_16 = s1 * 16, s1_18 = s1 * 18;
        const c2_18 = c2 * 18, t2_18 = t2 * 18, s2_16 = s2 * 16, s2_18 = s2 * 18;
        const cp18 = cp * 18;
        while (mask !== 0) {
          const lsb = mask & -mask;
          mask ^= lsb;
          const rm = 31 - Math.clz32(lsb);
          const m = smInv[s0_18 + rm];
          if (!MOVE_ALLOWED[lf18 + m]) continue;
          const fsm0 = fm[c0_18 + rm];
          const ns0 = smult[s0_16 + (fsm0 & 15)];
          const nt0 = tm[t0_18 + m];
          if (tc[nt0 * 16 + ns0] !== DEPTH1_TWIST) continue;
          const nCp = cpm[cp18 + m];
          const fsm1 = fm[c1_18 + sm1[s1_18 + m]];
          const fsm2 = fm[c2_18 + sm2[s2_18 + m]];
          p1Moves[pos] = m;
          if (pos < ssValid) ssValid = pos;
          finishDepth1(
            ns0, nt0,
            fsm1 >>> 4, smult[s1_16 + (fsm1 & 15)], tm[t1_18 + mA1[m]],
            fsm2 >>> 4, smult[s2_16 + (fsm2 & 15)], tm[t2_18 + mA2[m]],
            nCp, mFace[m]
          );
          if (localNodes > nodeLimit || curS >= task.bestLen) return;
        }
      }
      return;
    }

    const moves = P1_NEXT_MOVES[lastFace];
    const mLen = moves.length;
    const lf16 = lastFace * 16;
    const symM0 = P1_SYM_M0[lf16 + s0];
    const symM1 = P1_SYM_M1[lf16 + s1];
    const symM2 = P1_SYM_M2[lf16 + s2];
    const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
    const c1_18 = c1 * 18, t1_18 = t1 * 18, s1_16 = s1 * 16;
    const c2_18 = c2 * 18, t2_18 = t2 * 18, s2_16 = s2 * 16;
    const cp18 = cp * 18;
    const pos = curD1 - depth;
    const checkUd = rem <= 9;
    const checkFmd0 = rem < maxFmd;
    const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
    const minUdPrun = rem < 6 ? 6 - rem : 0;

    if (remTotal <= 9) {
      const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
      const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
      const checkFmdEx = remTotal < maxFmd;
      for (let i = 0; i < mLen; i++) {
        const fsm0 = fm[c0_18 + symM0[i]];
        const nc0 = fsm0 >>> 4;
        if (checkFmd0 && fmd[nc0] > rem) continue;
        const m = moves[i];
        const ns0 = smult[s0_16 + (fsm0 & 15)];
        const nt0 = tm[t0_18 + m];
        if (checkUd) {
          const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
          if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
          if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
        }

        const fsm1 = fm[c1_18 + symM1[i]];
        const nc1 = fsm1 >>> 4;
        if (checkFmdEx && fmd[nc1] > remTotal) continue;
        const ns1 = smult[s1_16 + (fsm1 & 15)];
        const nt1 = tm[t1_18 + mA1[m]];
        const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
        if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
        if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

        const fsm2 = fm[c2_18 + symM2[i]];
        const nc2 = fsm2 >>> 4;
        if (checkFmdEx && fmd[nc2] > remTotal) continue;
        const ns2 = smult[s2_16 + (fsm2 & 15)];
        const nt2 = tm[t2_18 + mA2[m]];
        const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
        if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
        if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

        const nCp = cpm[cp18 + m];
        if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        searchP1(nc0, ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, nCp, rem, mFace[m]);
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    } else if (checkUd) {
      for (let i = 0; i < mLen; i++) {
        const fsm0 = fm[c0_18 + symM0[i]];
        const nc0 = fsm0 >>> 4;
        if (checkFmd0 && fmd[nc0] > rem) continue;
        const m = moves[i];
        const ns0 = smult[s0_16 + (fsm0 & 15)];
        const nt0 = tm[t0_18 + m];
        const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
        if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;

        const nCp = cpm[cp18 + m];
        const fsm1 = fm[c1_18 + symM1[i]];
        const fsm2 = fm[c2_18 + symM2[i]];
        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        searchP1(
          nc0, ns0, nt0,
          fsm1 >>> 4, smult[s1_16 + (fsm1 & 15)], tm[t1_18 + mA1[m]],
          fsm2 >>> 4, smult[s2_16 + (fsm2 & 15)], tm[t2_18 + mA2[m]],
          nCp, rem, mFace[m]
        );
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    } else {
      for (let i = 0; i < mLen; i++) {
        const m = moves[i];
        const fsm0 = fm[c0_18 + symM0[i]];
        const fsm1 = fm[c1_18 + symM1[i]];
        const fsm2 = fm[c2_18 + symM2[i]];
        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        searchP1(
          fsm0 >>> 4, smult[s0_16 + (fsm0 & 15)], tm[t0_18 + m],
          fsm1 >>> 4, smult[s1_16 + (fsm1 & 15)], tm[t1_18 + mA1[m]],
          fsm2 >>> 4, smult[s2_16 + (fsm2 & 15)], tm[t2_18 + mA2[m]],
          cpm[cp18 + m], rem, mFace[m]
        );
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    }
  }

  function shiftDfs(cCur: Cubie, depthLeft: number, lastFace: number): void {
    if (depthLeft === 0) {
      const cCo = cCur.co, cCp = cCur.cp, cEp = cCur.ep, cEo = cCur.eo;
      curHasConj = false;
      const vStart = onlyView >= 0 ? onlyView : 0;
      const vEnd = onlyView >= 0 ? onlyView + 1 : 6;
      const rootBit = d1Max <= 6 ? le6 : d1Max === 7 ? le7 : d1Max === 8 ? le8 : le9;
      for (let v = vStart; v < vEnd; v++) {
        localNodes++;
        if (task.bestLen <= 14 || cLen + d1Min >= task.bestLen || localNodes > nodeLimit) return;
        const vc = viewCubies[v];
        const vCp = vc.cp, vCo = vc.co, vEp = vc.ep, vEo = vc.eo;
        let comb = 0, k = 0, fl0 = 0;
        for (let i = 0; i < 11; i++) {
          const e = vEp[i];
          if (cEp[e] >= 8) { k++; comb += C_NK[i * 13 + k]; }
          fl0 = (fl0 << 1) | (cEo[e] ^ vEo[i]);
        }
        if (cEp[vEp[11]] >= 8) { k++; comb += C_NK[11 * 13 + k]; }
        const sl0 = 494 - comb;
        const fsm0 = fsRawToSym[fl0 * N_SLICE + sl0];
        const cls0 = fsm0 >>> 4;
        if (fmd[cls0] > d1Max) continue;
        const sym0 = fsm0 & 15;
        let tw0 = 0;
        for (let i = 0; i < 7; i++) { const s = cCo[vCp[i]] + vCo[i]; tw0 = tw0 * 3 + (s >= 3 ? s - 3 : s); }
        const idx0 = cls0 * N_TWIST + tc[tw0 * 16 + sym0];
        if (d1Max <= 9 && (rootBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        let h1: number;
        if (d1Min === d1Max && d1Max >= 8) {
          h1 = d1Max;
        } else if ((le6[idx0 >>> 5] & (1 << idx0)) !== 0) {
          const pv = (prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15;
          h1 = pv > 0 ? 6 - pv : 6;
        } else if ((le7[idx0 >>> 5] & (1 << idx0)) !== 0) {
          h1 = 7;
        } else if ((le8[idx0 >>> 5] & (1 << idx0)) !== 0) {
          h1 = 8;
        } else if ((le9[idx0 >>> 5] & (1 << idx0)) !== 0) {
          h1 = 9;
        } else {
          h1 = 10;
        }
        if (h1 > d1Max) continue;

         curView = v;
        curCCur = cCur;
        hasSs = false;
        hasU4D4 = false;
        hasAux = false;
        auxValid = 0;
        const rootMaxTotal = task.bestLen - 1 - cLen;
        if (rootMaxTotal <= 9) {
          ensureAuxRoot();
          if (cPrun[csc[cpPath[0]] * N_TWIST + tc[tw0 * 16 + csi[cpPath[0]]]] > rootMaxTotal) continue;
          const rBit = rootMaxTotal <= 6 ? le6 : rootMaxTotal === 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          const minRPrun = rootMaxTotal < 6 ? 6 - rootMaxTotal : 0;
          if (fmd[c1Path[0]] > rootMaxTotal) continue;
          const idx1 = c1Path[0] * N_TWIST + tc[t1Path[0] * 16 + s1Path[0]];
          if ((rBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
          if (minRPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minRPrun) continue;
          if (fmd[c2Path[0]] > rootMaxTotal) continue;
          const idx2 = c2Path[0] * N_TWIST + tc[t2Path[0] * 16 + s2Path[0]];
          if ((rBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
          if (minRPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minRPrun) continue;
        }

        const startD1 = h1 > d1Min ? h1 : d1Min;
        for (let d1 = startD1; d1 <= d1Max; d1++) {
          curD1 = d1;
          curS = cLen + d1;
          if (curS >= task.bestLen || task.bestLen <= 14 || localNodes > nodeLimit) break;
          const effBestRoot = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;
          maxD2Cap = task.bestSol === null ? 13 : Math.min(curS <= 5 ? 13 : 12, effBestRoot - 1 - curS);
          ssValid = 0;
          searchP1Fast(cls0, sym0, tw0, d1, 6);
        }
      }
     return;
    }
    const pos = cLen - depthLeft;
    const nextC = cStack[pos + 1];
    if (pos === 0 && firstCIdx >= 0) {
      const m = NON_P2_MOVES[firstCIdx];
      mulCubieInto(cCur, MOVE_CUBIES[m], nextC);
      cMoves[0] = m;
      shiftDfs(nextC, depthLeft - 1, mFace[m]);
      return;
    }
    const moves = pos === 0 ? NON_P2_MOVES : P1_NEXT_MOVES[lastFace];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      mulCubieInto(cCur, MOVE_CUBIES[m], nextC);
      cMoves[pos] = m;
      shiftDfs(nextC, depthLeft - 1, mFace[m]);
      if (localNodes > nodeLimit || task.bestLen <= 14 || cLen + d1Min >= task.bestLen) return;
    }
  }

  shiftDfs(cStack[0], cLen, 6);
  task.nodesUsed += localNodes;
  return localNodes;
}

function solveSetMode(tasks: CubeTask[], totalSetBudget: number, mode: number): void {
  let setNodes = 0;

  // For mode 4 (or 5), reorder S=14 cLen=0 views to 0, 2, 4, 1, 3, 5 (1 per axis first!)
  if (mode === 4 || mode === 5) {
    const viewOrder = [0, 2, 4, 1, 3, 5];
    for (const task of tasks) {
      for (const S of [14, 15]) {
        let start = -1;
        for (let i = 0; i < task.workQueue.length; i++) {
          if (task.workQueue[i].S === S && task.workQueue[i].cLen === 0) { start = i; break; }
        }
        if (start >= 0) {
          for (let k = 0; k < 6; k++) task.workQueue[start + k].viewIdx = viewOrder[k];
        }
      }
    }
  }

  // Pass 1: Exhaust S = 0..12 on all cubes (~0.2s/cube)
  for (const task of tasks) {
    while (!task.done && task.workIdx < task.workQueue.length && task.workQueue[task.workIdx].S <= 12) {
      const item = task.workQueue[task.workIdx++];
      if (task.bestLen <= 14) { task.done = true; break; }
      setNodes += runWorkItem(task, item, 4_000_000);
    }
    if (task.bestSol === null) {
      while (task.bestSol === null && task.workIdx < task.workQueue.length) {
        const item = task.workQueue[task.workIdx++];
        setNodes += runWorkItem(task, item, 4_000_000);
      }
    }
  }

  // Unified difficulty-aware priority scheduler across S >= 13
  while (setNodes < totalSetBudget) {
    let bestIdx = -1;
    let bestKey = -1e9;
    let bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      let item = t.workQueue[t.workIdx];
      if (t.bestLen <= 16 && item.S === 13 && item.cLen === 5) {
        while (t.workIdx < t.workQueue.length && t.workQueue[t.workIdx].S === 13 && t.workQueue[t.workIdx].cLen === 5) t.workIdx++;
        if (t.workIdx >= t.workQueue.length) continue;
        item = t.workQueue[t.workIdx];
      }
      const nextS = item.S;
      const mUsed = Math.floor(t.nodesUsed / 1_000_000);
      let key: number;
      if (mode === 1 || mode === 4) {
        // Mode 1/4: Resolve >=19 first (S=13 + S=14 c0), then 18 at S=13, etc.
        const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
        const sPen = (nextS - 13) * 150;
        const cPen = item.cLen === 5 ? 40 : 0;
        key = lenWeight - sPen - cPen - mUsed * 12;
      } else if (mode === 2 || mode === 5) {
        // Mode 2/5: Balanced EV-Interleaved: >=19 S=13 first, then interleave >=19 S=14 c0 with 18 S=13 c0..4
        if (t.bestLen >= 19 && nextS === 13) key = 2600 - item.cLen * 5 - mUsed * 5;
        else if (t.bestLen >= 19 && nextS === 14 && item.cLen === 0) key = 2180 - mUsed * 14;
        else if (t.bestLen === 18 && nextS === 13 && item.cLen <= 4) key = 2070 - item.cLen * 5 - mUsed * 14;
        else if (t.bestLen === 18 && nextS === 13) key = 1920 - mUsed * 12;
        else {
          const lw = t.bestLen >= 19 ? 2100 : t.bestLen === 18 ? 1900 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
          key = lw - (nextS - 13) * 150 - mUsed * 12;
        }
      } else {
        // Mode 3: >=19 S=13 -> 18 S=13 c0 (cheap ~1M/cube!) -> >=19 S=14 c0 -> 18 S=13 c1..5
        if (t.bestLen >= 19 && nextS === 13) key = 2600 - item.cLen * 5 - mUsed * 5;
        else if (t.bestLen === 18 && nextS === 13 && item.cLen === 0) key = 2300 - mUsed * 10;
        else if (t.bestLen >= 19 && nextS === 14 && item.cLen === 0) key = 2180 - mUsed * 8;
        else if (t.bestLen === 18 && nextS === 13) key = 2000 - (item.cLen === 5 ? 80 : 0) - mUsed * 12;
        else {
          const lw = t.bestLen >= 19 ? 2100 : t.bestLen === 18 ? 1900 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
          key = lw - (nextS - 13) * 150 - mUsed * 12;
        }
      }
      if (key > bestKey || (key === bestKey && t.nodesUsed < bestNodes)) {
        bestKey = key;
        bestNodes = t.nodesUsed;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
    const rem = totalSetBudget - setNodes;
    const itemCap = item.cLen === 0 ? 10_000_000 : 4_000_000;
    setNodes += runWorkItem(t, item, Math.min(rem, itemCap));
  }
}

initTables();

function scoreCube(len: number, par: number): number {
  return 200 + 800 * Math.min(1, par / len) ** 2;
}

// Load Practice
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const practiceCubies = manifest.instances.map((inst: any) => ({
  id: inst.id,
  cube: fromFacelets(readFileSync(join('kit/practice/input', inst.id, 'cube.txt'), 'utf8').trim()),
  par: inst.key.par,
  L: inst.key.L,
}));

// Generate 5 independent OOS sets (exact same seed 135792468 as earlier comparisons!)
let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
const oosSets: { id: string; cube: Cubie; par: number; L: number }[][] = [];
for (let s = 1; s <= 5; s++) {
  const insts = Array.from({ length: 10 }, (_, k) => ({ id: 'o' + (k + 1), ...generate(rng) }));
  oosSets.push(insts.map((inst: any) => ({
    id: inst.id,
    cube: fromFacelets(inst.files['cube.txt'].trim()),
    par: inst.key.par,
    L: inst.key.L,
  })));
}

function evalSet(items: { id: string; cube: Cubie; par: number; L: number }[], budget: number, mode: number) {
  const tasks = items.map((it) => makeCubeTask(it.id, it.cube));
  const t0 = performance.now();
  solveSetMode(tasks, budget, mode);
  const ms = performance.now() - t0;
  let pts = 0;
  const lens: string[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const len = tasks[i].bestSol!.length;
    if (!isSolvedCubie(applyMovesCubie(tasks[i].cube, tasks[i].bestSol!))) throw new Error('INVALID ' + tasks[i].id);
    pts += scoreCube(len, items[i].par);
    lens.push(len + '/' + items[i].L);
  }
  return { score: Math.round(pts * 100), ms, lens: lens.join(' ') };
}

for (const budget of [31_500_000, 32_000_000, 32_500_000, 33_000_000, 33_500_000, 34_000_000]) {
  const tasks = practiceCubies.map((it: any) => makeCubeTask(it.id, it.cube));
  const t0 = performance.now();
  solveSetMode(tasks, budget, 4);
  const ms = performance.now() - t0;
  let pts = 0;
  const info = tasks.map((t: CubeTask, i: number) => {
    const len = t.bestSol!.length;
    pts += scoreCube(len, practiceCubies[i].par);
    const nxt = t.workIdx < t.workQueue.length ? 'S' + t.workQueue[t.workIdx].S + 'c' + t.workQueue[t.workIdx].cLen + (t.workQueue[t.workIdx].viewIdx>=0?'v'+t.workQueue[t.workIdx].viewIdx:'') : 'DONE';
    return t.id + ':' + len + '/' + practiceCubies[i].L + '(' + (t.nodesUsed/1e6).toFixed(2) + 'M,' + nxt + ')';
  });
  console.log(`PR ${(budget/1e6).toFixed(1)}M: score=${Math.round(pts*100)} solve=${ms.toFixed(0)}ms nps=${Math.round(budget/(ms/1000))}`);
  console.log('  ' + info.join(' '));
}
