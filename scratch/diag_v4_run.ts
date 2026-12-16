// Rubik's Cube 3x3x3 Solver — Stage 3:
// Shifted 6-Axis Two-Phase Solver (cube * A * B * C = I, B in G1)
// - 16-fold D4h symmetry-reduced FlipSlice x Twist pruning table (0..9 / >=10, SWAR build)
// - Exact 8-Corner pruning table (CPermSym 2768 x Twist 2187 = 6.05M, exact 0..9 / >=10)
//   checked lazily on Phase 1 survivors whenever rem + maxD2 <= 9
// - O(1) depth-1 elimination + L1-cached fsMinDist pre-filter
// - Prefix-cached lazy two-stage Phase 2 entry (cp+ss before u4/d4)
// - Deterministic set-wide fair priority node scheduler (zero clock reads)

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// 1. Cube Model (URFDLB facelet order, 8 corners, 12 edges, 18 HTM moves)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) MOVE_NAMES.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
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
    const m = moves[i];
    const f = (m / 3) | 0;
    const p = (m % 3) + 1;
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const pf = (prev / 3) | 0;
      if (pf === f) {
        const np = ((prev % 3) + 1 + p) % 4;
        if (np === 0) out.pop();
        else out[out.length - 1] = f * 3 + (np - 1);
        continue;
      }
      if (out.length > 1 && Math.abs(pf - f) === 3) {
        const prev2 = out[out.length - 2];
        if (((prev2 / 3) | 0) === f) {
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
const SYM_INV = new Uint8Array(16);
const SYM_MULT = new Uint8Array(16 * 16);
for (let s = 0; s < 16; s++) for (let m = 0; m < 18; m++) {
  const cm = conjD4h(MOVE_CUBIES[m], s);
  for (let m2 = 0; m2 < 18; m2++) if (cubieEquals(cm, MOVE_CUBIES[m2])) { SYM_MOVE[s * 18 + m] = m2; break; }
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
// 4. Move, Symmetry, and Pruning Tables
// ---------------------------------------------------------------------------

const P2_TO_P1 = new Uint8Array([0, 1, 2, 4, 7, 9, 10, 11, 13, 16]);
const IS_P2_MOVE = new Uint8Array(18);
for (let i = 0; i < 10; i++) IS_P2_MOVE[P2_TO_P1[i]] = 1;
const NON_P2_MOVES: number[] = [];
for (let m = 0; m < 18; m++) if (!IS_P2_MOVE[m]) NON_P2_MOVES.push(m);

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
let fsMove: Int32Array;
let fsSelfSym: Uint16Array;
let fsMinDist: Uint8Array;
let fsTwistPrun: Uint8Array;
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
let cornerPrun: Uint8Array; // Exact 8-corner distance (0..9 / >=10, 6.05M bytes)

let tInitStart = 0;
function initTables(): void {
  tInitStart = performance.now();
  let tMark = tInitStart;
  const lap = (label: string) => { const now = performance.now(); console.log('[init]', label, (now - tMark).toFixed(0) + 'ms'); tMark = now; };
  const c = identityCubie(), tmpEp = new Uint8Array(12), tmpCp = new Uint8Array(8);
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(c, t);
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = getTwist(mulCubie(c, MOVE_CUBIES[m]));
    for (let s = 0; s < 16; s++) twistConj[t * 16 + s] = getTwist(conjD4h(c, s));
  }
  c.co.fill(0);
  for (let fl = 0; fl < N_FLIP; fl++) {
    setFlip(c, fl);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep, mEo = MOVE_CUBIES[m].eo;
      let r = 0; for (let i = 0; i < 11; i++) r = (r << 1) | ((c.eo[mEp[i]] + mEo[i]) & 1);
      flipMove[fl * 18 + m] = r;
    }
  }
  c.eo.fill(0);
  for (let sl = 0; sl < N_SLICE; sl++) {
    setSlice(c.ep, sl);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]];
      sliceMove[sl * 18 + m] = getSlice(tmpEp);
    }
  }

  lap("basic move tables");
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
      for (let m = 0; m < 18; m++) { const ncls = fsMove[base + m] >>> 4; if (fsMinDist[ncls] === 255) { fsMinDist[ncls] = d; fq[tail++] = ncls; } }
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
  }

  lap("fsSym + fsMove + fsMinDist");
  // FlipSlice x Twist pruning table up to depth 9 (unvisited = 10 meaning >= 10)
  {
    const TOTAL = N_FS * N_TWIST;
    const byteLen = ((TOTAL + 7) >>> 3) << 2;
    fsTwistPrun = new Uint8Array(byteLen);
    fsTwistPrun.fill(0xaa);
    fsTwistPrun[0] = 0xa0;
    const fm = fsMove, fss = fsSelfSym, tm = twistMove, tc = twistConj, prun = fsTwistPrun;

    let curQ = new Int32Array(900_000), nextQ = new Int32Array(900_000), curLen = 1;
    curQ[0] = 0;
    for (let depth = 0; depth <= 7; depth++) {
      const nextD = depth + 1; let nextLen = 0; const rec = depth <= 6;
      for (let qi = 0; qi < curLen; qi++) {
        const idx = curQ[qi], cls = (idx / N_TWIST) | 0, tw = idx - cls * N_TWIST;
        const cls18 = cls * 18, tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const fsm = fm[cls18 + m], ncls = fsm >>> 4;
          const ntw = tc[tm[tw18 + m] * 16 + (fsm & 15)];
          const nidx = ncls * N_TWIST + ntw, b = nidx >>> 1, sh = (nidx & 1) << 2;
          const cb = prun[b];
          if (((cb >>> sh) & 15) === 10) {
            prun[b] = (cb & ~(15 << sh)) | (nextD << sh);
            if (rec) nextQ[nextLen++] = nidx;
            const smask = fss[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s], sb = sidx >>> 1, ssh = (sidx & 1) << 2;
                const scb = prun[sb];
                if (((scb >>> ssh) & 15) === 10) { prun[sb] = (scb & ~(15 << ssh)) | (nextD << ssh); if (rec) nextQ[nextLen++] = sidx; }
              }
            }
          }
        }
      }
      if (rec) { const t = curQ; curQ = nextQ; nextQ = t; curLen = nextLen; }
    }

    const u32 = new Uint32Array(prun.buffer);
    const nWords = (TOTAL + 7) >>> 3;
    for (let wi = 0; wi < nWords; wi++) {
      const w = u32[wi];
      const x = w ^ 0x88888888;
      const mask = ~(x | ((x & 0x77777777) + 0x77777777)) & 0x88888888;
      if (mask === 0) continue;
      const baseIdx = wi << 3;
      for (let nib = 0; nib < 8; nib++) {
        if ((mask & (8 << (nib << 2))) === 0) continue;
        const idx = baseIdx + nib;
        if (idx >= TOTAL) break;
        const cls = (idx / N_TWIST) | 0, tw = idx - cls * N_TWIST;
        const cls18 = cls * 18, tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const fsm = fm[cls18 + m], ncls = fsm >>> 4;
          const ntw = tc[tm[tw18 + m] * 16 + (fsm & 15)];
          const nidx = ncls * N_TWIST + ntw, nb = nidx >>> 1, sh = (nidx & 1) << 2;
          const curB = prun[nb];
          if (((curB >>> sh) & 15) === 10) {
            prun[nb] = (curB & ~(15 << sh)) | (9 << sh);
            const smask = fss[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s], sb = sidx >>> 1, ssh = (sidx & 1) << 2;
                const sB = prun[sb];
                if (((sB >>> ssh) & 15) === 10) prun[sb] = (sB & ~(15 << ssh)) | (9 << ssh);
              }
            }
          }
        }
      }
    }
  }

  lap("fsTwistPrun (depth 0..9)");
  // Phase 2 move tables & CPerm symmetry classes
  for (let ss = 0; ss < N_SLICE_SORTED; ss++) {
    setSliceSorted(c.ep, ss);
    for (let m = 0; m < 18; m++) { const mEp = MOVE_CUBIES[m].ep; for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]]; sliceSortedMove[ss * 18 + m] = getSliceSorted(tmpEp); }
  }
  for (let sp = 0; sp < N_SPERM; sp++) for (let m2 = 0; m2 < 10; m2++) spermMoveP2[sp * 10 + m2] = sliceSortedMove[sp * 18 + P2_TO_P1[m2]];
  for (let u = 0; u < N_SLICE_SORTED; u++) {
    setU4E(c.ep, u);
    for (let m = 0; m < 18; m++) { const mEp = MOVE_CUBIES[m].ep; for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]]; u4eMove[u * 18 + m] = getU4E(tmpEp); }
  }
  for (let d = 0; d < N_SLICE_SORTED; d++) {
    setD4E(c.ep, d);
    for (let m = 0; m < 18; m++) { const mEp = MOVE_CUBIES[m].ep; for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]]; d4eMove[d * 18 + m] = getD4E(tmpEp); }
  }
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
      for (let m = 0; m < 18; m++) { const mCp = MOVE_CUBIES[m].cp; for (let i = 0; i < 8; i++) tmpCp[i] = cc.cp[mCp[i]]; cpermMove[cp * 18 + m] = getPerm8(tmpCp); }
    }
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
    for (let e = 0; e < N_EPERM; e++) {
      setPerm8(cc.ep, e);
      for (let m2 = 0; m2 < 10; m2++) { const mEp = MOVE_CUBIES[P2_TO_P1[m2]].ep; for (let i = 0; i < 8; i++) tmpEp[i] = cc.ep[mEp[i]]; epermMoveP2[e * 10 + m2] = getPerm8(tmpEp); }
    }
  }

  lap("p2 move tables + cpermSym");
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
    cornerPrun.fill(10); // 10 = >= 10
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
    // Depth 8 -> 9 pass (~120 ms)
    for (let cls = 0; cls < N_CPERM_SYM; cls++) {
      const base = cls * N_TWIST, cls18 = cls * 18;
      for (let tw = 0; tw < N_TWIST; tw++) {
        if (cpPrun[base + tw] !== 8) continue;
        const tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const cm = cpRepMove[cls18 + m], ncls = cm >>> 4;
          const ntw = tc[tm[tw18 + m] * 16 + (cm & 15)];
          const nbase = ncls * N_TWIST, nidx = nbase + ntw;
          if (cpPrun[nidx] === 10) {
            cpPrun[nidx] = 9;
            const smask = cSelfSym[ncls];
            if (smask !== 1) {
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

  lap("cornerPrun (depth 0..9)");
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
  lap("p2 pruning tables");
  console.log("[init] TOTAL", (performance.now() - tInitStart).toFixed(0) + "ms", "rss=", Math.round(process.memoryUsage().rss/1048576) + "MB");
}

// ---------------------------------------------------------------------------
// 5. Shifted 6-Axis Two-Phase Engine + Corner-Pruned Phase 1 + Fair Scheduler
// ---------------------------------------------------------------------------

const P1_NEXT_MOVES: number[][] = [];
const P2_NEXT_MOVES: number[][] = [];
const MOVE_ALLOWED = new Uint8Array(7 * 18);
for (let lf = 0; lf <= 6; lf++) {
  const m1: number[] = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (lf < 6 && (f === lf || (lf >= 3 && f === lf - 3))) continue;
    m1.push(m);
    MOVE_ALLOWED[lf * 18 + m] = 1;
  }
  P1_NEXT_MOVES.push(m1);
  const m2: number[] = [];
  for (let k = 0; k < 10; k++) {
    const f = (P2_TO_P1[k] / 3) | 0;
    if (lf < 6 && (f === lf || (lf >= 3 && f === lf - 3))) continue;
    m2.push(k);
  }
  P2_NEXT_MOVES.push(m2);
}

function unmapSolution(moves: readonly number[], axis: number, inv: boolean): number[] {
  let mapped = moves.slice();
  if (axis === 1) for (let i = 0; i < mapped.length; i++) mapped[i] = moveURF3Inv[mapped[i]];
  else if (axis === 2) for (let i = 0; i < mapped.length; i++) mapped[i] = moveURF3[mapped[i]];
  if (inv) {
    const rev: number[] = new Array(mapped.length);
    for (let i = 0; i < mapped.length; i++) {
      const m = mapped[mapped.length - 1 - i];
      rev[i] = ((m / 3) | 0) * 3 + (2 - (m % 3));
    }
    mapped = rev;
  }
  return simplifyMoves(mapped);
}

interface WorkItem { S: number; cLen: number; d1Min: number; d1Max: number; firstCIdx: number; }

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
  // Pass 1 (S <= 12): single-pass shift enumeration per cLen covering all d1 = 0..12-cLen
  for (let d1 = 0; d1 <= 12; d1++) workQueue.push({ S: d1, cLen: 0, d1Min: d1, d1Max: d1, firstCIdx: -1 });
  workQueue.push({ S: 12, cLen: 1, d1Min: 0, d1Max: 11, firstCIdx: -1 });
  workQueue.push({ S: 12, cLen: 2, d1Min: 0, d1Max: 10, firstCIdx: -1 });
  workQueue.push({ S: 12, cLen: 3, d1Min: 0, d1Max: 9, firstCIdx: -1 });
  workQueue.push({ S: 12, cLen: 4, d1Min: 0, d1Max: 8, firstCIdx: -1 });
  // Pass 2 (S = 13): middle shifts first (lowest shift overhead before cLen=5)
  workQueue.push({ S: 13, cLen: 3, d1Min: 10, d1Max: 10, firstCIdx: -1 });
  workQueue.push({ S: 13, cLen: 4, d1Min: 9, d1Max: 9, firstCIdx: -1 });
  workQueue.push({ S: 13, cLen: 2, d1Min: 11, d1Max: 11, firstCIdx: -1 });
  workQueue.push({ S: 13, cLen: 1, d1Min: 12, d1Max: 12, firstCIdx: -1 });
  workQueue.push({ S: 13, cLen: 0, d1Min: 13, d1Max: 13, firstCIdx: -1 });
  workQueue.push({ S: 13, cLen: 5, d1Min: 0, d1Max: 8, firstCIdx: -1 });
  // Pass 3 (S = 14): interleaved by firstCIdx across middle shift lengths
  for (let fc = 0; fc < 8; fc++) {
    workQueue.push({ S: 14, cLen: 4, d1Min: 10, d1Max: 10, firstCIdx: fc });
    workQueue.push({ S: 14, cLen: 3, d1Min: 11, d1Max: 11, firstCIdx: fc });
    workQueue.push({ S: 14, cLen: 2, d1Min: 12, d1Max: 12, firstCIdx: fc });
    workQueue.push({ S: 14, cLen: 5, d1Min: 9, d1Max: 9, firstCIdx: fc });
    workQueue.push({ S: 14, cLen: 1, d1Min: 13, d1Max: 13, firstCIdx: fc });
  }
  workQueue.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1 });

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
const cStack: Cubie[] = Array.from({ length: 8 }, () => identityCubie());
const tmpX: Cubie = identityCubie();
let statShiftLeaves = 0, statShiftViews = 0, statShiftPassH1 = 0, statShiftPassCorner = 0;
let statP1Nodes = 0, statP2Nodes = 0, statEnterP2 = 0, statPassH1 = 0, statPassH2 = 0, statPassH3 = 0, statSearchP2Calls = 0;
let statTimeByCLen = new Float64Array(8);
let statNodesByCLen = new Float64Array(8);

