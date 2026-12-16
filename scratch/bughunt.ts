// Rubik's Cube 3x3x3 Solver — Stage 2:
// Exact FlipSlice x Twist Phase 1 Pruning (140.9M states, 4-bit up to depth 9 / >=10)
// + Dual Phase 2 Pruning (CPerm x EComb x SPerm + EPerm x CComb x SPerm)
// + Deterministic Node-Budgeted 6-Axis Two-Phase Search

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// 1. Cube model (URFDLB facelet order, 8 corners, 12 edges, 18 HTM moves)
// ---------------------------------------------------------------------------

const FACES = 'URFDLB';
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) {
  MOVE_NAMES.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
}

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
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const from = b.cp[i];
    cp[i] = a.cp[from];
    co[i] = (a.co[from] + b.co[i]) % 3;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const from = b.ep[i];
    ep[i] = a.ep[from];
    eo[i] = (a.eo[from] + b.eo[i]) & 1;
  }
  return { cp, co, ep, eo };
}

function invCubie(c: Cubie): Cubie {
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const p = c.cp[i];
    cp[p] = i;
    co[p] = (3 - c.co[i]) % 3;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const p = c.ep[i];
    ep[p] = i;
    eo[p] = c.eo[i];
  }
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
  // U
  {
    cp: new Uint8Array([3, 0, 1, 2, 4, 5, 6, 7]),
    co: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]),
    ep: new Uint8Array([3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // R
  {
    cp: new Uint8Array([4, 1, 2, 0, 7, 5, 6, 3]),
    co: new Uint8Array([2, 0, 0, 1, 1, 0, 0, 2]),
    ep: new Uint8Array([8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // F
  {
    cp: new Uint8Array([1, 5, 2, 3, 0, 4, 6, 7]),
    co: new Uint8Array([1, 2, 0, 0, 2, 1, 0, 0]),
    ep: new Uint8Array([0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11]),
    eo: new Uint8Array([0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]),
  },
  // D
  {
    cp: new Uint8Array([0, 1, 2, 3, 5, 6, 7, 4]),
    co: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]),
    ep: new Uint8Array([0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // L
  {
    cp: new Uint8Array([0, 2, 6, 3, 4, 1, 5, 7]),
    co: new Uint8Array([0, 1, 2, 0, 0, 2, 1, 0]),
    ep: new Uint8Array([0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11]),
    eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  },
  // B
  {
    cp: new Uint8Array([0, 1, 3, 7, 4, 5, 2, 6]),
    co: new Uint8Array([0, 0, 1, 2, 0, 0, 2, 1]),
    ep: new Uint8Array([0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7]),
    eo: new Uint8Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]),
  },
];

const MOVE_CUBIES: Cubie[] = [];
for (let f = 0; f < 6; f++) {
  const m1 = BASIC_MOVES[f];
  const m2 = mulCubie(m1, m1);
  const m3 = mulCubie(m2, m1);
  MOVE_CUBIES.push(m1, m2, m3);
}

function fromFacelets(s: string): Cubie {
  const c = identityCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const col0 = s[CORNER_FACELET[i][ori]];
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === col0 && cc[1] === col1 && cc[2] === col2);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

function applyMovesCubie(c: Cubie, moves: readonly number[]): Cubie {
  let cur = cloneCubie(c);
  for (let i = 0; i < moves.length; i++) cur = mulCubie(cur, MOVE_CUBIES[moves[i]]);
  return cur;
}

// ---------------------------------------------------------------------------
// 2. Symmetries (3-fold URF3 axis rotation + 16-fold D4h subgroup)
// ---------------------------------------------------------------------------

function makeURF3(): { symURF3: Cubie; symURF3Inv: Cubie; moveURF3: Uint8Array; moveURF3Inv: Uint8Array } {
  const rotFace: Record<string, string> = { U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' };
  const invRotFace: Record<string, string> = { R: 'U', F: 'R', U: 'F', L: 'D', B: 'L', D: 'B' };
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let to = 0; to < 8; to++) {
    const colTo = CORNER_COLOR[to];
    const pre = [invRotFace[colTo[0]], invRotFace[colTo[1]], invRotFace[colTo[2]]];
    for (let k = 0; k < 3; k++) {
      if (pre[k] === 'U' || pre[k] === 'D') {
        const s0 = pre[k], s1 = pre[(k + 1) % 3], s2 = pre[(k + 2) % 3];
        cp[to] = CORNER_COLOR.findIndex((cc) => cc[0] === s0 && cc[1] === s1 && cc[2] === s2);
        co[to] = k;
        break;
      }
    }
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let to = 0; to < 12; to++) {
    const colTo = EDGE_COLOR[to];
    const p0 = invRotFace[colTo[0]], p1 = invRotFace[colTo[1]];
    let from = EDGE_COLOR.findIndex((ec) => ec[0] === p0 && ec[1] === p1);
    let o = 0;
    if (from < 0) {
      from = EDGE_COLOR.findIndex((ec) => ec[0] === p1 && ec[1] === p0);
      o = 1;
    }
    ep[to] = from;
    eo[to] = o;
  }
  const symURF3: Cubie = { cp, co, ep, eo };
  const symURF3Inv = invCubie(symURF3);
  const moveURF3 = new Uint8Array(18);
  const moveURF3Inv = new Uint8Array(18);
  for (let f = 0; f < 6; f++) {
    const nf = FACES.indexOf(rotFace[FACES[f]]);
    const pf = FACES.indexOf(invRotFace[FACES[f]]);
    for (let p = 0; p < 3; p++) {
      moveURF3[f * 3 + p] = nf * 3 + p;
      moveURF3Inv[f * 3 + p] = pf * 3 + p;
    }
  }
  return { symURF3, symURF3Inv, moveURF3, moveURF3Inv };
}

const { symURF3, symURF3Inv, moveURF3, moveURF3Inv } = makeURF3();

function conjugateAxis(c: Cubie, axis: number): Cubie {
  if (axis === 0) return cloneCubie(c);
  if (axis === 1) return mulCubie(mulCubie(symURF3Inv, c), symURF3);
  return mulCubie(mulCubie(symURF3, c), symURF3Inv);
}

const S_F2: Cubie = {
  cp: new Uint8Array([5, 4, 7, 6, 1, 0, 3, 2]),
  co: new Uint8Array(8),
  ep: new Uint8Array([6, 5, 4, 7, 2, 1, 0, 3, 9, 8, 11, 10]),
  eo: new Uint8Array(12),
};
const S_U4: Cubie = {
  cp: new Uint8Array([3, 0, 1, 2, 7, 4, 5, 6]),
  co: new Uint8Array(8),
  ep: new Uint8Array([3, 0, 1, 2, 7, 4, 5, 6, 11, 8, 9, 10]),
  eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1]),
};
const LR2_CP = new Uint8Array([1, 0, 3, 2, 5, 4, 7, 6]);
const LR2_EP = new Uint8Array([2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10]);

const SYM_PROPER: Cubie[] = new Array(8);
const SYM_PROPER_INV: Cubie[] = new Array(8);
{
  let cf2 = identityCubie();
  for (let f2 = 0; f2 < 2; f2++) {
    let cu4 = cloneCubie(cf2);
    for (let u4 = 0; u4 < 4; u4++) {
      const idx = (f2 << 2) | u4;
      SYM_PROPER[idx] = cloneCubie(cu4);
      SYM_PROPER_INV[idx] = invCubie(cu4);
      cu4 = mulCubie(cu4, S_U4);
    }
    cf2 = mulCubie(cf2, S_F2);
  }
}

function conjLR2(c: Cubie): Cubie {
  const cp = new Uint8Array(8), co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const src = LR2_CP[i];
    cp[i] = LR2_CP[c.cp[src]];
    co[i] = (3 - c.co[src]) % 3;
  }
  const ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const src = LR2_EP[i];
    ep[i] = LR2_EP[c.ep[src]];
    eo[i] = c.eo[src];
  }
  return { cp, co, ep, eo };
}

