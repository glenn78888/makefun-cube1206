// Rubik's Cube 3x3x3 Solver — Stage 1: Symmetry-Reduced 6-Axis Two-Phase Solver
// Deterministic, node-budgeted, zero external dependencies (Node 22 native TS).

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
  return {
    cp: c.cp.slice(),
    co: c.co.slice(),
    ep: c.ep.slice(),
    eo: c.eo.slice(),
  };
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
  for (let i = 0; i < moves.length; i++) {
    cur = mulCubie(cur, MOVE_CUBIES[moves[i]]);
  }
  return cur;
}

// ---------------------------------------------------------------------------
// 2. Symmetries (16 D4h symmetries + 3-fold URF3 axis rotation)
// ---------------------------------------------------------------------------

// Proper cube rotations in cubie form:
// S_URF3: 120-deg rotation around URF-DBL axis sending U->F->R->U (wait: check facelets!)
// Let's define rotations via face-letter mapping on facelets, so S_URF3 is 100% exact by construction.
function makeRotationFromFaceCycle(): { symURF3: Cubie; symURF3Inv: Cubie; moveURF3: Uint8Array; moveURF3Inv: Uint8Array } {
  // 120-deg CW rotation around URF-DBL axis:
  // Looking from URF toward DBL: U -> R -> F -> U, and D -> L -> B -> D.
  // So a cube rotated by S_URF3 has face U moved to R, R to F, F to U; D to L, L to B, B to D.
  // Equivalently, in conjugation S^-1 * c * S:
  // If we rotate the cube frame so old R becomes new U, old F becomes new R, old U becomes new F:
  // Let's compute S_URF3 as a Cubie directly from corner/edge cycles:
  // Corners:
  //   URF(0): U->R->F -> stays at URF(0), twisted!
  //   Check: URF=(U,R,F). After rotating stickers U->R, R->F, F->U, the sticker on U is now old F (slot 2), on R is old U (slot 0), on F is old R (slot 1).
  //   Wait: in cubie multiplication (a * b): cp[to] = a.cp[b.cp[to]], co[to] = (a.co[b.cp[to]] + b.co[to]) % 3.
  //   For corner URF(0) = (U9, R1, F3):
  //   In cube S_URF3, slot 0 holds piece 0 with U sticker at R1 (index 1) -> co[0] = 1!
  //   Wait: let's just build S_URF3 by mapping 3D coordinates of all 54 facelets!
  const faceNormal: Record<string, [number, number, number]> = {
    U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1],
  };
  const faceRight: Record<string, [number, number, number]> = {
    U: [1, 0, 0], D: [1, 0, 0], R: [0, 0, -1], L: [0, 0, 1], F: [1, 0, 0], B: [-1, 0, 0],
  };
  const faceDown: Record<string, [number, number, number]> = {
    U: [0, 0, 1], D: [0, 0, -1], R: [0, -1, 0], L: [0, -1, 0], F: [0, -1, 0], B: [0, -1, 0],
  };
  // Each facelet i (0..53) has 3D position p = n*2 + r*(col-1) + d*(row-1) and normal n.
  // Actually simpler: map each cubie by mapping its face-set!
  // Rotation R_URF3: U->R, R->F, F->U, D->L, L->B, B->D.
  const rotFace: Record<string, string> = { U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' };
  const invRotFace: Record<string, string> = { R: 'U', F: 'R', U: 'F', L: 'D', B: 'L', D: 'B' };

  // Build Cubie S such that S(piece) = rotated piece:
  // A piece originally at `from` with colors (c0, c1, c2) moves to position `to` where its colors are (rotFace[c0], rotFace[c1], rotFace[c2]).
  // In cubie representation, c.cp[to] = from, and c.co[to] is the index (0,1,2) in CORNER_COLOR[to] of the U/D sticker of piece `from` (which moved to rotFace[c0])!
  // Wait: in cubie multiplication, S is a physical cube rotation, so S maps URF=(U,R,F) -> (R,F,U).
  // Wait: in fromFacelets, the cube's facelet colors are FIXED to the cube's centers (U is always U center).
  // So for conjugation `S^-1 * c * S`, we want a group automorphism phi(c) = S^-1 * c * S where:
  //   phi(move(f, p)) = move(rotFace[f], p)!
  // Let's verify: if phi(U) = R, phi(R) = F, phi(F) = U, phi(D) = L, phi(L) = B, phi(B) = D,
  // then phi(m1 * m2) = phi(m1) * phi(m2)!
  // How to compute `S` in cubie form so that `S^-1 * c * S = phi(c)`?
  // Let's compute `S` directly from the facelet permutation of rotating the whole cube by `rotFace`!
  // For any solved cube with stickers `s`, rotating the cube sends the sticker at facelet (f, p) to facelet (rotFace[f], rot(p)),
  // AND relabeling colors by `invRotFace` restores the center colors!
  // Specifically, for corner `to` (colors A, B, C in CW order):
  // Its preimage corner `from` has colors `(invRotFace[A], invRotFace[B], invRotFace[C])` (in CW order, since it's a proper rotation!).
  // Its `co[to]` is the position in `(A, B, C)` where the U/D sticker of `from` lands — i.e., where `rotFace['U' or 'D']` (= 'R' or 'L') sits in `(A, B, C)`!
  // Let's double check with `S^-1 * U * S == R`!
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let to = 0; to < 8; to++) {
    const colTo = CORNER_COLOR[to];
    const preCols = [invRotFace[colTo[0]], invRotFace[colTo[1]], invRotFace[colTo[2]]];
    // Find corner `from` whose color set matches preCols
    let from = -1;
    let ori = 0;
    for (let k = 0; k < 3; k++) {
      if (preCols[k] === 'U' || preCols[k] === 'D') {
        const s0 = preCols[k];
        const s1 = preCols[(k + 1) % 3];
        const s2 = preCols[(k + 2) % 3];
        from = CORNER_COLOR.findIndex((cc) => cc[0] === s0 && cc[1] === s1 && cc[2] === s2);
        ori = k;
        break;
      }
    }
    cp[to] = from;
    co[to] = ori;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let to = 0; to < 12; to++) {
    const colTo = EDGE_COLOR[to];
    const pre0 = invRotFace[colTo[0]];
    const pre1 = invRotFace[colTo[1]];
    let from = EDGE_COLOR.findIndex((ec) => ec[0] === pre0 && ec[1] === pre1);
    let o = 0;
    if (from < 0) {
      from = EDGE_COLOR.findIndex((ec) => ec[0] === pre1 && ec[1] === pre0);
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

const { symURF3, symURF3Inv, moveURF3, moveURF3Inv } = makeRotationFromFaceCycle();

// Conjugate c by S_URF3^k (k = 0, 1, 2): S^-k * c * S^k
// If moves M solve conj(c, k), then unconj(M, k) solves c!
function conjugateAxis(c: Cubie, axis: number): Cubie {
  if (axis === 0) return cloneCubie(c);
  if (axis === 1) return mulCubie(mulCubie(symURF3Inv, c), symURF3);
  return mulCubie(mulCubie(symURF3, c), symURF3Inv);
}

// D4h symmetries (16 symmetries preserving the U/D axis):
// s = (f2 << 3) | (u4 << 1) | lr2, where f2 in 0..1, u4 in 0..3, lr2 in 0..1.
const S_F2: Cubie = {
  cp: new Uint8Array([5, 4, 7, 6, 1, 0, 3, 2]),
  co: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]),
  ep: new Uint8Array([6, 5, 4, 7, 2, 1, 0, 3, 9, 8, 11, 10]),
  eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
};