function runWorkItem(task: CubeTask, item: WorkItem, nodeLimit: number): number {
  const cLen = item.cLen, d1Min = item.d1Min, d1Max = item.d1Max, firstCIdx = item.firstCIdx;
  if (task.bestLen <= 14 || cLen + d1Min >= task.bestLen) return 0;

  let localNodes = 0;
  let curD1 = d1Min;
  let curS = cLen + d1Min;
  let curView = 0;
  let curCCur: Cubie = cStack[0];
  let hasSs = false;
  let hasU4D4 = false;
  let ssValid = 0;
  let curXU4 = 0, curXD4 = 0;
  let p2TargetDepth = 0;
  let maxD2Cap = 12;

  const viewCubies = task.viewCubies, viewAxes = task.viewAxes, viewInvs = task.viewInvs, cube = task.cube;
  const fm = fsMove, prun = fsTwistPrun, fmd = fsMinDist, tm = twistMove, tc = twistConj;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;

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
    statP2Nodes++; localNodes++;
    if (localNodes > nodeLimit) return false;
    const moves = P2_NEXT_MOVES[lastFace];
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
      if (searchP2(ncp, nep, nsp, rem, (P2_TO_P1[m2] / 3) | 0)) return true;
      if (localNodes > nodeLimit) return false;
    }
    return false;
  }

  function enterP2(cp: number, lastFace: number): void {
    statEnterP2++;
    const maxD2 = task.bestLen - 1 - curS;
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
    statPassH1++;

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
    statPassH2++;
    const h3 = cpermEcombPrun[csc[cp] * N_COMB + ecombSymConj[epermToEcomb[ep] * 16 + csi[cp]]];
    if (h3 > maxD2) return;
    statPassH3++;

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
      statSearchP2Calls++; if (searchP2(cp, ep, ss, d2, lastFace)) return;
      if (localNodes > nodeLimit) return;
    }
  }

  function finishDepth1(fsSym: number, tw: number, cp: number, lastFace: number): void {
    const lf18 = lastFace * 18;
    const tw18 = tw * 18;
    const cp18 = cp * 18;
    const maxD2 = task.bestLen - 1 - curS;
    if (maxD2 < 0) return;

    const mA = DEPTH1_FINISH[fsSym * 2];
    if (MOVE_ALLOWED[lf18 + mA] && tm[tw18 + mA] === 0) {
      const nCp = cpm[cp18 + mA];
      if (maxD2 >= 10 || cPrun[csc[nCp] * N_TWIST] <= maxD2) {
        p1Moves[curD1 - 1] = mA;
        if (curD1 - 1 < ssValid) ssValid = curD1 - 1;
        enterP2(nCp, (mA / 3) | 0);
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    }
    const mB = DEPTH1_FINISH[fsSym * 2 + 1];
    if (MOVE_ALLOWED[lf18 + mB] && tm[tw18 + mB] === 0) {
      const nCp = cpm[cp18 + mB];
      if (maxD2 >= 10 || cPrun[csc[nCp] * N_TWIST] <= maxD2) {
        p1Moves[curD1 - 1] = mB;
        if (curD1 - 1 < ssValid) ssValid = curD1 - 1;
        enterP2(nCp, (mB / 3) | 0);
      }
    }
  }

  function searchP1(fsCls: number, fsSym: number, tw: number, cp: number, depth: number, lastFace: number): void {
    if (depth === 0) {
      if (fsCls === 0 && tw === 0) enterP2(cp, lastFace);
      return;
    }
    if (depth === 1) {
      if (fsCls === DEPTH1_CLS && tc[tw * 16 + fsSym] === DEPTH1_TWIST) {
        finishDepth1(fsSym, tw, cp, lastFace);
      }
      return;
    }
    statP1Nodes++; localNodes++;
    if (localNodes > nodeLimit) return;
    const moves = P1_NEXT_MOVES[lastFace];
    const sym18 = fsSym * 18, cls18 = fsCls * 18, tw18 = tw * 18, cp18 = cp * 18, sym16 = fsSym * 16;
    const rem = depth - 1;
    const remTotal = rem + (task.bestLen - 1 - curS);
    const useCornerPrun = remTotal <= 9;

    if (rem === 1) {
      const pos = curD1 - 2;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        const fsm = fm[cls18 + SYM_MOVE[sym18 + m]];
        if ((fsm >>> 4) !== DEPTH1_CLS) continue;
        const nSym = SYM_MULT[sym16 + (fsm & 15)];
        const nTw = tm[tw18 + m];
        if (tc[nTw * 16 + nSym] !== DEPTH1_TWIST) continue;
        const nCp = cpm[cp18 + m];
        if (useCornerPrun && cPrun[csc[nCp] * N_TWIST + tc[nTw * 16 + csi[nCp]]] > remTotal) continue;
        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        finishDepth1(nSym, nTw, nCp, (m / 3) | 0);
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
      return;
    }

    const pos = curD1 - depth;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const fsm = fm[cls18 + SYM_MOVE[sym18 + m]];
      const nCls = fsm >>> 4;
      if (fmd[nCls] > rem) continue;
      const nSym = SYM_MULT[sym16 + (fsm & 15)];
      const nTw = tm[tw18 + m];
      const idx = nCls * N_TWIST + tc[nTw * 16 + nSym];
      if (((prun[idx >>> 1] >>> ((idx & 1) << 2)) & 15) > rem) continue;
      // Check exact 8-corner lower bound ONLY on Phase 1 survivors (zero overhead on pruned branches!)
      const nCp = cpm[cp18 + m];
      if (useCornerPrun && cPrun[csc[nCp] * N_TWIST + tc[nTw * 16 + csi[nCp]]] > remTotal) continue;
      p1Moves[pos] = m;
      if (pos < ssValid) ssValid = pos;
      searchP1(nCls, nSym, nTw, nCp, rem, (m / 3) | 0);
      if (localNodes > nodeLimit || curS >= task.bestLen) return;
    }
  }

  function shiftDfs(cCur: Cubie, depthLeft: number, lastFace: number): void {
    if (depthLeft === 0) {
      statShiftLeaves++;
      const cCo = cCur.co, cCp = cCur.cp, cEp = cCur.ep, cEo = cCur.eo;
      for (let v = 0; v < 6; v++) {
        statShiftViews++;
        if (task.bestLen <= 14 || cLen + d1Min >= task.bestLen || localNodes > nodeLimit) return;
        const vc = viewCubies[v];
        const vCp = vc.cp, vCo = vc.co, vEp = vc.ep, vEo = vc.eo;
        let comb = 0, k = 0;
        for (let i = 0; i < 12; i++) if (cEp[vEp[i]] >= 8) { k++; comb += C_NK[i * 13 + k]; }
        const sl = 494 - comb;
        let fl = 0;
        for (let i = 0; i < 11; i++) fl = (fl << 1) | (cEo[vEp[i]] ^ vEo[i]);
        const fsm = fsRawToSym[fl * N_SLICE + sl];
        const fsCls = fsm >>> 4;
        if (fmd[fsCls] > d1Max) continue;
        const fsSym = fsm & 15;
        let tw = 0;
        for (let i = 0; i < 7; i++) {
          const s = cCo[vCp[i]] + vCo[i];
          tw = tw * 3 + (s >= 3 ? s - 3 : s);
        }
        const idx = fsCls * N_TWIST + tc[tw * 16 + fsSym];
        const h1 = (prun[idx >>> 1] >>> ((idx & 1) << 2)) & 15;
        if (h1 > d1Max) continue;
        statShiftPassH1++;

        for (let i = 0; i < 8; i++) tmpX.cp[i] = cCp[vCp[i]];
        const cp0 = getPerm8(tmpX.cp);
        const rootMaxTotal = task.bestLen - 1 - cLen;
        if (rootMaxTotal <= 9 && cPrun[csc[cp0] * N_TWIST + tc[tw * 16 + csi[cp0]]] > rootMaxTotal) continue;
        statShiftPassCorner++;

        curView = v;
        curCCur = cCur;
        hasSs = false;
        hasU4D4 = false;
        const startD1 = h1 > d1Min ? h1 : d1Min;
        for (let d1 = startD1; d1 <= d1Max; d1++) {
          curD1 = d1;
          curS = cLen + d1;
          if (curS >= task.bestLen || task.bestLen <= 14 || localNodes > nodeLimit) break;
          maxD2Cap = task.bestSol === null ? 12 : Math.min(11, task.bestLen - 1 - curS);
          ssValid = 0;
          searchP1(fsCls, fsSym, tw, cp0, d1, 6);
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
      shiftDfs(nextC, depthLeft - 1, (m / 3) | 0);
      return;
    }
    const moves = pos === 0 ? NON_P2_MOVES : P1_NEXT_MOVES[lastFace];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      mulCubieInto(cCur, MOVE_CUBIES[m], nextC);
      cMoves[pos] = m;
      shiftDfs(nextC, depthLeft - 1, (m / 3) | 0);
      if (localNodes > nodeLimit || task.bestLen <= 14 || cLen + d1Min >= task.bestLen) return;
    }
  }

  const tw0 = performance.now();
  shiftDfs(cStack[0], cLen, 6);
  statTimeByCLen[cLen] += performance.now() - tw0;
  statNodesByCLen[cLen] += localNodes;
  task.nodesUsed += localNodes;
  return localNodes;
}