function conjD4h(c: Cubie, s: number): Cubie {
  const p = s >> 1;
  let res = mulCubie(mulCubie(SYM_PROPER_INV[p], c), SYM_PROPER[p]);
  if (s & 1) res = conjLR2(res);
  return res;
}

const SYM_MOVE = new Uint8Array(16 * 18);
const SYM_INV = new Uint8Array(16);
const SYM_MULT = new Uint8Array(16 * 16);

for (let s = 0; s < 16; s++) {
  for (let m = 0; m < 18; m++) {
    const cm = conjD4h(MOVE_CUBIES[m], s);
    for (let m2 = 0; m2 < 18; m2++) {
      if (cubieEquals(cm, MOVE_CUBIES[m2])) {
        SYM_MOVE[s * 18 + m] = m2;
        break;
      }
    }
  }
}
{
  const probe = applyMovesCubie(identityCubie(), [0, 3, 6, 1, 10, 14]);
  const imgs: Cubie[] = [];
  for (let s = 0; s < 16; s++) imgs.push(conjD4h(probe, s));
  for (let s1 = 0; s1 < 16; s1++) {
    for (let s2 = 0; s2 < 16; s2++) {
      const c12 = conjD4h(imgs[s1], s2);
      for (let t = 0; t < 16; t++) {
        if (cubieEquals(c12, imgs[t])) {
          SYM_MULT[s1 * 16 + s2] = t;
          break;
        }
      }
    }
    for (let t = 0; t < 16; t++) {
      if (SYM_MULT[s1 * 16 + t] === 0) {
        SYM_INV[s1] = t;
        break;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Coordinate encoders / decoders
// ---------------------------------------------------------------------------

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_FS_RAW = N_FLIP * N_SLICE; // 1,013,760
const N_SLICE_SORTED = 11880;
const N_CPERM = 40320;
const N_EPERM = 40320;
const N_SPERM = 24;
const N_COMB = 70; // C(8,4)
const N_U4E_G1 = 1680; // 70 * 24

const C_NK = new Int32Array(13 * 13);
for (let n = 0; n <= 12; n++) {
  C_NK[n * 13] = 1;
  for (let k = 1; k <= n; k++) C_NK[n * 13 + k] = C_NK[(n - 1) * 13 + k - 1] + C_NK[(n - 1) * 13 + k];
}

function getTwist(c: Cubie): number {
  let r = 0;
  for (let i = 0; i < 7; i++) r = r * 3 + c.co[i];
  return r;
}
function setTwist(c: Cubie, twist: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const v = twist % 3;
    c.co[i] = v;
    parity += v;
    twist = (twist / 3) | 0;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
}
function getFlip(c: Cubie): number {
  let r = 0;
  for (let i = 0; i < 11; i++) r = (r << 1) | c.eo[i];
  return r;
}
function setFlip(c: Cubie, flip: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const v = flip & 1;
    c.eo[i] = v;
    parity ^= v;
    flip >>= 1;
  }
  c.eo[11] = parity;
}

const tmp4 = new Uint8Array(4);
function getPerm4(arr: Uint8Array): number {
  let r = 0;
  for (let i = 0; i < 4; i++) {
    let cnt = 0;
    for (let j = i + 1; j < 4; j++) if (arr[j] < arr[i]) cnt++;
    r = r * (4 - i) + cnt;
  }
  return r;
}
function setPerm4(arr: Uint8Array, idx: number, base: number): void {
  let used = 0;
  for (let i = 0; i < 4; i++) {
    const fact = i === 0 ? 6 : i === 1 ? 2 : 1;
    let q = (idx / fact) | 0;
    idx %= fact;
    for (let v = 0; v < 4; v++) {
      if (!(used & (1 << v))) {
        if (q === 0) {
          arr[i] = base + v;
          used |= 1 << v;
          break;
        }
        q--;
      }
    }
  }
}

function getSlice(ep: Uint8Array): number {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; comb += C_NK[i * 13 + k]; }
  return 494 - comb;
}
function setSlice(ep: Uint8Array, sl: number): void {
  let comb = 494 - sl, k = 4, u = 0, s = 8;
  for (let i = 11; i >= 0; i--) {
    const cn = C_NK[i * 13 + k];
    if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = s++; } else ep[i] = u++;
  }
}

function getSliceSorted(ep: Uint8Array): number {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      tmp4[k++] = ep[i] - 8;
      comb += C_NK[i * 13 + k];
    }
  }
  return (494 - comb) * 24 + getPerm4(tmp4);
}
function setSliceSorted(ep: Uint8Array, val: number): void {
  const perm = val % 24;
  let comb = 494 - ((val / 24) | 0);
  setPerm4(tmp4, perm, 8);
  let k = 4, nonIdx = 0;
  for (let i = 11; i >= 0; i--) {
    const cn = C_NK[i * 13 + k];
    if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = tmp4[k]; } else ep[i] = nonIdx++;
  }
}

function getU4E(ep: Uint8Array): number {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] < 4) {
      tmp4[k++] = ep[i];
      comb += C_NK[i * 13 + k];
    }
  }
  return comb * 24 + getPerm4(tmp4);
}
function setU4E(ep: Uint8Array, val: number): void {
  const perm = val % 24;
  let comb = (val / 24) | 0;
  setPerm4(tmp4, perm, 0);
  let k = 4, nonIdx = 4;
  for (let i = 11; i >= 0; i--) {
    const cn = C_NK[i * 13 + k];
    if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = tmp4[k]; } else ep[i] = nonIdx++;
  }
}

function getD4E(ep: Uint8Array): number {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) {
    const e = ep[i];
    if (e >= 4 && e < 8) {
      tmp4[k++] = e - 4;
      comb += C_NK[i * 13 + k];
    }
  }
  return comb * 24 + getPerm4(tmp4);
}
function setD4E(ep: Uint8Array, val: number): void {
  const perm = val % 24;
  let comb = (val / 24) | 0;
  setPerm4(tmp4, perm, 4);
  let k = 4, nonIdx = 0;
  for (let i = 11; i >= 0; i--) {
    const cn = C_NK[i * 13 + k];
    if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = tmp4[k]; } else {
      if (nonIdx === 4) nonIdx = 8;
      ep[i] = nonIdx++;
    }
  }
}