const S_U4: Cubie = {
  cp: new Uint8Array([3, 0, 1, 2, 7, 4, 5, 6]),
  co: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]),
  ep: new Uint8Array([3, 0, 1, 2, 7, 4, 5, 6, 11, 8, 9, 10]),
  eo: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1]),
};

// LR2 reflection mapping on corners and edges
const LR2_CP = new Uint8Array([1, 0, 3, 2, 5, 4, 7, 6]);
const LR2_EP = new Uint8Array([2, 1, 0, 3, 6, 5, 4, 7, 9, 8, 11, 10]);

// Multiply two D4h symmetries (where odd index has LR2 mirror) and conjugate a Cubie by D4h sym s:
// Define sym[s] = (S_F2^f2) * (S_U4^u4) * (LR2^lr2).
// Proper part P[s >> 1] = S_F2^f2 * S_U4^u4.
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
  const cp = new Uint8Array(8);
  const co = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const src = LR2_CP[i];
    cp[i] = LR2_CP[c.cp[src]];
    co[i] = (3 - c.co[src]) % 3;
  }
  const ep = new Uint8Array(12);
  const eo = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const src = LR2_EP[i];
    ep[i] = LR2_EP[c.ep[src]];
    eo[i] = c.eo[src];
  }
  return { cp, co, ep, eo };
}

// Compute S[s]^-1 * c * S[s] for s in 0..15.
// Since S[s] = P * LR2^lr2, S[s]^-1 * c * S[s] = LR2^lr2 * (P^-1 * c * P) * LR2^lr2.
function conjD4h(c: Cubie, s: number): Cubie {
  const p = s >> 1;
  let res = mulCubie(mulCubie(SYM_PROPER_INV[p], c), SYM_PROPER[p]);
  if (s & 1) res = conjLR2(res);
  return res;
}

// Compute symmetry inverse table SYM_INV[16] and symmetry move conjugation SYM_MOVE[16 * 18]:
// Such that conjD4h(c * M[m], s) === conjD4h(c, s) * M[SYM_MOVE[s * 18 + m]].
const SYM_MOVE = new Uint8Array(16 * 18);
const SYM_INV = new Uint8Array(16);

function cubieEquals(a: Cubie, b: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}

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