function solveSet(tasks: CubeTask[], totalSetBudget: number): void {
  let setNodes = 0;

  // Pass 1: Exhaust S = 0..12 on all cubes (~0.25s/cube)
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

  // Pass 2: Fair diminishing-returns priority scheduler across the full set
  while (setNodes < totalSetBudget) {
    let bestIdx = -1;
    let bestKey = -1e9;
    let bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      const nextS = t.workQueue[t.workIdx].S;
      const key = t.bestLen * 100 - (nextS - 13) * 110 - Math.floor(t.nodesUsed / 1_000_000) * 5;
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
    const cap = Math.min(rem, 2_200_000);
    setNodes += runWorkItem(t, item, cap);
  }
}

// ---------------------------------------------------------------------------
// 6. Entry Point
// ---------------------------------------------------------------------------

initTables();

const I = 'kit/practice/input';
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const tasks = manifest.instances.map((inst: any) => makeCubeTask(inst.id, fromFacelets(readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim())));
const ts = performance.now();
solveSet(tasks, 25_000_000);
const dt = performance.now() - ts;
let totalPts = 0;
console.log('\nSolve time:', dt.toFixed(0) + 'ms', 'rss=', Math.round(process.memoryUsage().rss/1048576) + 'MB');
console.log('Nodes: P1=' + statP1Nodes + ' P2=' + statP2Nodes + ' shiftLeaves=' + statShiftLeaves + ' shiftViews=' + statShiftViews + ' passH1=' + statShiftPassH1 + ' passCorner=' + statShiftPassCorner);
console.log('EnterP2=' + statEnterP2 + ' passH1=' + statPassH1 + ' passH2=' + statPassH2 + ' passH3=' + statPassH3 + ' searchP2Calls=' + statSearchP2Calls);
for (let c = 0; c <= 5; c++) console.log('  cLen=' + c + ': time=' + statTimeByCLen[c].toFixed(0) + 'ms nodes=' + statNodesByCLen[c] + ' nps=' + (statTimeByCLen[c] > 0 ? Math.round(statNodesByCLen[c]/(statTimeByCLen[c]/1000)) : 0));
for (let i = 0; i < tasks.length; i++) {
  const t = tasks[i], inst = manifest.instances[i];
  const len = t.bestSol!.length;
  const pts = 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
  totalPts += pts;
  const nextS = t.workIdx < t.workQueue.length ? t.workQueue[t.workIdx].S : -1;
  console.log(t.id, 'len=' + len, 'L=' + inst.key.L, 'par=' + inst.key.par, 'pts=' + pts.toFixed(1), 'nodes=' + (t.nodesUsed/1e6).toFixed(2) + 'M', 'workIdx=' + t.workIdx + '/' + t.workQueue.length, 'nextS=' + nextS);
}
console.log('TOTAL SCORE:', Math.round(totalPts * 100));
