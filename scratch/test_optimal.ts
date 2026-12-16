// Benchmark 3-Axis Optimal IDA* using our exact (0..9 / >=10) FlipSlice x Twist table on practice set!
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Minimal self-contained cube + FlipSlice x Twist + 3-Axis Optimal IDA*
const FACES = 'URFDLB';
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) MOVE_NAMES.push(FACES[f], FACES[f] + '2', FACES[f] + "'");
const fIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie { cp: Uint8Array; co: Uint8Array; ep: Uint8Array; eo: Uint8Array; }
function idC(): Cubie { return { cp: new Uint8Array([0,1,2,3,4,5,6,7]), co: new Uint8Array(8), ep: new Uint8Array([0,1,2,3,4,5,6,7,8,9,10,11]), eo: new Uint8Array(12) }; }
function mulC(a: Cubie, b: Cubie): Cubie {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) { const f = b.cp[i]; cp[i] = a.cp[f]; co[i] = (a.co[f] + b.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = b.ep[i]; ep[i] = a.ep[f]; eo[i] = (a.eo[f] + b.eo[i]) & 1; }
  return { cp, co, ep, eo };
}
function invC(c: Cubie): Cubie {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}
function eqC(a: Cubie, b: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}
function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

const BASIC: Cubie[] = [
  { cp: new Uint8Array([3,0,1,2,4,5,6,7]), co: new Uint8Array(8), ep: new Uint8Array([3,0,1,2,4,5,6,7,8,9,10,11]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([4,1,2,0,7,5,6,3]), co: new Uint8Array([2,0,0,1,1,0,0,2]), ep: new Uint8Array([8,1,2,3,11,5,6,7,4,9,10,0]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([1,5,2,3,0,4,6,7]), co: new Uint8Array([1,2,0,0,2,1,0,0]), ep: new Uint8Array([0,9,2,3,4,8,6,7,1,5,10,11]), eo: new Uint8Array([0,1,0,0,0,1,0,0,1,1,0,0]) },
  { cp: new Uint8Array([0,1,2,3,5,6,7,4]), co: new Uint8Array(8), ep: new Uint8Array([0,1,2,3,5,6,7,4,8,9,10,11]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([0,2,6,3,4,1,5,7]), co: new Uint8Array([0,1,2,0,0,2,1,0]), ep: new Uint8Array([0,1,10,3,4,5,9,7,8,2,6,11]), eo: new Uint8Array(12) },
  { cp: new Uint8Array([0,1,3,7,4,5,2,6]), co: new Uint8Array([0,0,1,2,0,0,2,1]), ep: new Uint8Array([0,1,2,11,4,5,6,10,8,9,3,7]), eo: new Uint8Array([0,0,0,1,0,0,0,1,0,0,1,1]) },
];
const MOVES: Cubie[] = [];
for (let f = 0; f < 6; f++) { const m1 = BASIC[f], m2 = mulC(m1, m1), m3 = mulC(m2, m1); MOVES.push(m1, m2, m3); }

function fromFacelets(s: string): Cubie {
  const c = idC();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const c0 = s[CORNER_FACELET[i][ori]], c1 = s[CORNER_FACELET[i][(ori+1)%3]], c2 = s[CORNER_FACELET[i][(ori+2)%3]];
    c.cp[i] = CORNER_COLOR.findIndex(cc => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex(ec => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex(ec => ec[0] === b && ec[1] === a); o = 1; }
    c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// URF3 rotation
const rotFace: Record<string, string> = { U: 'R', R: 'F', F: 'U', D: 'L', L: 'B', B: 'D' };
const invRotFace: Record<string, string> = { R: 'U', F: 'R', U: 'F', L: 'D', B: 'L', D: 'B' };
const symURF3 = (() => {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let to = 0; to < 8; to++) {
    const colTo = CORNER_COLOR[to];
    const pre = [invRotFace[colTo[0]], invRotFace[colTo[1]], invRotFace[colTo[2]]];
    for (let k = 0; k < 3; k++) if (pre[k] === 'U' || pre[k] === 'D') {
      cp[to] = CORNER_COLOR.findIndex(cc => cc[0] === pre[k] && cc[1] === pre[(k+1)%3] && cc[2] === pre[(k+2)%3]);
      co[to] = k; break;
    }
  }
  for (let to = 0; to < 12; to++) {
    const colTo = EDGE_COLOR[to];
    const p0 = invRotFace[colTo[0]], p1 = invRotFace[colTo[1]];
    let from = EDGE_COLOR.findIndex(ec => ec[0] === p0 && ec[1] === p1), o = 0;
    if (from < 0) { from = EDGE_COLOR.findIndex(ec => ec[0] === p1 && ec[1] === p0); o = 1; }
    ep[to] = from; eo[to] = o;
  }
  return { cp, co, ep, eo };
})();
const symURF3Inv = invC(symURF3);
const moveURF3 = new Uint8Array(18), moveURF3Inv = new Uint8Array(18);
for (let f = 0; f < 6; f++) {
  const nf = FACES.indexOf(rotFace[FACES[f]]), pf = FACES.indexOf(invRotFace[FACES[f]]);
  for (let p = 0; p < 3; p++) { moveURF3[f*3+p] = nf*3+p; moveURF3Inv[f*3+p] = pf*3+p; }
}
function conjAxis(c: Cubie, axis: number): Cubie {
  if (axis === 0) return c;
  if (axis === 1) return mulC(mulC(symURF3Inv, c), symURF3);
  return mulC(mulC(symURF3, c), symURF3Inv);
}

// D4h
const S_F2: Cubie = { cp: new Uint8Array([5,4,7,6,1,0,3,2]), co: new Uint8Array(8), ep: new Uint8Array([6,5,4,7,2,1,0,3,9,8,11,10]), eo: new Uint8Array(12) };
const S_U4: Cubie = { cp: new Uint8Array([3,0,1,2,7,4,5,6]), co: new Uint8Array(8), ep: new Uint8Array([3,0,1,2,7,4,5,6,11,8,9,10]), eo: new Uint8Array([0,0,0,0,0,0,0,0,1,1,1,1]) };
const LR2_CP = new Uint8Array([1,0,3,2,5,4,7,6]), LR2_EP = new Uint8Array([2,1,0,3,6,5,4,7,9,8,11,10]);
const SYM_P: Cubie[] = [], SYM_PI: Cubie[] = [];
{ let cf2 = idC(); for (let f2 = 0; f2 < 2; f2++) { let cu4 = cf2; for (let u4 = 0; u4 < 4; u4++) { SYM_P.push(cu4); SYM_PI.push(invC(cu4)); cu4 = mulC(cu4, S_U4); } cf2 = mulC(cf2, S_F2); } }
function conjD4h(c: Cubie, s: number): Cubie {
  const p = s >> 1;
  let r = mulC(mulC(SYM_PI[p], c), SYM_P[p]);
  if (s & 1) {
    const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
    for (let i = 0; i < 8; i++) { const src = LR2_CP[i]; cp[i] = LR2_CP[r.cp[src]]; co[i] = (3 - r.co[src]) % 3; }
    for (let i = 0; i < 12; i++) { const src = LR2_EP[i]; ep[i] = LR2_EP[r.ep[src]]; eo[i] = r.eo[src]; }
    r = { cp, co, ep, eo };
  }
  return r;
}
const SYM_MOVE = new Uint8Array(16 * 18), SYM_INV = new Uint8Array(16), SYM_MULT = new Uint8Array(16 * 16);
for (let s = 0; s < 16; s++) for (let m = 0; m < 18; m++) {
  const cm = conjD4h(MOVES[m], s);
  for (let m2 = 0; m2 < 18; m2++) if (eqC(cm, MOVES[m2])) { SYM_MOVE[s*18+m] = m2; break; }
}
{
  let probe = idC(); for (const m of [0,3,6,1,10,14]) probe = mulC(probe, MOVES[m]);
  const imgs = Array.from({length: 16}, (_, s) => conjD4h(probe, s));
  for (let s1 = 0; s1 < 16; s1++) {
    for (let s2 = 0; s2 < 16; s2++) {
      const c12 = conjD4h(imgs[s1], s2);
      for (let t = 0; t < 16; t++) if (eqC(c12, imgs[t])) { SYM_MULT[s1*16+s2] = t; break; }
    }
    for (let t = 0; t < 16; t++) if (SYM_MULT[s1*16+t] === 0) { SYM_INV[s1] = t; break; }
  }
}

const C_NK = new Int32Array(13 * 13);
for (let n = 0; n <= 12; n++) { C_NK[n*13] = 1; for (let k = 1; k <= n; k++) C_NK[n*13+k] = C_NK[(n-1)*13+k-1] + C_NK[(n-1)*13+k]; }
function getTwist(c: Cubie): number { let r = 0; for (let i = 0; i < 7; i++) r = r * 3 + c.co[i]; return r; }
function setTwist(c: Cubie, t: number): void { let p = 0; for (let i = 6; i >= 0; i--) { const v = t % 3; c.co[i] = v; p += v; t = (t / 3) | 0; } c.co[7] = (3 - (p % 3)) % 3; }
function getFlip(c: Cubie): number { let r = 0; for (let i = 0; i < 11; i++) r = (r << 1) | c.eo[i]; return r; }
function setFlip(c: Cubie, f: number): void { let p = 0; for (let i = 10; i >= 0; i--) { const v = f & 1; c.eo[i] = v; p ^= v; f >>= 1; } c.eo[11] = p; }
function getSlice(ep: Uint8Array): number { let comb = 0, k = 0; for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; comb += C_NK[i*13+k]; } return 494 - comb; }
function setSlice(ep: Uint8Array, sl: number): void { let comb = 494 - sl, k = 4, u = 0, s = 8; for (let i = 11; i >= 0; i--) { const cn = C_NK[i*13+k]; if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = s++; } else ep[i] = u++; } }

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FS_RAW = N_FLIP * N_SLICE;
const twistMove = new Uint16Array(N_TWIST * 18);
const twistConj = new Uint16Array(N_TWIST * 16);
const flipMove = new Uint16Array(N_FLIP * 18);
const sliceMove = new Uint16Array(N_SLICE * 18);

const t0 = performance.now();
{
  const c = idC(), tmpEp = new Uint8Array(12);
  for (let t = 0; t < N_TWIST; t++) {
    setTwist(c, t);
    for (let m = 0; m < 18; m++) twistMove[t*18+m] = getTwist(mulC(c, MOVES[m]));
    for (let s = 0; s < 16; s++) twistConj[t*16+s] = getTwist(conjD4h(c, s));
  }
  c.co.fill(0);
  for (let fl = 0; fl < N_FLIP; fl++) {
    setFlip(c, fl);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVES[m].ep, mEo = MOVES[m].eo;
      let r = 0; for (let i = 0; i < 11; i++) r = (r << 1) | ((c.eo[mEp[i]] + mEo[i]) & 1);
      flipMove[fl*18+m] = r;
    }
  }
  c.eo.fill(0);
  for (let sl = 0; sl < N_SLICE; sl++) {
    setSlice(c.ep, sl);
    for (let m = 0; m < 18; m++) {
      const mEp = MOVES[m].ep;
      for (let i = 0; i < 12; i++) tmpEp[i] = c.ep[mEp[i]];
      sliceMove[sl*18+m] = getSlice(tmpEp);
    }
  }
}

const fsRawToSym = new Uint32Array(N_FS_RAW);
let N_FS = 0;
let fsMoveCls: Uint16Array, fsMoveSym: Uint8Array, fsSelfSym: Uint16Array, fsTwistPrun: Uint8Array;
{
  const flipPermSym = new Uint16Array(N_FLIP * 16), sliceSymConj = new Uint16Array(N_SLICE * 16), sliceEoMask = new Uint16Array(N_SLICE * 16);
  const cc = idC();
  for (let fl = 0; fl < N_FLIP; fl++) { setFlip(cc, fl); for (let s = 0; s < 16; s++) flipPermSym[fl*16+s] = getFlip(conjD4h(cc, s)); }
  cc.eo.fill(0);
  for (let sl = 0; sl < N_SLICE; sl++) { setSlice(cc.ep, sl); for (let s = 0; s < 16; s++) { const r = conjD4h(cc, s); sliceSymConj[sl*16+s] = getSlice(r.ep); sliceEoMask[sl*16+s] = getFlip(r); } }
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
        const nraw = (flipPermSym[fl16+s] ^ sliceEoMask[sl16+s]) * N_SLICE + sliceSymConj[sl16+s];
        if (nraw === raw) smask |= 1 << s;
        if (fsRawToSym[nraw] === 0xffffffff) fsRawToSym[nraw] = (cls << 4) | SYM_INV[s];
      }
      selfSyms.push(smask);
    }
  }
  N_FS = reps.length;
  fsSelfSym = new Uint16Array(selfSyms);
  fsMoveCls = new Uint16Array(N_FS * 18);
  fsMoveSym = new Uint8Array(N_FS * 18);
  for (let cls = 0; cls < N_FS; cls++) {
    const raw = reps[cls], fl = (raw / N_SLICE) | 0, sl = raw - fl * N_SLICE;
    for (let m = 0; m < 18; m++) {
      const fsm = fsRawToSym[flipMove[fl*18+m] * N_SLICE + sliceMove[sl*18+m]];
      fsMoveCls[cls*18+m] = fsm >>> 4;
      fsMoveSym[cls*18+m] = fsm & 15;
    }
  }
  const TOTAL = N_FS * N_TWIST;
  fsTwistPrun = new Uint8Array((TOTAL + 1) >>> 1);
  fsTwistPrun.fill(0xaa);
  fsTwistPrun[0] = 0xa0;
  let curQ = new Int32Array(900_000), nextQ = new Int32Array(900_000), curLen = 1;
  curQ[0] = 0;
  for (let depth = 0; depth <= 6; depth++) {
    const nextD = depth + 1; let nextLen = 0; const rec = depth <= 5;
    for (let qi = 0; qi < curLen; qi++) {
      const idx = curQ[qi], cls = (idx / N_TWIST) | 0, tw = idx - cls * N_TWIST;
      const cls18 = cls * 18, tw18 = tw * 18;
      for (let m = 0; m < 18; m++) {
        const ncls = fsMoveCls[cls18+m], nsym = fsMoveSym[cls18+m];
        const ntw = twistConj[twistMove[tw18+m]*16 + nsym];
        const nidx = ncls * N_TWIST + ntw, b = nidx >>> 1, sh = (nidx & 1) << 2;
        if (((fsTwistPrun[b] >>> sh) & 15) === 10) {
          fsTwistPrun[b] = (fsTwistPrun[b] & ~(15 << sh)) | (nextD << sh);
          if (rec) nextQ[nextLen++] = nidx;
          const smask = fsSelfSym[ncls];
          if (smask !== 1) {
            const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
            for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
              const sidx = nbase + twistConj[ntw16+s], sb = sidx >>> 1, ssh = (sidx & 1) << 2;
              if (((fsTwistPrun[sb] >>> ssh) & 15) === 10) {
                fsTwistPrun[sb] = (fsTwistPrun[sb] & ~(15 << ssh)) | (nextD << ssh);
                if (rec) nextQ[nextLen++] = sidx;
              }
            }
          }
        }
      }
    }
    if (rec) { const t = curQ; curQ = nextQ; nextQ = t; curLen = nextLen; }
  }
  for (let depth = 7; depth <= 8; depth++) {
    const nextD = depth + 1;
    for (let cls = 0; cls < N_FS; cls++) {
      const base = cls * N_TWIST, cls18 = cls * 18;
      for (let tw = 0; tw < N_TWIST; tw++) {
        const idx = base + tw;
        if (((fsTwistPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15) !== depth) continue;
        const tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const ncls = fsMoveCls[cls18+m], nsym = fsMoveSym[cls18+m];
          const ntw = twistConj[twistMove[tw18+m]*16 + nsym];
          const nidx = ncls * N_TWIST + ntw, b = nidx >>> 1, sh = (nidx & 1) << 2;
          if (((fsTwistPrun[b] >>> sh) & 15) === 10) {
            fsTwistPrun[b] = (fsTwistPrun[b] & ~(15 << sh)) | (nextD << sh);
            const smask = fsSelfSym[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + twistConj[ntw16+s], sb = sidx >>> 1, ssh = (sidx & 1) << 2;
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
console.log(`fsTwistPrun built in ${(performance.now() - t0).toFixed(1)} ms`);

// Precompute SYM_MOVE for axis 1 and axis 2 combined!
// Axis 0: m0 = m, Axis 1: m1 = moveURF3[m], Axis 2: m2 = moveURF3Inv[m].
const SYM_MOVE_A1 = new Uint8Array(16 * 18);
const SYM_MOVE_A2 = new Uint8Array(16 * 18);
for (let s = 0; s < 16; s++) for (let m = 0; m < 18; m++) {
  SYM_MOVE_A1[s*18+m] = SYM_MOVE[s*18 + moveURF3[m]];
  SYM_MOVE_A2[s*18+m] = SYM_MOVE[s*18 + moveURF3Inv[m]];
}
const NEXT_MOVES: number[][] = [];
for (let lf = 0; lf <= 6; lf++) {
  const arr: number[] = [];
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (lf < 6 && (f === lf || (lf >= 3 && f === lf - 3))) continue;
    arr.push(m);
  }
  NEXT_MOVES.push(arr);
}

function getP1(cls: number, ctw: number): number {
  const idx = cls * N_TWIST + ctw;
  return (fsTwistPrun[idx >>> 1] >>> ((idx & 1) << 2)) & 15;
}

function optimalIDA(cube: Cubie, maxDepth: number, nodeLimit: number): { sol: number[] | null; nodes: number } {
  const c0 = conjAxis(cube, 0), c1 = conjAxis(cube, 1), c2 = conjAxis(cube, 2);
  const f0 = fsRawToSym[getFlip(c0)*N_SLICE + getSlice(c0.ep)];
  const f1 = fsRawToSym[getFlip(c1)*N_SLICE + getSlice(c1.ep)];
  const f2 = fsRawToSym[getFlip(c2)*N_SLICE + getSlice(c2.ep)];
  const cls0 = f0 >>> 4, sym0 = f0 & 15, tw0 = getTwist(c0);
  const cls1 = f1 >>> 4, sym1 = f1 & 15, tw1 = getTwist(c1);
  const cls2 = f2 >>> 4, sym2 = f2 & 15, tw2 = getTwist(c2);

  const path = new Int32Array(25);
  let nodes = 0;
  let found: number[] | null = null;
  let curDepth = 0;

  function dfs(
    c0: number, s0: number, t0: number,
    c1: number, s1: number, t1: number,
    c2: number, s2: number, t2: number,
    rem: number, lf: number
  ): boolean {
    if (rem === 0) {
      if (c0 === 0 && t0 === 0 && c1 === 0 && t1 === 0 && c2 === 0 && t2 === 0) {
        // Verify full cube solved (G1 in all 3 axes means all orientations=0 and all 3 slices=0 -> only 2-gen corner/edge parity/perm left, usually solved!)
        let cur = cube;
        const cand: number[] = [];
        for (let i = 0; i < curDepth; i++) { cand.push(path[i]); cur = mulC(cur, MOVES[path[i]]); }
        if (isSolved(cur)) { found = cand; return true; }
      }
      return false;
    }
    nodes++;
    if (nodes > nodeLimit) return false;
    const moves = NEXT_MOVES[lf];
    const r1 = rem - 1;
    const c0_18 = c0*18, s0_18 = s0*18, s0_16 = s0*16, t0_18 = t0*18;
    const c1_18 = c1*18, s1_18 = s1*18, s1_16 = s1*16, t1_18 = t1*18;
    const c2_18 = c2*18, s2_18 = s2*18, s2_16 = s2*16, t2_18 = t2*18;

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      // Axis 0
      const mc0 = SYM_MOVE[s0_18 + m];
      const nc0 = fsMoveCls[c0_18 + mc0];
      const nt0 = twistMove[t0_18 + m];
      if (r1 === 0) {
        if (nc0 !== 0 || nt0 !== 0) continue;
      }
      const ns0 = SYM_MULT[s0_16 + fsMoveSym[c0_18 + mc0]];
      if (r1 < 10 && getP1(nc0, twistConj[nt0*16 + ns0]) > r1) continue;

      // Axis 1
      const m1 = moveURF3[m];
      const mc1 = SYM_MOVE_A1[s1_18 + m];
      const nc1 = fsMoveCls[c1_18 + mc1];
      const nt1 = twistMove[t1_18 + m1];
      if (r1 === 0) {
        if (nc1 !== 0 || nt1 !== 0) continue;
      }
      const ns1 = SYM_MULT[s1_16 + fsMoveSym[c1_18 + mc1]];
      if (r1 < 10 && getP1(nc1, twistConj[nt1*16 + ns1]) > r1) continue;

      // Axis 2
      const m2 = moveURF3Inv[m];
      const mc2 = SYM_MOVE_A2[s2_18 + m];
      const nc2 = fsMoveCls[c2_18 + mc2];
      const nt2 = twistMove[t2_18 + m2];
      if (r1 === 0) {
        if (nc2 !== 0 || nt2 !== 0) continue;
      }
      const ns2 = SYM_MULT[s2_16 + fsMoveSym[c2_18 + mc2]];
      if (r1 < 10 && getP1(nc2, twistConj[nt2*16 + ns2]) > r1) continue;

      path[curDepth - rem] = m;
      if (dfs(nc0, ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, r1, (m / 3) | 0)) return true;
      if (nodes > nodeLimit) return false;
    }
    return false;
  }

  const hStart = Math.max(
    getP1(cls0, twistConj[tw0*16+sym0]),
    getP1(cls1, twistConj[tw1*16+sym1]),
    getP1(cls2, twistConj[tw2*16+sym2])
  );
  for (let d = hStart; d <= maxDepth; d++) {
    curDepth = d;
    if (dfs(cls0, sym0, tw0, cls1, sym1, tw1, cls2, sym2, tw2, d, 6)) break;
    if (nodes > nodeLimit) break;
  }
  return { sol: found, nodes };
}

const I = 'kit/practice/input';
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
let totalPts = 0;
for (const inst of manifest.instances) {
  const facelets = readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  const ts = performance.now();
  const res = optimalIDA(cube, 18, 8_000_000);
  const dt = performance.now() - ts;
  const len = res.sol ? res.sol.length : -1;
  const pts = len > 0 ? 200 + 800 * Math.min(1, inst.key.par / len) ** 2 : 0;
  totalPts += pts;
  console.log(`${inst.id} (L=${inst.key.L}, par=${inst.key.par}): sol=${len} pts=${pts.toFixed(1)} nodes=${res.nodes} time=${dt.toFixed(1)}ms`);
}
console.log(`Mean score (x1000): ${Math.round(totalPts * 100)}`);