// Find SYM_INV[s]: the t such that conjD4h(conjD4h(probe, s), t) === probe
{
  // Build a non-symmetric probe cube
  const probe = applyMovesCubie(identityCubie(), [0, 3, 6, 1, 10, 14]);
  for (let s = 0; s < 16; s++) {
    const ps = conjD4h(probe, s);
    for (let t = 0; t < 16; t++) {
      if (cubieEquals(conjD4h(ps, t), probe)) {
        SYM_INV[s] = t;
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
const N_SLICE_SORTED = 11880; // 495 * 24
const N_CPERM = 40320;
const N_EPERM = 40320;
const N_SPERM = 24;
const N_ECOMB = 70; // C(8,4)
const N_U4E_G1 = 1680; // 70 * 24

// Binomial table C(n, k)
const C_NK = new Int32Array(13 * 13);
for (let n = 0; n <= 12; n++) {
  C_NK[n * 13 + 0] = 1;
  for (let k = 1; k <= n; k++) {
    C_NK[n * 13 + k] = C_NK[(n - 1) * 13 + (k - 1)] + C_NK[(n - 1) * 13 + k];
  }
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

// Generic 4-of-n combination + permutation encoder (solved = 0 when target edges are in the LAST 4 slots, or custom subset)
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
  const used = [false, false, false, false];
  for (let i = 0; i < 4; i++) {
    const fact = i === 0 ? 6 : i === 1 ? 2 : 1;
    let q = (idx / fact) | 0;
    idx %= fact;
    for (let v = 0; v < 4; v++) {
      if (!used[v]) {
        if (q === 0) {
          arr[i] = base + v;
          used[v] = true;
          break;
        }
        q--;
      }
    }
  }
}

// 4-edge subset coordinate among 12 edges:
// Target edges are [base..base+3].
// Returns comb * 24 + perm4 (0..11879).
// We number combinations so that slots [base..base+3] (or [8..11] for slice) give comb = 0!
// Specifically:
// - For slice (base=8, target edges 8..11): solved has them at slots 8,9,10,11 -> comb 0!
//   If we scan slots i = 11 down to 0 and add C(i, k) when slot i does NOT hold a target edge,
//   then when target edges are at 8,9,10,11: at i=11..8 we decrement k from 4 to 0, then at i=7..0 k=0 so C(i,0)=1... wait:
//   Simpler: scan i = 0..11, when slot i HOLDS a target edge, increment k (starting at 1) and add C(i, k).
//   Then slots {8,9,10,11} give C(8,1)+C(9,2)+C(10,3)+C(11,4) = 494! So `494 - sum` gives 0 for {8,9,10,11}!
// - For u4e (base=0, target edges 0..3): slots {0,1,2,3} give C(0,1)+C(1,2)+C(2,3)+C(3,4) = 0!
//   AND when all 4 edges are in slots 0..7 (G1!), `sum` is in `0..69` (since max is C(4,1)+C(5,2)+C(6,3)+C(7,4) = 4+10+20+35 = 69)!
//   That means in G1, `getSubset4(ep, 0)` is ALREADY in `0..1679` (`0..69 * 24 + 0..23`)!!
// - For d4e (base=4, target edges 4..7): slots {4,5,6,7} have comb 69 under ascending; we can just take `69 - sum` in G1 or keep raw ascending!
//   In fact, for d4e we ONLY need `perm4` (d4e % 24) once in G1!
const tmp4 = new Uint8Array(4);

function getSliceSorted(ep: Uint8Array): number {
  let comb = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] >= 8) {
      tmp4[k] = ep[i] - 8;
      k++;
      comb += C_NK[i * 13 + k];
    }
  }
  return (494 - comb) * 24 + getPerm4(tmp4);
}

function setSliceSorted(ep: Uint8Array, val: number): void {
  const perm = val % 24;
  let comb = 494 - ((val / 24) | 0);
  setPerm4(tmp4, perm, 8);
  let k = 4;
  let nonIdx = 0;
  ep.fill(0);
  for (let i = 11; i >= 0; i--) {
    const c = C_NK[i * 13 + k];
    if (k > 0 && comb >= c) {
      comb -= c;
      k--;
      ep[i] = tmp4[k];
    } else {
      ep[i] = nonIdx++;
    }
  }
}

function getU4E(ep: Uint8Array): number {
  let comb = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (ep[i] < 4) {
      tmp4[k] = ep[i];
      k++;
      comb += C_NK[i * 13 + k];
    }
  }
  return comb * 24 + getPerm4(tmp4);
}

function setU4E(ep: Uint8Array, val: number): void {
  const perm = val % 24;
  let comb = (val / 24) | 0;
  setPerm4(tmp4, perm, 0);
  let k = 4;
  let nonIdx = 4;
  for (let i = 11; i >= 0; i--) {
    const c = C_NK[i * 13 + k];
    if (k > 0 && comb >= c) {
      comb -= c;
      k--;
      ep[i] = tmp4[k];
    } else {
      ep[i] = nonIdx++;
    }
  }
}

function getD4E(ep: Uint8Array): number {
  let comb = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    const e = ep[i];
    if (e >= 4 && e < 8) {
      tmp4[k] = e - 4;
      k++;
      comb += C_NK[i * 13 + k];
    }
  }
  return comb * 24 + getPerm4(tmp4);
}

function setD4E(ep: Uint8Array, val: number): void {
  const perm = val % 24;
  let comb = (val / 24) | 0;
  setPerm4(tmp4, perm, 4);
  let k = 4;
  let nonIdx = 0;
  for (let i = 11; i >= 0; i--) {
    const c = C_NK[i * 13 + k];
    if (k > 0 && comb >= c) {
      comb -= c;
      k--;
      ep[i] = tmp4[k];
    } else {
      if (nonIdx === 4) nonIdx = 8;
      ep[i] = nonIdx++;
    }
  }
}

// Perm8 (0..40319) Lehmer code for corners (cp[0..7]) and UD-edges (ep[0..7])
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
// 4. Move & Symmetry & Pruning Tables
// ---------------------------------------------------------------------------

// Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2 (10 moves)
const P2_TO_P1 = new Uint8Array([0, 1, 2, 4, 7, 9, 10, 11, 13, 16]);
const IS_P2_MOVE = new Uint8Array(18);
for (let i = 0; i < 10; i++) IS_P2_MOVE[P2_TO_P1[i]] = 1;