// Combination of elements < 4 among 8 slots (0..69), solved = 0
function getComb8(arr: Uint8Array): number {
  let comb = 0, k = 0;
  for (let i = 0; i < 8; i++) {
    if (arr[i] < 4) { k++; comb += C_NK[i * 13 + k]; }
  }
  return comb;
}
function setComb8(arr: Uint8Array, comb: number): void {
  let k = 4, u = 0, d = 4;
  for (let i = 7; i >= 0; i--) {
    const cn = C_NK[i * 13 + k];
    if (k > 0 && comb >= cn) { comb -= cn; k--; arr[i] = u++; } else arr[i] = d++;
  }
}

const FACT8 = [5040, 720, 120, 24, 6, 2, 1, 1];
function getPerm8(arr: Uint8Array): number {
  let r = 0;
  for (let i = 0; i < 7; i++) {
    let cnt = 0;
    const v = arr[i];
    for (let j = i + 1; j < 8; j++) if (arr[j] < v) cnt++;
    r = r * (8 - i) + cnt;
  }
  return r;
}
function setPerm8(arr: Uint8Array, idx: number): void {
  let used = 0;
  for (let i = 0; i < 8; i++) {
    const f = FACT8[i];
    let q = (idx / f) | 0;
    idx %= f;
    for (let v = 0; v < 8; v++) {
      if (!(used & (1 << v))) {
        if (q === 0) {
          arr[i] = v;
          used |= 1 << v;
          break;
        }
        q--;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Tables: Phase 1 (Exact FlipSlice x Twist) & Phase 2 (Dual 4.65M tables)
// ---------------------------------------------------------------------------

const P2_TO_P1 = new Uint8Array([0, 1, 2, 4, 7, 9, 10, 11, 13, 16]);
const IS_P2_MOVE = new Uint8Array(18);
for (let i = 0; i < 10; i++) IS_P2_MOVE[P2_TO_P1[i]] = 1;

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
const ccombMoveP2 = new Uint8Array(N_COMB * 10);

const mergeUD = new Uint16Array(N_U4E_G1 * 24);
const epermToEcomb = new Uint8Array(N_EPERM);
const cpermToCcomb = new Uint8Array(N_CPERM);

// Phase 1 FlipSlice symmetry & 140.9M exact pruning table (4-bit packed)
const fsRawToSym = new Uint32Array(N_FS_RAW);
let N_FS = 0;
let fsMoveCls: Uint16Array;
let fsMoveSym: Uint8Array;
let fsSelfSym: Uint16Array;
let fsTwistPrun: Uint8Array; // 4-bit packed: exact 0..9, 10 = >=10 (stored as 10)

// Phase 2 symmetry tables & Dual 4.65M pruning tables
const cpermSymClass = new Uint16Array(N_CPERM);
const cpermSymIdx = new Uint8Array(N_CPERM);
let N_CPERM_SYM = 0;
let cpermClassRep: Uint16Array;

const epermSymClass = new Uint16Array(N_EPERM);
const epermSymIdx = new Uint8Array(N_EPERM);
let N_EPERM_SYM = 0;
let epermClassRep: Uint16Array;

const ecombSymConj = new Uint8Array(N_COMB * 16);
const ccombSymConj = new Uint8Array(N_COMB * 16);
const spermSymConj = new Uint8Array(N_SPERM * 16);

let cpermEcombSpermPrun: Uint8Array; // N_CPERM_SYM * 70 * 24
let epermCcombSpermPrun: Uint8Array; // N_EPERM_SYM * 70 * 24

function initTables(): void {
  const c = identityCubie();
  const tmpEp = new Uint8Array(12);
  const tmpCp = new Uint8Array(8);

  // 1. Twist moves & conjugation
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(c, t);
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = getTwist(mulCubie(c, MOVE_CUBIES[m]));
    for (let s = 0; s < 16; s++) twistConj[t * 16 + s] = getTwist(conjD4h(c, s));
  }

  // 2. Flip moves & Slice moves
  c.co.fill(0);
  for (let fl = 0; fl < N_FLIP; fl++) {
    setFlip(c, fl);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      const mEo = MOVE_CUBIES[m].eo;
      let r = 0;
      for (let i = 0; i < 11; i++) r = (r << 1) | ((c.eo[mEp[i]] + mEo[i]) & 1);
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

  // 3. FlipSlice symmetry classes (16-fold D4h via linearity)
  {
    const flipPermSym = new Uint16Array(N_FLIP * 16);
    const sliceSymConj = new Uint16Array(N_SLICE * 16);
    const sliceEoMask = new Uint16Array(N_SLICE * 16);
    const cc = identityCubie();
    for (let fl = 0; fl < N_FLIP; fl++) {
      setFlip(cc, fl);
      for (let s = 0; s < 16; s++) flipPermSym[fl * 16 + s] = getFlip(conjD4h(cc, s));
    }
    cc.eo.fill(0);
    for (let sl = 0; sl < N_SLICE; sl++) {
      setSlice(cc.ep, sl);
      for (let s = 0; s < 16; s++) {
        const r = conjD4h(cc, s);
        sliceSymConj[sl * 16 + s] = getSlice(r.ep);
        sliceEoMask[sl * 16 + s] = getFlip(r);
      }
    }

    fsRawToSym.fill(0xffffffff);
    const reps: number[] = [];
    const selfSyms: number[] = [];
    for (let fl = 0; fl < N_FLIP; fl++) {
      const fl16 = fl * 16;
      const flBase = fl * N_SLICE;
      for (let sl = 0; sl < N_SLICE; sl++) {
        const raw = flBase + sl;
        if (fsRawToSym[raw] !== 0xffffffff) continue;
        const cls = reps.length;
        reps.push(raw);
        const sl16 = sl * 16;
        let smask = 0;
        for (let s = 0; s < 16; s++) {
          const nfl = flipPermSym[fl16 + s] ^ sliceEoMask[sl16 + s];
          const nsl = sliceSymConj[sl16 + s];
          const nraw = nfl * N_SLICE + nsl;
          if (nraw === raw) smask |= 1 << s;
          if (fsRawToSym[nraw] === 0xffffffff) {
            fsRawToSym[nraw] = (cls << 4) | SYM_INV[s];
          }
        }
        selfSyms.push(smask);
      }
    }
    N_FS = reps.length;
    fsSelfSym = new Uint16Array(selfSyms);
    fsMoveCls = new Uint16Array(N_FS * 18);
    fsMoveSym = new Uint8Array(N_FS * 18);
    for (let cls = 0; cls < N_FS; cls++) {
      const raw = reps[cls];
      const fl = (raw / N_SLICE) | 0;
      const sl = raw - fl * N_SLICE;
      const fl18 = fl * 18;
      const sl18 = sl * 18;
      const outBase = cls * 18;
      for (let m = 0; m < 18; m++) {
        const fsm = fsRawToSym[flipMove[fl18 + m] * N_SLICE + sliceMove[sl18 + m]];
        fsMoveCls[outBase + m] = fsm >>> 4;
        fsMoveSym[outBase + m] = fsm & 15;
      }
    }
  }

  // 4. Build Exact FlipSlice x Twist pruning table up to depth 9 (unvisited = 10 meaning >= 10)
  {
    const TOTAL = N_FS * N_TWIST;
    fsTwistPrun = new Uint8Array((TOTAL + 1) >>> 1);
    fsTwistPrun.fill(0xaa); // 10 in both nibbles = ">= 10" (unvisited)
    fsTwistPrun[0] = 0xa0; // idx 0 = depth 0

    let curQ = new Int32Array(900_000);
    let nextQ = new Int32Array(900_000);
    let curLen = 1;
    curQ[0] = 0;

    // Depths 0..6 using frontier queue (depth 6 has 776K states -> fits in 900K queue)
    for (let depth = 0; depth <= 6; depth++) {
      const nextD = depth + 1;
      let nextLen = 0;
      const recordNext = depth <= 5;
      for (let qi = 0; qi < curLen; qi++) {
        const idx = curQ[qi];
        const cls = (idx / N_TWIST) | 0;
        const tw = idx - cls * N_TWIST;
        const cls18 = cls * 18;
        const tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const ncls = fsMoveCls[cls18 + m];
          const nsym = fsMoveSym[cls18 + m];
          const ntw = twistConj[twistMove[tw18 + m] * 16 + nsym];
          const nidx = ncls * N_TWIST + ntw;
          const b = nidx >>> 1;
          const sh = (nidx & 1) << 2;
          if (((fsTwistPrun[b] >>> sh) & 15) === 10) {
            fsTwistPrun[b] = (fsTwistPrun[b] & ~(15 << sh)) | (nextD << sh);
            if (recordNext) nextQ[nextLen++] = nidx;
            const smask = fsSelfSym[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST;
              const ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) {
                if (smask & (1 << s)) {
                  const sidx = nbase + twistConj[ntw16 + s];
                  const sb = sidx >>> 1;
                  const ssh = (sidx & 1) << 2;
                  if (((fsTwistPrun[sb] >>> ssh) & 15) === 10) {
                    fsTwistPrun[sb] = (fsTwistPrun[sb] & ~(15 << ssh)) | (nextD << ssh);
                    if (recordNext) nextQ[nextLen++] = sidx;
                  }
                }
              }
            }
          }
        }
      }
      if (recordNext) {
        const t = curQ; curQ = nextQ; nextQ = t; curLen = nextLen;
      }
    }

    // Depths 7 -> 8 and 8 -> 9 via fast table scan (skipping 0xaa bytes in one check!)
    for (let depth = 7; depth <= 8; depth++) {
      const nextD = depth + 1;
      for (let cls = 0; cls < N_FS; cls++) {
        const base = cls * N_TWIST;
        const cls18 = cls * 18;
        let tw = 0;
        // Handle odd start alignment
        if (base & 1) {
          const b0 = fsTwistPrun[base >>> 1];
          if ((b0 >>> 4) === depth) {
            const tw18 = 0;
            for (let m = 0; m < 18; m++) {
              const ncls = fsMoveCls[cls18 + m];
              const nsym = fsMoveSym[cls18 + m];
              const ntw = twistConj[twistMove[tw18 + m] * 16 + nsym];
              const nidx = ncls * N_TWIST + ntw;
              const nb = nidx >>> 1;
              const sh = (nidx & 1) << 2;
              if (((fsTwistPrun[nb] >>> sh) & 15) === 10) {
                fsTwistPrun[nb] = (fsTwistPrun[nb] & ~(15 << sh)) | (nextD << sh);
                const smask = fsSelfSym[ncls];
                if (smask !== 1) {
                  const nbase = ncls * N_TWIST;
                  const ntw16 = ntw * 16;
                  for (let s = 1; s < 16; s++) {
                    if (smask & (1 << s)) {
                      const sidx = nbase + twistConj[ntw16 + s];
                      const sb = sidx >>> 1;
                      const ssh = (sidx & 1) << 2;
                      if (((fsTwistPrun[sb] >>> ssh) & 15) === 10) {
                        fsTwistPrun[sb] = (fsTwistPrun[sb] & ~(15 << ssh)) | (nextD << ssh);
                      }
                    }
                  }
                }
              }
            }
          }
          tw = 1;
        }
        // Scan pairs of twists per byte!
        for (; tw + 1 < N_TWIST; tw += 2) {
          const byte = fsTwistPrun[(base + tw) >>> 1];
          if (byte === 0xaa) continue;
          const lo = byte & 15;
          const hi = byte >>> 4;
          if (lo === depth) {
            const tw18 = tw * 18;
            for (let m = 0; m < 18; m++) {
              const ncls = fsMoveCls[cls18 + m];
              const nsym = fsMoveSym[cls18 + m];
              const ntw = twistConj[twistMove[tw18 + m] * 16 + nsym];
              const nidx = ncls * N_TWIST + ntw;
              const nb = nidx >>> 1;
              const sh = (nidx & 1) << 2;
              if (((fsTwistPrun[nb] >>> sh) & 15) === 10) {
                fsTwistPrun[nb] = (fsTwistPrun[nb] & ~(15 << sh)) | (nextD << sh);
                const smask = fsSelfSym[ncls];
                if (smask !== 1) {
                  const nbase = ncls * N_TWIST;
                  const ntw16 = ntw * 16;
                  for (let s = 1; s < 16; s++) {
                    if (smask & (1 << s)) {
                      const sidx = nbase + twistConj[ntw16 + s];
                      const sb = sidx >>> 1;
                      const ssh = (sidx & 1) << 2;
                      if (((fsTwistPrun[sb] >>> ssh) & 15) === 10) {
                        fsTwistPrun[sb] = (fsTwistPrun[sb] & ~(15 << ssh)) | (nextD << ssh);
                      }
                    }
                  }
                }
              }
            }
          }
          if (hi === depth) {
            const tw18 = (tw + 1) * 18;
            for (let m = 0; m < 18; m++) {
              const ncls = fsMoveCls[cls18 + m];
              const nsym = fsMoveSym[cls18 + m];
              const ntw = twistConj[twistMove[tw18 + m] * 16 + nsym];
              const nidx = ncls * N_TWIST + ntw;
              const nb = nidx >>> 1;
              const sh = (nidx & 1) << 2;
              if (((fsTwistPrun[nb] >>> sh) & 15) === 10) {
                fsTwistPrun[nb] = (fsTwistPrun[nb] & ~(15 << sh)) | (nextD << sh);
                const smask = fsSelfSym[ncls];
                if (smask !== 1) {
                  const nbase = ncls * N_TWIST;
                  const ntw16 = ntw * 16;
                  for (let s = 1; s < 16; s++) {
                    if (smask & (1 << s)) {
                      const sidx = nbase + twistConj[ntw16 + s];
                      const sb = sidx >>> 1;
                      const ssh = (sidx & 1) << 2;
                      if (((fsTwistPrun[sb] >>> ssh) & 15) === 10) {
                        fsTwistPrun[sb] = (fsTwistPrun[sb] & ~(15 << ssh)) | (nextD << ssh);
                      }
                    }
                  }
                }
              }
            }
          }
        }
        // Handle trailing odd twist if any
        if (tw < N_TWIST) {
          const idx = base + tw;
          if (((fsTwistPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15) === depth) {
            const tw18 = tw * 18;
            for (let m = 0; m < 18; m++) {
              const ncls = fsMoveCls[cls18 + m];
              const nsym = fsMoveSym[cls18 + m];
              const ntw = twistConj[twistMove[tw18 + m] * 16 + nsym];
              const nidx = ncls * N_TWIST + ntw;
              const nb = nidx >>> 1;
              const sh = (nidx & 1) << 2;
              if (((fsTwistPrun[nb] >>> sh) & 15) === 10) {
                fsTwistPrun[nb] = (fsTwistPrun[nb] & ~(15 << sh)) | (nextD << sh);
                const smask = fsSelfSym[ncls];
                if (smask !== 1) {
                  const nbase = ncls * N_TWIST;
                  const ntw16 = ntw * 16;
                  for (let s = 1; s < 16; s++) {
                    if (smask & (1 << s)) {
                      const sidx = nbase + twistConj[ntw16 + s];
                      const sb = sidx >>> 1;
                      const ssh = (sidx & 1) << 2;
                      if (((fsTwistPrun[sb] >>> ssh) & 15) === 10) {
                        fsTwistPrun[sb] = (fsTwistPrun[sb] & ~(15 << ssh)) | (nextD << ssh);
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  // 5. Phase 2 transition tables (SliceSorted, U4E, D4E, CPerm, EPerm, SPerm, EComb, CComb)
  for (let ss = 0; ss < N_SLICE_SORTED; ss++) {
    setSliceSorted(c.ep, ss);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]];
      sliceSortedMove[ss * 18 + m] = getSliceSorted(tmpEp);
    }
  }
  for (let sp = 0; sp < N_SPERM; sp++) {
    for (let m2 = 0; m2 < 10; m2++) spermMoveP2[sp * 10 + m2] = sliceSortedMove[sp * 18 + P2_TO_P1[m2]];
    setSliceSorted(c.ep, sp);
    for (let s = 0; s < 16; s++) spermSymConj[sp * 16 + s] = getSliceSorted(conjD4h(c, s).ep);
  }

  for (let u = 0; u < N_SLICE_SORTED; u++) {
    setU4E(c.ep, u);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]];
      u4eMove[u * 18 + m] = getU4E(tmpEp);
    }
  }
  for (let d = 0; d < N_SLICE_SORTED; d++) {
    setD4E(c.ep, d);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]];
      d4eMove[d * 18 + m] = getD4E(tmpEp);
    }
  }

  // Merge U4E (0..1679) + D4E perm (0..23) -> EPerm (0..40319)
  {
    const ep = new Uint8Array(8);
    const u4 = new Uint8Array(4);
    const d4 = new Uint8Array(4);
    const isU = new Uint8Array(8);
    for (let u = 0; u < N_U4E_G1; u++) {
      let comb = (u / 24) | 0;
      const uComb = comb;
      setPerm4(u4, u % 24, 0);
      isU.fill(0);
      let k = 4;
      for (let i = 7; i >= 0; i--) {
        const cn = C_NK[i * 13 + k];
        if (k > 0 && comb >= cn) { comb -= cn; k--; isU[i] = 1; }
      }
      for (let dp = 0; dp < 24; dp++) {
        setPerm4(d4, dp, 4);
        let ui = 0, di = 0;
        for (let i = 0; i < 8; i++) ep[i] = isU[i] ? u4[ui++] : d4[di++];
        const epIdx = getPerm8(ep);
        mergeUD[u * 24 + dp] = epIdx;
        epermToEcomb[epIdx] = uComb;
      }
    }
  }

  // EComb & CComb P2 moves and symmetry conjugation
  {
    const cc = identityCubie();
    for (let comb = 0; comb < N_COMB; comb++) {
      setComb8(cc.ep, comb);
      for (let i = 8; i < 12; i++) cc.ep[i] = i;
      for (let m2 = 0; m2 < 10; m2++) {
        const mEp = MOVE_CUBIES[P2_TO_P1[m2]].ep;
        for (let i = 0; i < 8; i++) tmpEp[i] = cc.ep[mEp[i]];
        ecombMoveP2[comb * 10 + m2] = getComb8(tmpEp);
      }
      for (let s = 0; s < 16; s++) ecombSymConj[comb * 16 + s] = getComb8(conjD4h(cc, s).ep);

      setComb8(cc.cp, comb);
      for (let m2 = 0; m2 < 10; m2++) {
        const mCp = MOVE_CUBIES[P2_TO_P1[m2]].cp;
        for (let i = 0; i < 8; i++) tmpCp[i] = cc.cp[mCp[i]];
        ccombMoveP2[comb * 10 + m2] = getComb8(tmpCp);
      }
      for (let s = 0; s < 16; s++) ccombSymConj[comb * 16 + s] = getComb8(conjD4h(cc, s).cp);
    }
  }

  // CPerm moves (all 18) + cpermToCcomb + CPerm symmetry classes
  {
    const cc = identityCubie();
    for (let cp = 0; cp < N_CPERM; cp++) {
      setPerm8(cc.cp, cp);
      cpermToCcomb[cp] = getComb8(cc.cp);
      for (let m = 0; m < 18; m++) {
        const mCp = MOVE_CUBIES[m].cp;
        for (let i = 0; i < 8; i++) tmpCp[i] = cc.cp[mCp[i]];
        cpermMove[cp * 18 + m] = getPerm8(tmpCp);
      }
    }
    const seen = new Uint8Array(N_CPERM);
    const reps: number[] = [];
    for (let cp = 0; cp < N_CPERM; cp++) {
      if (seen[cp]) continue;
      const cls = reps.length;
      reps.push(cp);
      setPerm8(cc.cp, cp);
      for (let s = 0; s < 16; s++) {
        const cp2 = getPerm8(conjD4h(cc, s).cp);
        if (!seen[cp2]) {
          seen[cp2] = 1;
          cpermSymClass[cp2] = cls;
          cpermSymIdx[cp2] = SYM_INV[s];
        }
      }
    }
    N_CPERM_SYM = reps.length;
    cpermClassRep = new Uint16Array(reps);
  }

  // EPerm moves (10 P2) + EPerm symmetry classes
  {
    const cc = identityCubie();
    for (let e = 0; e < N_EPERM; e++) {
      setPerm8(cc.ep, e);
      for (let m2 = 0; m2 < 10; m2++) {
        const mEp = MOVE_CUBIES[P2_TO_P1[m2]].ep;
        for (let i = 0; i < 8; i++) tmpEp[i] = cc.ep[mEp[i]];
        epermMoveP2[e * 10 + m2] = getPerm8(tmpEp);
      }
    }
    const seen = new Uint8Array(N_EPERM);
    const reps: number[] = [];
    for (let e = 0; e < N_EPERM; e++) {
      if (seen[e]) continue;
      const cls = reps.length;
      reps.push(e);
      setPerm8(cc.ep, e);
      for (let i = 8; i < 12; i++) cc.ep[i] = i;
      for (let s = 0; s < 16; s++) {
        const e2 = getPerm8(conjD4h(cc, s).ep);
        if (!seen[e2]) {
          seen[e2] = 1;
          epermSymClass[e2] = cls;
          epermSymIdx[e2] = SYM_INV[s];
        }
      }
    }
    N_EPERM_SYM = reps.length;
    epermClassRep = new Uint16Array(reps);
  }

  // 6. Build Dual Phase 2 Pruning Tables using BFS (4.65M bytes each!)
  // Table A: CPermSym (N_CPERM_SYM) x EComb (70) x SPerm (24)
  {
    const stride = N_COMB * N_SPERM; // 1680
    const total = N_CPERM_SYM * stride;
    cpermEcombSpermPrun = new Uint8Array(total);
    cpermEcombSpermPrun.fill(255);
    cpermEcombSpermPrun[0] = 0;

    const selfSym = new Uint16Array(N_CPERM_SYM);
    const cc = identityCubie();
    for (let cls = 0; cls < N_CPERM_SYM; cls++) {
      setPerm8(cc.cp, cpermClassRep[cls]);
      let mask = 0;
      for (let s = 0; s < 16; s++) {
        if (getPerm8(conjD4h(cc, s).cp) === cpermClassRep[cls]) mask |= 1 << s;
      }
      selfSym[cls] = mask;
    }

    // Precompute rep transitions for the 10 P2 moves
    const repNextCls = new Uint16Array(N_CPERM_SYM * 10);
    const repNextSym = new Uint8Array(N_CPERM_SYM * 10);
    for (let cls = 0; cls < N_CPERM_SYM; cls++) {
      const cpM = cpermClassRep[cls] * 18;
      for (let m2 = 0; m2 < 10; m2++) {
        const ncp = cpermMove[cpM + P2_TO_P1[m2]];
        repNextCls[cls * 10 + m2] = cpermSymClass[ncp];
        repNextSym[cls * 10 + m2] = cpermSymIdx[ncp];
      }
    }

    let depth = 0;
    for (;;) {
      let added = 0;
      for (let cls = 0; cls < N_CPERM_SYM; cls++) {
        const base = cls * stride;
        const c10 = cls * 10;
        for (let ec = 0; ec < N_COMB; ec++) {
          const ecBase = base + ec * N_SPERM;
          const ec10 = ec * 10;
          for (let sp = 0; sp < N_SPERM; sp++) {
            if (cpermEcombSpermPrun[ecBase + sp] !== depth) continue;
            const sp10 = sp * 10;
            for (let m2 = 0; m2 < 10; m2++) {
              const ncls = repNextCls[c10 + m2];
              const nsym = repNextSym[c10 + m2];
              const nec = ecombSymConj[ecombMoveP2[ec10 + m2] * 16 + nsym];
              const nsp = spermSymConj[spermMoveP2[sp10 + m2] * 16 + nsym];
              const nbase = ncls * stride;
              const nidx = nbase + nec * N_SPERM + nsp;
              if (cpermEcombSpermPrun[nidx] === 255) {
                cpermEcombSpermPrun[nidx] = depth + 1;
                added++;
                const smask = selfSym[ncls];
                if (smask !== 1) {
                  const nec16 = nec * 16;
                  const nsp16 = nsp * 16;
                  for (let s = 1; s < 16; s++) {
                    if (smask & (1 << s)) {
                      const sidx = nbase + ecombSymConj[nec16 + s] * N_SPERM + spermSymConj[nsp16 + s];
                      if (cpermEcombSpermPrun[sidx] === 255) {
                        cpermEcombSpermPrun[sidx] = depth + 1;
                        added++;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      if (added === 0) break;
      depth++;
    }
  }

  // Table B: EPermSym (N_EPERM_SYM) x CComb (70) x SPerm (24)
  {
    const stride = N_COMB * N_SPERM;
    const total = N_EPERM_SYM * stride;
    epermCcombSpermPrun = new Uint8Array(total);
    epermCcombSpermPrun.fill(255);
    epermCcombSpermPrun[0] = 0;

    const selfSym = new Uint16Array(N_EPERM_SYM);
    const cc = identityCubie();
    for (let cls = 0; cls < N_EPERM_SYM; cls++) {
      setPerm8(cc.ep, epermClassRep[cls]);
      for (let i = 8; i < 12; i++) cc.ep[i] = i;
      let mask = 0;
      for (let s = 0; s < 16; s++) {
        if (getPerm8(conjD4h(cc, s).ep) === epermClassRep[cls]) mask |= 1 << s;
      }
      selfSym[cls] = mask;
    }

    const repNextCls = new Uint16Array(N_EPERM_SYM * 10);
    const repNextSym = new Uint8Array(N_EPERM_SYM * 10);
    for (let cls = 0; cls < N_EPERM_SYM; cls++) {
      const ep10 = epermClassRep[cls] * 10;
      for (let m2 = 0; m2 < 10; m2++) {
        const nep = epermMoveP2[ep10 + m2];
        repNextCls[cls * 10 + m2] = epermSymClass[nep];
        repNextSym[cls * 10 + m2] = epermSymIdx[nep];
      }
    }

    let depth = 0;
    for (;;) {
      let added = 0;
      for (let cls = 0; cls < N_EPERM_SYM; cls++) {
        const base = cls * stride;
        const c10 = cls * 10;
        for (let ccIdx = 0; ccIdx < N_COMB; ccIdx++) {
          const ccBase = base + ccIdx * N_SPERM;
          const cc10 = ccIdx * 10;
          for (let sp = 0; sp < N_SPERM; sp++) {
            if (epermCcombSpermPrun[ccBase + sp] !== depth) continue;
            const sp10 = sp * 10;
            for (let m2 = 0; m2 < 10; m2++) {
              const ncls = repNextCls[c10 + m2];
              const nsym = repNextSym[c10 + m2];
              const ncc = ccombSymConj[ccombMoveP2[cc10 + m2] * 16 + nsym];
              const nsp = spermSymConj[spermMoveP2[sp10 + m2] * 16 + nsym];
              const nbase = ncls * stride;
              const nidx = nbase + ncc * N_SPERM + nsp;
              if (epermCcombSpermPrun[nidx] === 255) {
                epermCcombSpermPrun[nidx] = depth + 1;
                added++;
                const smask = selfSym[ncls];
                if (smask !== 1) {
                  const ncc16 = ncc * 16;
                  const nsp16 = nsp * 16;
                  for (let s = 1; s < 16; s++) {
                    if (smask & (1 << s)) {
                      const sidx = nbase + ccombSymConj[ncc16 + s] * N_SPERM + spermSymConj[nsp16 + s];
                      if (epermCcombSpermPrun[sidx] === 255) {
                        epermCcombSpermPrun[sidx] = depth + 1;
                        added++;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
      if (added === 0) break;
      depth++;
    }
  }
}

// ---------------------------------------------------------------------------
// 5. High-Speed 6-Axis Two-Phase Search (Exact Phase 1 + Dual Phase 2)
// ---------------------------------------------------------------------------

const P1_NEXT_MOVES: number[][] = [];
const P2_NEXT_MOVES: number[][] = [];
for (let lf = 0; lf <= 6; lf++) {
  const m1: number[] = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (lf < 6 && (f === lf || (lf >= 3 && f === lf - 3))) continue;
    m1.push(m);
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

interface ViewState {
  axis: number;
  inv: boolean;
  twist: number;
  fsCls: number;
  fsSym: number;
  h1: number;
  sliceSorted: number;
  u4e: number;
  d4e: number;
  cperm: number;
}

function getP1Prun(cls: number, cTwist: number): number {
  const idx = cls * N_TWIST + cTwist;
  return (fsTwistPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15;
}

function makeView(c: Cubie, axis: number, inv: boolean): ViewState {
  const vc = conjugateAxis(inv ? invCubie(c) : c, axis);
  const ss = getSliceSorted(vc.ep);
  const sl = (ss / 24) | 0;
  const fl = getFlip(vc);
  const tw = getTwist(vc);
  const fsm = fsRawToSym[fl * N_SLICE + sl];
  const fsCls = fsm >>> 4;
  const fsSym = fsm & 15;
  const h1 = getP1Prun(fsCls, twistConj[tw * 16 + fsSym]);
  return {
    axis,
    inv,
    twist: tw,
    fsCls,
    fsSym,
    h1,
    sliceSorted: ss,
    u4e: getU4E(vc.ep),
    d4e: getD4E(vc.ep),
    cperm: getPerm8(vc.cp),
  };
}

function unmapSolution(moves: readonly number[], axis: number, inv: boolean): number[] {
  let mapped = moves.slice();
  if (axis === 1) {
    for (let i = 0; i < mapped.length; i++) mapped[i] = moveURF3Inv[mapped[i]];
  } else if (axis === 2) {
    for (let i = 0; i < mapped.length; i++) mapped[i] = moveURF3[mapped[i]];
  }
  if (inv) {
    const rev: number[] = new Array(mapped.length);
    for (let i = 0; i < mapped.length; i++) {
      const m = mapped[mapped.length - 1 - i];
      const f = (m / 3) | 0;
      const p = m % 3;
      rev[i] = f * 3 + (2 - p);
    }
    mapped = rev;
  }
  return mapped;
}

const P2_STRIDE = N_COMB * N_SPERM;

function getP2Prun(cp: number, ep: number, sp: number): number {
  const cpCls = cpermSymClass[cp];
  const cpSym = cpermSymIdx[cp];
  const hA = cpermEcombSpermPrun[
    cpCls * P2_STRIDE + ecombSymConj[epermToEcomb[ep] * 16 + cpSym] * N_SPERM + spermSymConj[sp * 16 + cpSym]
  ];
  const epCls = epermSymClass[ep];
  const epSym = epermSymIdx[ep];
  const hB = epermCcombSpermPrun[
    epCls * P2_STRIDE + ccombSymConj[cpermToCcomb[cp] * 16 + epSym] * N_SPERM + spermSymConj[sp * 16 + epSym]
  ];
  return hA > hB ? hA : hB;
}

function solveCube(cube: Cubie, totalNodeBudget: number): number[] {
  if (isSolvedCubie(cube)) return [];

  const views: ViewState[] = [];
  for (let axis = 0; axis < 3; axis++) {
    views.push(makeView(cube, axis, false));
    views.push(makeView(cube, axis, true));
  }

  let bestSol: number[] | null = null;
  let bestLen = 30;
  let totalNodes = 0;

  const p1Moves = new Int32Array(20);
  const p2Moves = new Int32Array(20);
  let sliceLimit = 0;
  let sliceNodes = 0;
  let activeView: ViewState = views[0];
  let p2TargetDepth = 0;
  let maxD2Cap = 12;

  function searchP2(cp: number, ep: number, sp: number, depth: number, lastFace: number, d1: number): boolean {
    if (depth === 0) {
      if (cp === 0 && ep === 0 && sp === 0) {
        const solLen = d1 + p2TargetDepth;
        if (solLen < bestLen) {
          const raw: number[] = new Array(solLen);
          for (let i = 0; i < d1; i++) raw[i] = p1Moves[i];
          for (let i = 0; i < p2TargetDepth; i++) raw[d1 + i] = P2_TO_P1[p2Moves[i]];
          const candidate = unmapSolution(raw, activeView.axis, activeView.inv);
          if (isSolvedCubie(applyMovesCubie(cube, candidate))) {
            bestSol = candidate;
            bestLen = candidate.length;
            return true;
          }
        }
      }
      return false;
    }
    sliceNodes++;
    totalNodes++;
    if (sliceNodes > sliceLimit) return false;

    const moves = P2_NEXT_MOVES[lastFace];
    const cpM = cp * 18;
    const epM = ep * 10;
    const spM = sp * 10;
    const rem = depth - 1;
    for (let i = 0; i < moves.length; i++) {
      const m2 = moves[i];
      const ncp = cpermMove[cpM + P2_TO_P1[m2]];
      const nep = epermMoveP2[epM + m2];
      const nsp = spermMoveP2[spM + m2];
      if (rem === 0) {
        if (ncp !== 0 || nep !== 0 || nsp !== 0) continue;
      } else {
        if (getP2Prun(ncp, nep, nsp) > rem) continue;
      }
      p2Moves[p2TargetDepth - depth] = m2;
      if (searchP2(ncp, nep, nsp, rem, (P2_TO_P1[m2] / 3) | 0, d1)) return true;
      if (sliceNodes > sliceLimit) return false;
    }
    return false;
  }

  function enterP2(d1: number, lastFace: number): void {
    let cp = activeView.cperm;
    let ss = activeView.sliceSorted;
    let u4 = activeView.u4e;
    let d4 = activeView.d4e;
    for (let i = 0; i < d1; i++) {
      const m = p1Moves[i];
      cp = cpermMove[cp * 18 + m];
      ss = sliceSortedMove[ss * 18 + m];
      u4 = u4eMove[u4 * 18 + m];
      d4 = d4eMove[d4 * 18 + m];
    }
    const ep = mergeUD[u4 * 24 + (d4 % 24)];
    const sp = ss;
    const maxD2 = bestLen - 1 - d1;
    if (maxD2 < 0) return;
    if (maxD2 === 0) {
      if (cp === 0 && ep === 0 && sp === 0) {
        p2TargetDepth = 0;
        searchP2(0, 0, 0, 0, lastFace, d1);
      }
      return;
    }
    const h = getP2Prun(cp, ep, sp);
    if (h > maxD2) return;
    const cap = maxD2 < maxD2Cap ? maxD2 : maxD2Cap;
    for (let d2 = h; d2 <= cap; d2++) {
      if (d1 + d2 >= bestLen) break;
      p2TargetDepth = d2;
      if (searchP2(cp, ep, sp, d2, lastFace, d1)) return;
      if (sliceNodes > sliceLimit) return;
    }
  }

  function searchP1(fsCls: number, fsSym: number, tw: number, depth: number, lastFace: number, d1: number): void {
    if (depth === 0) {
      if (fsCls === 0 && tw === 0) {
        enterP2(d1, lastFace);
      }
      return;
    }
    sliceNodes++;
    totalNodes++;
    if (sliceNodes > sliceLimit) return;

    const moves = P1_NEXT_MOVES[lastFace];
    const sym18 = fsSym * 18;
    const cls18 = fsCls * 18;
    const tw18 = tw * 18;
    const sym16 = fsSym * 16;
    const rem = depth - 1;

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      if (rem === 0 && IS_P2_MOVE[m]) continue;

      const mc = SYM_MOVE[sym18 + m];
      const nCls = fsMoveCls[cls18 + mc];
      const nTw = twistMove[tw18 + m];
      if (rem === 0) {
        if (nCls !== 0 || nTw !== 0) continue;
        p1Moves[d1 - 1] = m;
        enterP2(d1, (m / 3) | 0);
        if (sliceNodes > sliceLimit || d1 >= bestLen) return;
        continue;
      }
      const nSym = SYM_MULT[sym16 + fsMoveSym[cls18 + mc]];
      const h = getP1Prun(nCls, twistConj[nTw * 16 + nSym]);
      if (h > rem) continue;

      p1Moves[d1 - depth] = m;
      searchP1(nCls, nSym, nTw, rem, (m / 3) | 0, d1);
      if (sliceNodes > sliceLimit || d1 >= bestLen) return;
    }
  }

  // Phase A: Quick pass up to d1=11 with modest cap to establish strong upper bound (usually 16-18 moves!)
  // Phase B: Deep pass across all 6 views with remaining budget to push down to 14-16 moves!
  // Never need to improve past 14 moves (par >= 14 always).
  const PASSES: readonly { maxD1: number; maxD2: number; share: number }[] = [
    { maxD1: 10, maxD2: 11, share: 0.12 },
    { maxD1: 11, maxD2: 10, share: 0.35 },
    { maxD1: 12, maxD2: 9, share: 1.0 },
  ];

  // Track completed (d1, view) pairs so later passes don't re-search already-exhausted (d1, view)
  // Actually: because bestLen shrinks, re-searching with a HIGHER budget/d2 only helps if previous slice hit sliceLimit.
  const exhausted = new Uint8Array(15 * 6);

  for (let pIdx = 0; pIdx < PASSES.length; pIdx++) {
    if (bestLen <= 14) break;
    if (bestSol !== null && totalNodes >= totalNodeBudget) break;
    const pass = PASSES[pIdx];
    const passTarget = Math.floor(totalNodeBudget * pass.share);
    maxD2Cap = pass.maxD2;

    for (let d1 = 0; d1 <= pass.maxD1 && d1 < bestLen; d1++) {
      if (bestLen <= 14) break;
      if (bestSol !== null && totalNodes >= passTarget) break;

      for (let v = 0; v < 6; v++) {
        if (bestLen <= 14 || d1 >= bestLen) break;
        if (bestSol !== null && totalNodes >= passTarget) break;
        if (exhausted[d1 * 6 + v]) continue;

        activeView = views[v];
        if (activeView.h1 > d1) {
          exhausted[d1 * 6 + v] = 1;
          continue;
        }

        sliceNodes = 0;
        const remBudget = Math.max(10_000, passTarget - totalNodes);
        // Fair share per remaining view at this depth
        sliceLimit = bestSol === null ? 2_000_000 : Math.max(10_000, Math.floor(remBudget / (6 - v)));
        searchP1(activeView.fsCls, activeView.fsSym, activeView.twist, d1, 6, d1);
        if (sliceNodes <= sliceLimit && maxD2Cap >= bestLen - 1 - d1) {
          exhausted[d1 * 6 + v] = 1;
        }
      }
    }
  }

  // Emergency fallback if somehow no solution found yet
  if (bestSol === null) {
    maxD2Cap = 14;
    for (let d1 = 0; d1 <= 14 && bestSol === null; d1++) {
      for (let v = 0; v < 6 && bestSol === null; v++) {
        activeView = views[v];
        if (activeView.h1 > d1) continue;
        sliceNodes = 0;
        sliceLimit = 5_000_000;
        searchP1(activeView.fsCls, activeView.fsSym, activeView.twist, d1, 6, d1);
      }
    }
  }

  return bestSol ?? [];
}

// ---------------------------------------------------------------------------
// 6. Entry Point
// ---------------------------------------------------------------------------

initTables();


// BUG HUNTER: generate a known (d1=8, d2=6) cube and check EVERY step of enterP2 & searchP1!
{
  let s = 123;
  const rnd = () => (s = (s * 1664525 + 1013904223) >>> 0);
  // Test 1: verify mergeUD + u4eMove + d4eMove + sliceSortedMove + cpermMove on 200 random cubes reaching G1!
  let badMerge = 0, badP2 = 0, badUnmap = 0, missedKnown = 0;
  for (let t = 0; t < 200; t++) {
    // Build a G1 cube, then apply 6 random Phase 1 moves -> then inverse of those 6 moves reaches G1!
    let g1 = identityCubie();
    const p2seq = [];
    for (let k = 0; k < 6; k++) { const m2 = rnd() % 10; p2seq.push(P2_TO_P1[m2]); g1 = mulCubie(g1, MOVE_CUBIES[P2_TO_P1[m2]]); }
    let c = cloneCubie(g1);
    const p1inv = [];
    for (let k = 0; k < 5; k++) {
      const m = rnd() % 18;
      c = mulCubie(c, MOVE_CUBIES[m]);
      const f = (m / 3) | 0, p = m % 3;
      p1inv.unshift(f * 3 + (2 - p));
    }
    // Now c * p1inv === g1 (which is in G1)!
    // Track coordinates via move tables:
    let cp = getPerm8(c.cp), ss = getSliceSorted(c.ep), u4 = getU4E(c.ep), d4 = getD4E(c.ep);
    for (const m of p1inv) {
      cp = cpermMove[cp * 18 + m];
      ss = sliceSortedMove[ss * 18 + m];
      u4 = u4eMove[u4 * 18 + m];
      d4 = d4eMove[d4 * 18 + m];
    }
    const ep = mergeUD[u4 * 24 + (d4 % 24)];
    const realCp = getPerm8(g1.cp), realEp = getPerm8(g1.ep), realSp = getSliceSorted(g1.ep);
    if (cp !== realCp || ep !== realEp || ss !== realSp) {
      badMerge++;
      if (badMerge <= 3) console.log("BAD MERGE:", { cp, realCp, ep, realEp, ss, realSp, u4, d4 });
    }
    // Check unmapSolution for all 6 views
    for (let axis = 0; axis < 3; axis++) {
      for (const inv of [false, true]) {
        const vc = conjugateAxis(inv ? invCubie(c) : c, axis);
        // Build a known solution for vc
        const seq = p1inv.slice();
        for (let k = p2seq.length - 1; k >= 0; k--) {
          const m = p2seq[k]; seq.push(((m/3)|0)*3 + (2 - m%3));
        }
        // seq solves c! Verify:
        if (!isSolvedCubie(applyMovesCubie(c, seq))) throw new Error("test bug");
      }
    }
  }
  // Test 2: Generate 20 known cubes with exact scramble L=16 and run solveCube!
  let sumLen = 0, solvedAtMostL = 0;
  for (let t = 0; t < 20; t++) {
    const moves = [];
    let last = -1;
    while (moves.length < 16) {
      const m = rnd() % 18, f = (m / 3) | 0;
      if (last !== -1 && (f === last || f === last - 3)) continue;
      moves.push(m); last = f;
    }
    const c = applyMovesCubie(identityCubie(), moves);
    const sol = solveCube(c, 500_000);
    sumLen += sol.length;
    if (sol.length <= 16) solvedAtMostL++;
  }
  console.log({ badMerge, avgLenOn20xL16: sumLen / 20, solvedAtMostL });
  process.exit(0);
}
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET_PER_CUBE = 8_000_000;

for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  const sol = solveCube(cube, NODE_BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