const twistMove = new Uint16Array(N_TWIST * 18);
const flipMove = new Uint16Array(N_FLIP * 18);
const sliceMove = new Uint16Array(N_SLICE * 18);
const sliceSortedMove = new Uint16Array(N_SLICE_SORTED * 18);
const u4eMove = new Uint16Array(N_SLICE_SORTED * 18);
const d4eMove = new Uint16Array(N_SLICE_SORTED * 18);
const cpermMove = new Uint16Array(N_CPERM * 18);
const epermMoveP2 = new Uint16Array(N_EPERM * 10);
const spermMoveP2 = new Uint8Array(N_SPERM * 10);
const ecombMoveP2 = new Uint8Array(N_ECOMB * 10);

// Merge U4E (0..1679 in G1) and D4E perm (0..23) -> EPerm (0..40319)
const mergeUD = new Uint16Array(N_U4E_G1 * 24);
// EPerm (0..40319) -> EComb (0..69)
const epermToEcomb = new Uint8Array(N_EPERM);

// Symmetry tables for TwistFlipPrun and CPermECombPrun
const twistSymConj = new Uint16Array(N_TWIST * 16);
const flipSymClass = new Uint16Array(N_FLIP);
const flipSymIdx = new Uint8Array(N_FLIP);
let N_FLIP_SYM = 0;
let flipClassRep: Uint16Array;

const cpermSymClass = new Uint16Array(N_CPERM);
const cpermSymIdx = new Uint8Array(N_CPERM);
let N_CPERM_SYM = 0;
let cpermClassRep: Uint16Array;
const ecombSymConj = new Uint8Array(N_ECOMB * 16);

// Pruning tables
const sliceTwistPrun = new Uint8Array(N_SLICE * N_TWIST);
const sliceFlipPrun = new Uint8Array(N_SLICE * N_FLIP);
let twistFlipPrun: Uint8Array;
const cpermSlicePrun = new Uint8Array(N_CPERM * N_SPERM);
const epermSlicePrun = new Uint8Array(N_EPERM * N_SPERM);
let cpermEcombPrun: Uint8Array;

function initTables(): void {
  const c = identityCubie();

  // 1. Twist moves & symmetry conjugation
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(c, t);
    for (let m = 0; m < 18; m++) {
      twistMove[t * 18 + m] = getTwist(mulCubie(c, MOVE_CUBIES[m]));
    }
    for (let s = 0; s < 16; s++) {
      twistSymConj[t * 16 + s] = getTwist(conjD4h(c, s));
    }
  }

  // 2. Flip moves & symmetry classes
  c.co.fill(0);
  for (let fl = 0; fl < N_FLIP; fl++) {
    setFlip(c, fl);
    for (let m = 0; m < 18; m++) {
      flipMove[fl * 18 + m] = getFlip(mulCubie(c, MOVE_CUBIES[m]));
    }
  }
  {
    const seen = new Uint8Array(N_FLIP);
    const reps: number[] = [];
    for (let fl = 0; fl < N_FLIP; fl++) {
      if (seen[fl]) continue;
      const cls = reps.length;
      reps.push(fl);
      setFlip(c, fl);
      for (let s = 0; s < 16; s++) {
        const fl2 = getFlip(conjD4h(c, s));
        if (!seen[fl2]) {
          seen[fl2] = 1;
          flipSymClass[fl2] = cls;
          // fl2 = conj(fl, s), so conj(fl2, SYM_INV[s]) = fl (the representative!)
          flipSymIdx[fl2] = SYM_INV[s];
        }
      }
    }
    N_FLIP_SYM = reps.length;
    flipClassRep = new Uint16Array(reps);
  }

  // 3. SliceSorted, Slice, U4E, D4E moves
  c.eo.fill(0);
  for (let ss = 0; ss < N_SLICE_SORTED; ss++) {
    setSliceSorted(c.ep, ss);
    const sl = (ss / 24) | 0;
    const isRep = ss % 24 === 0;
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      const out = new Uint8Array(12);
      for (let i = 0; i < 12; i++) out[i] = c.ep[mEp[i]];
      const nss = getSliceSorted(out);
      sliceSortedMove[ss * 18 + m] = nss;
      if (isRep) sliceMove[sl * 18 + m] = (nss / 24) | 0;
    }
  }
  for (let sp = 0; sp < N_SPERM; sp++) {
    for (let m2 = 0; m2 < 10; m2++) {
      spermMoveP2[sp * 10 + m2] = sliceSortedMove[sp * 18 + P2_TO_P1[m2]];
    }
  }

  for (let u = 0; u < N_SLICE_SORTED; u++) {
    setU4E(c.ep, u);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      const out = new Uint8Array(12);
      for (let i = 0; i < 12; i++) out[i] = c.ep[mEp[i]];
      u4eMove[u * 18 + m] = getU4E(out);
    }
  }

  for (let d = 0; d < N_SLICE_SORTED; d++) {
    setD4E(c.ep, d);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVE_CUBIES[m].ep;
      const out = new Uint8Array(12);
      for (let i = 0; i < 12; i++) out[i] = c.ep[mEp[i]];
      d4eMove[d * 18 + m] = getD4E(out);
    }
  }

  // 4. Merge U4E (in G1: 0..1679) + D4E perm (0..23) -> EPerm (0..40319)
  {
    const ep = new Uint8Array(12);
    const u4 = new Uint8Array(4);
    const d4 = new Uint8Array(4);
    for (let u = 0; u < N_U4E_G1; u++) {
      let comb = (u / 24) | 0;
      setPerm4(u4, u % 24, 0);
      // Determine which 4 of 0..7 get u4
      const isU = new Uint8Array(8);
      let k = 4;
      for (let i = 7; i >= 0; i--) {
        const cn = C_NK[i * 13 + k];
        if (k > 0 && comb >= cn) {
          comb -= cn;
          k--;
          isU[i] = 1;
        }
      }
      for (let dp = 0; dp < 24; dp++) {
        setPerm4(d4, dp, 4);
        let ui = 0;
        let di = 0;
        for (let i = 0; i < 8; i++) {
          ep[i] = isU[i] ? u4[ui++] : d4[di++];
        }
        const epIdx = getPerm8(ep);
        mergeUD[u * 24 + dp] = epIdx;
        epermToEcomb[epIdx] = (u / 24) | 0;
      }
    }
  }

  // 5. EComb move P2 & symmetry conjugation
  {
    const ec = identityCubie();
    for (let comb = 0; comb < N_ECOMB; comb++) {
      setU4E(ec.ep, comb * 24);
      // Ensure slice edges stay at 8..11
      for (let i = 8; i < 12; i++) ec.ep[i] = i;
      for (let m2 = 0; m2 < 10; m2++) {
        const res = mulCubie(ec, MOVE_CUBIES[P2_TO_P1[m2]]);
        ecombMoveP2[comb * 10 + m2] = (getU4E(res.ep) / 24) | 0;
      }
      for (let s = 0; s < 16; s++) {
        const res = conjD4h(ec, s);
        // Note: S_F2 swaps U and D edges! So U-edges (0..3) become D-edges (4..7) under S_F2!
        // In that case, the set of slots holding edges 0..3 is the COMPLEMENT of the slots holding 4..7,
        // wait: conjD4h maps ep[i] = sym[c.ep[sym^-1[i]]], so under S_F2, edges 0..3 map to 4..7 AND slots 0..3 map to 4..7,
        // so `getU4E(res.ep)` checks where edges 0..3 are — which IS invariant up to complement? No, S_F2 conjugates U-edges to D-edges!
        // Specifically: on solved cube, edges 0..3 are in slots 0..3; under S_F2, `conjD4h(solved, S_F2)` is STILL solved (edges 0..3 in slots 0..3)!
        // Because `conjD4h(c, S_F2)` conjugates BOTH slots and pieces, the subset {edges 0..3 in slots S} maps to {edges 4..7 in slots S_F2(S)},
        // which means edges 0..3 are in the COMPLEMENT of S_F2(S)! That is ALREADY captured by `getU4E(res.ep) / 24`!
        ecombSymConj[comb * 16 + s] = (getU4E(res.ep) / 24) | 0;
      }
    }
  }

  // 6. CPerm moves (all 18 moves) & symmetry classes
  {
    const cc = identityCubie();
    for (let cp = 0; cp < N_CPERM; cp++) {
      setPerm8(cc.cp, cp);
      for (let m = 0; m < 18; m++) {
        const mCp = MOVE_CUBIES[m].cp;
        const out = new Uint8Array(8);
        for (let i = 0; i < 8; i++) out[i] = cc.cp[mCp[i]];
        cpermMove[cp * 18 + m] = getPerm8(out);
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

  // 7. EPerm moves (10 Phase 2 moves)
  {
    const ep = new Uint8Array(8);
    const out = new Uint8Array(8);
    for (let e = 0; e < N_EPERM; e++) {
      setPerm8(ep, e);
      for (let m2 = 0; m2 < 10; m2++) {
        const mEp = MOVE_CUBIES[P2_TO_P1[m2]].ep;
        for (let i = 0; i < 8; i++) out[i] = ep[mEp[i]];
        epermMoveP2[e * 10 + m2] = getPerm8(out);
      }
    }
  }

  // 8. Build Phase 1 pruning tables (BFS)
  // SliceTwistPrun (495 * 2187)
  sliceTwistPrun.fill(255);
  sliceTwistPrun[0] = 0;
  {
    let done = 1;
    let depth = 0;
    const total = N_SLICE * N_TWIST;
    let _it=0; while (done < total && ++_it < 25) { console.log("depth", depth, "done", done, "/", total);
      for (let sl = 0; sl < N_SLICE; sl++) {
        const slBase = sl * N_TWIST;
        const slM = sl * 18;
        for (let tw = 0; tw < N_TWIST; tw++) {
          if (sliceTwistPrun[slBase + tw] !== depth) continue;
          const twM = tw * 18;
          for (let m = 0; m < 18; m++) {
            const idx = sliceMove[slM + m] * N_TWIST + twistMove[twM + m];
            if (sliceTwistPrun[idx] === 255) {
              sliceTwistPrun[idx] = depth + 1;
              done++;
            }
          }
        }
      }
      depth++;
    }
  }

  // SliceFlipPrun (495 * 2048)
  sliceFlipPrun.fill(255);
  sliceFlipPrun[0] = 0;
  {
    let done = 1;
    let depth = 0;
    const total = N_SLICE * N_FLIP;
    let _it=0; while (done < total && ++_it < 25) { console.log("depth", depth, "done", done, "/", total);
      for (let sl = 0; sl < N_SLICE; sl++) {
        const slBase = sl * N_FLIP;
        const slM = sl * 18;
        for (let fl = 0; fl < N_FLIP; fl++) {
          if (sliceFlipPrun[slBase + fl] !== depth) continue;
          const flM = fl * 18;
          for (let m = 0; m < 18; m++) {
            const idx = sliceMove[slM + m] * N_FLIP + flipMove[flM + m];
            if (sliceFlipPrun[idx] === 255) {
              sliceFlipPrun[idx] = depth + 1;
              done++;
            }
          }
        }
      }
      depth++;
    }
  }

  // TwistFlipPrun (N_FLIP_SYM * N_TWIST)
  // Precompute self-symmetries of each flip class rep so BFS propagates to all equivalent twists
  twistFlipPrun = new Uint8Array(N_FLIP_SYM * N_TWIST);
  twistFlipPrun.fill(255);
  twistFlipPrun[0] = 0;
  {
    // For each flip class rep, record mask of symmetries s where conj(rep, s) === rep
    const flipSelfSym = new Uint16Array(N_FLIP_SYM);
    const fc = identityCubie();
    for (let cls = 0; cls < N_FLIP_SYM; cls++) {
      setFlip(fc, flipClassRep[cls]);
      let mask = 0;
      for (let s = 0; s < 16; s++) {
        if (getFlip(conjD4h(fc, s)) === flipClassRep[cls]) mask |= 1 << s;
      }
      flipSelfSym[cls] = mask;
    }
    let done = 1;
    let depth = 0;
    const total = N_FLIP_SYM * N_TWIST;
    let _it=0; while (done < total && ++_it < 25) { console.log("depth", depth, "done", done, "/", total);
      for (let cls = 0; cls < N_FLIP_SYM; cls++) {
        const fl = flipClassRep[cls];
        const flM = fl * 18;
        const base = cls * N_TWIST;
        for (let tw = 0; tw < N_TWIST; tw++) {
          if (twistFlipPrun[base + tw] !== depth) continue;
          const twM = tw * 18;
          for (let m = 0; m < 18; m++) {
            const nfl = flipMove[flM + m];
            const ntw = twistMove[twM + m];
            const ncls = flipSymClass[nfl];
            const nsym = flipSymIdx[nfl];
            const ctw = twistSymConj[ntw * 16 + nsym];
            const nbase = ncls * N_TWIST;
            if (twistFlipPrun[nbase + ctw] === 255) {
              twistFlipPrun[nbase + ctw] = depth + 1;
              done++;
              let smask = flipSelfSym[ncls];
              if (smask !== 1) {
                for (let s = 1; s < 16; s++) {
                  if (smask & (1 << s)) {
                    const stw = twistSymConj[ctw * 16 + s];
                    if (twistFlipPrun[nbase + stw] === 255) {
                      twistFlipPrun[nbase + stw] = depth + 1;
                      done++;
                    }
                  }
                }
              }
            }
          }
        }
      }
      depth++;
    }
  }

  // 9. Build Phase 2 pruning tables (BFS)
  // CPermSlicePrun (40320 * 24)
  cpermSlicePrun.fill(255);
  cpermSlicePrun[0] = 0;
  {
    let done = 1;
    let depth = 0;
    const total = N_CPERM * N_SPERM;
    // Note: only half of (CPerm, SPerm) are reachable? No! CPerm parity must match EPerm parity,
    // while SPerm parity can be odd/even independently (it's balanced by EPerm!).
    // So ALL 40320 * 24 = 967,680 states of (CPerm, SPerm) are reachable? Wait:
    // Every G1 move: U/D (4-cycle corners = odd, 4-cycle UD-edges = odd, slice = even),
    // R2/L2/F2/B2 (two 2-cycles corners = even, two 2-cycles UD-edges = even, two 2-cycles slice = even)!
    // Wait: SPerm in G1 is generated by R2, L2, F2, B2 ONLY!
    // Each of R2, L2, F2, B2 swaps two opposite slice edges (an ODD permutation on the 4 slice edges? Wait: R2 swaps FR<->BR (one 2-cycle = ODD!))
    // Wait: R2 swaps (URF,DRB) and (UBR,DFR) = EVEN on corners, swaps (FR,BR) = ODD on slice edges, and swaps (UR,DR) = ODD on UD edges!
    // So ALL 24 slice permutations AND all 40320 corner permutations are reachable independently!
    let _it=0; while (done < total && ++_it < 25) { console.log("depth", depth, "done", done, "/", total);
      let added = 0;
      for (let cp = 0; cp < N_CPERM; cp++) {
        const cpBase = cp * N_SPERM;
        const cpM = cp * 18;
        for (let sp = 0; sp < N_SPERM; sp++) {
          if (cpermSlicePrun[cpBase + sp] !== depth) continue;
          const spM = sp * 10;
          for (let m2 = 0; m2 < 10; m2++) {
            const idx = cpermMove[cpM + P2_TO_P1[m2]] * N_SPERM + spermMoveP2[spM + m2];
            if (cpermSlicePrun[idx] === 255) {
              cpermSlicePrun[idx] = depth + 1;
              added++;
            }
          }
        }
      }
      if (added === 0) break;
      done += added;
      depth++;
    }
  }

  // EPermSlicePrun (40320 * 24)
  epermSlicePrun.fill(255);
  epermSlicePrun[0] = 0;
  {
    let done = 1;
    let depth = 0;
    const total = N_EPERM * N_SPERM;
    let _it=0; while (done < total && ++_it < 25) { console.log("depth", depth, "done", done, "/", total);
      let added = 0;
      for (let ep = 0; ep < N_EPERM; ep++) {
        const epBase = ep * N_SPERM;
        const epM = ep * 10;
        for (let sp = 0; sp < N_SPERM; sp++) {
          if (epermSlicePrun[epBase + sp] !== depth) continue;
          const spM = sp * 10;
          for (let m2 = 0; m2 < 10; m2++) {
            const idx = epermMoveP2[epM + m2] * N_SPERM + spermMoveP2[spM + m2];
            if (epermSlicePrun[idx] === 255) {
              epermSlicePrun[idx] = depth + 1;
              added++;
            }
          }
        }
      }
      if (added === 0) break;
      done += added;
      depth++;
    }
  }

  // CPermECombPrun (N_CPERM_SYM * 70)
  cpermEcombPrun = new Uint8Array(N_CPERM_SYM * N_ECOMB);
  cpermEcombPrun.fill(255);
  cpermEcombPrun[0] = 0;
  {
    const cpermSelfSym = new Uint16Array(N_CPERM_SYM);
    const cc = identityCubie();
    for (let cls = 0; cls < N_CPERM_SYM; cls++) {
      setPerm8(cc.cp, cpermClassRep[cls]);
      let mask = 0;
      for (let s = 0; s < 16; s++) {
        if (getPerm8(conjD4h(cc, s).cp) === cpermClassRep[cls]) mask |= 1 << s;
      }
      cpermSelfSym[cls] = mask;
    }
    let depth = 0;
    for (;;) {
      let added = 0;
      for (let cls = 0; cls < N_CPERM_SYM; cls++) {
        const cp = cpermClassRep[cls];
        const cpM = cp * 18;
        const base = cls * N_ECOMB;
        for (let ec = 0; ec < N_ECOMB; ec++) {
          if (cpermEcombPrun[base + ec] !== depth) continue;
          const ecM = ec * 10;
          for (let m2 = 0; m2 < 10; m2++) {
            const ncp = cpermMove[cpM + P2_TO_P1[m2]];
            const nec = ecombMoveP2[ecM + m2];
            const ncls = cpermSymClass[ncp];
            const nsym = cpermSymIdx[ncp];
            const cec = ecombSymConj[nec * 16 + nsym];
            const nbase = ncls * N_ECOMB;
            if (cpermEcombPrun[nbase + cec] === 255) {
              cpermEcombPrun[nbase + cec] = depth + 1;
              added++;
              const smask = cpermSelfSym[ncls];
              if (smask !== 1) {
                for (let s = 1; s < 16; s++) {
                  if (smask & (1 << s)) {
                    const sec = ecombSymConj[cec * 16 + s];
                    if (cpermEcombPrun[nbase + sec] === 255) {
                      cpermEcombPrun[nbase + sec] = depth + 1;
                      added++;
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
// 5. Two-Phase 6-Axis Search (Deterministic, Node-Budgeted)
// ---------------------------------------------------------------------------

// Allowed next moves given lastFace (0..5, or 6 for none):
// Forbid same face and opposite face in reverse order (D->U, L->R, B->F).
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
  axis: number; // 0, 1, 2
  inv: boolean; // false = forward, true = inverse
  twist: number;
  flip: number;
  sliceSorted: number;
  slice: number;
  u4e: number;
  d4e: number;
  cperm: number;
}

function makeView(c: Cubie, axis: number, inv: boolean): ViewState {
  const vc = conjugateAxis(inv ? invCubie(c) : c, axis);
  const ss = getSliceSorted(vc.ep);
  return {
    axis,
    inv,
    twist: getTwist(vc),
    flip: getFlip(vc),
    sliceSorted: ss,
    slice: (ss / 24) | 0,
    u4e: getU4E(vc.ep),
    d4e: getD4E(vc.ep),
    cperm: getPerm8(vc.cp),
  };
}

function unmapSolution(moves: readonly number[], axis: number, inv: boolean): number[] {
  let mapped = moves.slice();
  // Un-conjugate axis: if view was conj(c, axis) = S^-axis * c * S^axis,
  // and `mapped` solves conj(c, axis), i.e., S^-axis * c * S^axis * M = I,
  // then c * (S^axis * M * S^-axis) = I.
  // S * M * S^-1 corresponds to moveURF3Inv (since S^-1 * M * S is moveURF3)!
  // Let's verify: for axis=1, we conjugated by S^-1 * c * S (which sends move m to moveURF3[m]).
  // So un-conjugating applies moveURF3Inv once for axis=1, and moveURF3 once for axis=2.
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
      const nsp = spermMoveP2[spM + m2];
      if (cpermSlicePrun[ncp * N_SPERM + nsp] > rem) continue;
      const nep = epermMoveP2[epM + m2];
      if (epermSlicePrun[nep * N_SPERM + nsp] > rem) continue;
      if (rem > 0) {
        const nec = epermToEcomb[nep];
        const h3 = cpermEcombPrun[cpermSymClass[ncp] * N_ECOMB + ecombSymConj[nec * 16 + cpermSymIdx[ncp]]];
        if (h3 > rem) continue;
      }
      p2Moves[p2TargetDepth - depth] = m2;
      if (searchP2(ncp, nep, nsp, rem, (P2_TO_P1[m2] / 3) | 0, d1)) return true;
      if (sliceNodes > sliceLimit) return false;
    }
    return false;
  }

  let p2TargetDepth = 0;

  function enterP2(d1: number, lastFace: number): void {
    // Replay d1 moves on cperm, sliceSorted, u4e, d4e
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
    const sp = ss; // slice is 0, so ss in 0..23
    const h1 = cpermSlicePrun[cp * N_SPERM + sp];
    const h2 = epermSlicePrun[ep * N_SPERM + sp];
    const ec = epermToEcomb[ep];
    const h3 = cpermEcombPrun[cpermSymClass[cp] * N_ECOMB + ecombSymConj[ec * 16 + cpermSymIdx[cp]]];
    const h = h1 > h2 ? (h1 > h3 ? h1 : h3) : (h2 > h3 ? h2 : h3);

    const maxD2 = bestLen - 1 - d1;
    if (h > maxD2) return;

    // Limit max Phase 2 depth slightly when searching deep to avoid blowing budget on huge P2
    const capD2 = maxD2 < 12 ? maxD2 : 12;
    for (let d2 = h; d2 <= capD2; d2++) {
      if (d1 + d2 >= bestLen) break;
      p2TargetDepth = d2;
      if (searchP2(cp, ep, sp, d2, lastFace, d1)) return;
      if (sliceNodes > sliceLimit) return;
    }
  }

  function searchP1(tw: number, fl: number, sl: number, depth: number, lastFace: number, d1: number): void {
    if (depth === 0) {
      if (tw === 0 && fl === 0 && sl === 0) {
        enterP2(d1, lastFace);
      }
      return;
    }
    sliceNodes++;
    totalNodes++;
    if (sliceNodes > sliceLimit) return;

    const moves = P1_NEXT_MOVES[lastFace];
    const twM = tw * 18;
    const flM = fl * 18;
    const slM = sl * 18;
    const rem = depth - 1;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      // Do not end Phase 1 on a Phase 2 move (otherwise it's already covered at d1-1)
      if (rem === 0 && IS_P2_MOVE[m]) continue;

      const nsl = sliceMove[slM + m];
      const ntw = twistMove[twM + m];
      if (sliceTwistPrun[nsl * N_TWIST + ntw] > rem) continue;
      const nfl = flipMove[flM + m];
      if (sliceFlipPrun[nsl * N_FLIP + nfl] > rem) continue;
      if (rem > 0) {
        const htf = twistFlipPrun[flipSymClass[nfl] * N_TWIST + twistSymConj[ntw * 16 + flipSymIdx[nfl]]];
        if (htf > rem) continue;
      }

      p1Moves[d1 - depth] = m;
      searchP1(ntw, nfl, nsl, rem, (m / 3) | 0, d1);
      if (sliceNodes > sliceLimit || d1 >= bestLen) return;
    }
  }

  // Iterative deepening on d1 across all 6 views, with fair per-view node slices!
  const perDepthBase = Math.max(10_000, Math.floor(totalNodeBudget / 24));
  for (let d1 = 0; d1 <= 12 && d1 < bestLen; d1++) {
    if (bestSol !== null && totalNodes >= totalNodeBudget) break;
    // Allow each view a fair slice at this depth d1
    const viewBudget = bestSol === null ? perDepthBase * 4 : Math.max(20_000, Math.floor((totalNodeBudget - totalNodes) / 6));
    for (let v = 0; v < 6; v++) {
      if (d1 >= bestLen) break;
      if (bestSol !== null && totalNodes >= totalNodeBudget) break;
      activeView = views[v];
      const h1 = sliceTwistPrun[activeView.slice * N_TWIST + activeView.twist];
      const h2 = sliceFlipPrun[activeView.slice * N_FLIP + activeView.flip];
      const h3 = twistFlipPrun[
        flipSymClass[activeView.flip] * N_TWIST + twistSymConj[activeView.twist * 16 + flipSymIdx[activeView.flip]]
      ];
      const h = h1 > h2 ? (h1 > h3 ? h1 : h3) : (h2 > h3 ? h2 : h3);
      if (h > d1) continue;

      sliceNodes = 0;
      // Cap each (d1, view) so we always get to visit all 6 views across depths 0..10
      const remaining = totalNodeBudget - totalNodes;
      sliceLimit = bestSol === null ? 2_000_000 : Math.min(viewBudget, Math.max(1, Math.floor(remaining / (6 - v))));
      if (d1 <= 9 && bestSol !== null) {
        // Give smaller d1 generous cap so we finish them completely if cheap
        sliceLimit = Math.min(sliceLimit, Math.floor(totalNodeBudget / 6));
      }
      searchP1(activeView.twist, activeView.flip, activeView.slice, d1, 6, d1);
    }
  }

  if (bestSol === null) {
    // Emergency fallback with higher budget if somehow no solution was found
    for (let d1 = 0; d1 <= 14 && bestSol === null; d1++) {
      for (let v = 0; v < 6 && bestSol === null; v++) {
        activeView = views[v];
        sliceNodes = 0;
        sliceLimit = 5_000_000;
        searchP1(activeView.twist, activeView.flip, activeView.slice, d1, 6, d1);
      }
    }
  }

  return bestSol ?? [];
}

// ---------------------------------------------------------------------------
// 6. Entry Point
// ---------------------------------------------------------------------------

console.time("init"); initTables(); console.timeEnd("init"); process.exit(0);

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET_PER_CUBE = 1_500_000;

for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  const sol = solveCube(cube, NODE_BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), sol.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
