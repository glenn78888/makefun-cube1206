// Measure build time, memory, and exact depth distribution (0..11) of:
// 1) CPermSym (2768) x SliceSorted (11880) = 32.88M states (479M raw states)
// 2) Also check FlipSlice x Twist exact depth 10 distribution? (Already known: ~29% >=10, ~0.5% >=11)

const t0 = performance.now();
const FACES = 'URFDLB';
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
const SYM_INV = new Uint8Array(16), SYM_MULT = new Uint8Array(16 * 16);
{
  let probe = idC(); for (const m of [0,3,6,1,10,14]) probe = mulC(probe, MOVES[m]);
  const imgs = Array.from({length: 16}, (_, s) => conjD4h(probe, s));
  for (let s1 = 0; s1 < 16; s1++) {
    for (let s2 = 0; s2 < 16; s2++) { const c12 = conjD4h(imgs[s1], s2); for (let t = 0; t < 16; t++) if (eqC(c12, imgs[t])) { SYM_MULT[s1*16+s2] = t; break; } }
    for (let t = 0; t < 16; t++) if (SYM_MULT[s1*16+t] === 0) { SYM_INV[s1] = t; break; }
  }
}

const C_NK = new Int32Array(13 * 13);
for (let n = 0; n <= 12; n++) { C_NK[n*13] = 1; for (let k = 1; k <= n; k++) C_NK[n*13+k] = C_NK[(n-1)*13+k-1] + C_NK[(n-1)*13+k]; }
const tmp4 = new Uint8Array(4);
function getPerm4(arr: Uint8Array): number { let r = 0; for (let i = 0; i < 4; i++) { let cnt = 0; for (let j = i+1; j < 4; j++) if (arr[j] < arr[i]) cnt++; r = r * (4 - i) + cnt; } return r; }
function setPerm4(arr: Uint8Array, idx: number, base: number): void { let used = 0; for (let i = 0; i < 4; i++) { const f = i === 0 ? 6 : i === 1 ? 2 : 1; let q = (idx / f) | 0; idx %= f; for (let v = 0; v < 4; v++) if (!(used & (1 << v))) { if (q === 0) { arr[i] = base + v; used |= 1 << v; break; } q--; } } }
function getSliceSorted(ep: Uint8Array): number { let comb = 0, k = 0; for (let i = 0; i < 12; i++) if (ep[i] >= 8) { tmp4[k++] = ep[i] - 8; comb += C_NK[i*13+k]; } return (494 - comb) * 24 + getPerm4(tmp4); }
function setSliceSorted(ep: Uint8Array, val: number): void { const perm = val % 24; let comb = 494 - ((val / 24) | 0); setPerm4(tmp4, perm, 8); let k = 4, u = 0; for (let i = 11; i >= 0; i--) { const cn = C_NK[i*13+k]; if (k > 0 && comb >= cn) { comb -= cn; k--; ep[i] = tmp4[k]; } else ep[i] = u++; } }
const FACT8 = [5040, 720, 120, 24, 6, 2, 1, 1];
function getPerm8(arr: Uint8Array): number { let r = 0; for (let i = 0; i < 7; i++) { let cnt = 0; const v = arr[i]; for (let j = i+1; j < 8; j++) if (arr[j] < v) cnt++; r = r * (8 - i) + cnt; } return r; }
function setPerm8(arr: Uint8Array, idx: number): void { let used = 0; for (let i = 0; i < 8; i++) { const f = FACT8[i]; let q = (idx / f) | 0; idx %= f; for (let v = 0; v < 8; v++) if (!(used & (1 << v))) { if (q === 0) { arr[i] = v; used |= 1 << v; break; } q--; } } }

const N_CPERM = 40320, N_SS = 11880;
const cpermMove = new Uint16Array(N_CPERM * 18);
const cpermSymClass = new Uint16Array(N_CPERM);
const cpermSymIdx = new Uint8Array(N_CPERM);
const ssMove = new Uint16Array(N_SS * 18);
const ssConj = new Uint16Array(N_SS * 16);

const cc = idC(), tmpCp = new Uint8Array(8), tmpEp = new Uint8Array(12);
for (let cp = 0; cp < N_CPERM; cp++) {
  setPerm8(cc.cp, cp);
  for (let m = 0; m < 18; m++) { const mCp = MOVES[m].cp; for (let i = 0; i < 8; i++) tmpCp[i] = cc.cp[mCp[i]]; cpermMove[cp*18+m] = getPerm8(tmpCp); }
}
const seen = new Uint8Array(N_CPERM), reps: number[] = [], selfSyms: number[] = [];
for (let cp = 0; cp < N_CPERM; cp++) {
  if (seen[cp]) continue;
  const cls = reps.length; reps.push(cp); setPerm8(cc.cp, cp);
  let smask = 0;
  for (let s = 0; s < 16; s++) {
    const cp2 = getPerm8(conjD4h(cc, s).cp);
    if (cp2 === cp) smask |= 1 << s;
    if (!seen[cp2]) { seen[cp2] = 1; cpermSymClass[cp2] = cls; cpermSymIdx[cp2] = SYM_INV[s]; }
  }
  selfSyms.push(smask);
}
const N_CPERM_SYM = reps.length;
const cpRepMove = new Int32Array(N_CPERM_SYM * 18);
for (let cls = 0; cls < N_CPERM_SYM; cls++) {
  const cp18 = reps[cls] * 18;
  for (let m = 0; m < 18; m++) { const ncp = cpermMove[cp18 + m]; cpRepMove[cls*18+m] = (cpermSymClass[ncp] << 4) | cpermSymIdx[ncp]; }
}
for (let ss = 0; ss < N_SS; ss++) {
  setSliceSorted(cc.ep, ss);
  for (let m = 0; m < 18; m++) { const mEp = MOVES[m].ep; for (let i = 0; i < 12; i++) tmpEp[i] = cc.ep[mEp[i]]; ssMove[ss*18+m] = getSliceSorted(tmpEp); }
  for (let s = 0; s < 16; s++) ssConj[ss*16+s] = getSliceSorted(conjD4h(cc, s).ep);
}
const tMove = performance.now();
console.log(`Move/sym tables ready in ${(tMove - t0).toFixed(0)}ms, N_CPERM_SYM=${N_CPERM_SYM}`);

const TOTAL = N_CPERM_SYM * N_SS;
const prun = new Uint8Array(TOTAL);
prun.fill(15);
prun[0] = 0;
const cSelfSym = new Uint16Array(selfSyms);
let curQ = new Int32Array(2_000_000), nextQ = new Int32Array(2_000_000), curLen = 1;
curQ[0] = 0;
const counts = new Int32Array(16);
counts[0] = 1;

for (let depth = 0; depth <= 10; depth++) {
  const td = performance.now();
  const nextD = depth + 1;
  let added = 0;
  if (depth <= 6) {
    let nextLen = 0;
    const rec = depth <= 5;
    for (let qi = 0; qi < curLen; qi++) {
      const idx = curQ[qi], cls = (idx / N_SS) | 0, ss = idx - cls * N_SS;
      const cls18 = cls * 18, ss18 = ss * 18;
      for (let m = 0; m < 18; m++) {
        const cm = cpRepMove[cls18 + m], ncls = cm >>> 4;
        const nss = ssConj[ssMove[ss18 + m] * 16 + (cm & 15)];
        const nbase = ncls * N_SS, nidx = nbase + nss;
        if (prun[nidx] === 15) {
          prun[nidx] = nextD; added++;
          if (rec) nextQ[nextLen++] = nidx;
          const smask = cSelfSym[ncls];
          if (smask !== 1) {
            const nss16 = nss * 16;
            for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
              const sidx = nbase + ssConj[nss16 + s];
              if (prun[sidx] === 15) { prun[sidx] = nextD; added++; if (rec) nextQ[nextLen++] = sidx; }
            }
          }
        }
      }
    }
    if (rec) { const t = curQ; curQ = nextQ; nextQ = t; curLen = nextLen; }
  } else {
    const nBaseArr = new Int32Array(18), nSymArr = new Int32Array(18), nSmaskArr = new Int32Array(18);
    // Forward if depth <= 8, backward if depth >= 9
    if (depth <= 8) {
      for (let cls = 0; cls < N_CPERM_SYM; cls++) {
        const cls18 = cls * 18, base = cls * N_SS;
        for (let m = 0; m < 18; m++) {
          const cm = cpRepMove[cls18 + m], nc = cm >>> 4;
          nBaseArr[m] = nc * N_SS; nSymArr[m] = cm & 15; nSmaskArr[m] = cSelfSym[nc];
        }
        for (let ss = 0; ss < N_SS; ss++) {
          if (prun[base + ss] !== depth) continue;
          const ss18 = ss * 18;
          for (let m = 0; m < 18; m++) {
            const nss = ssConj[ssMove[ss18 + m] * 16 + nSymArr[m]];
            const nidx = nBaseArr[m] + nss;
            if (prun[nidx] === 15) {
              prun[nidx] = nextD; added++;
              const smask = nSmaskArr[m];
              if (smask !== 1) {
                const nbase = nBaseArr[m], nss16 = nss * 16;
                for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                  const sidx = nbase + ssConj[nss16 + s];
                  if (prun[sidx] === 15) { prun[sidx] = nextD; added++; }
                }
              }
            }
          }
        }
      }
    } else {
      for (let cls = 0; cls < N_CPERM_SYM; cls++) {
        const cls18 = cls * 18, base = cls * N_SS;
        for (let m = 0; m < 18; m++) {
          const cm = cpRepMove[cls18 + m], nc = cm >>> 4;
          nBaseArr[m] = nc * N_SS; nSymArr[m] = cm & 15;
        }
        for (let ss = 0; ss < N_SS; ss++) {
          if (prun[base + ss] !== 15) continue;
          const ss18 = ss * 18;
          for (let m = 0; m < 18; m++) {
            const nss = ssConj[ssMove[ss18 + m] * 16 + nSymArr[m]];
            if (prun[nBaseArr[m] + nss] === depth) { prun[base + ss] = nextD; added++; break; }
          }
        }
      }
    }
  }
  counts[nextD] = added;
  const pct = (100 * added / TOTAL).toFixed(2);
  console.log(`depth ${nextD}: +${added} (${pct}%) in ${(performance.now() - td).toFixed(0)}ms`);
  if (added === 0) break;
}
let rem = TOTAL;
for (let d = 0; d < 15; d++) rem -= counts[d];
console.log(`Remaining (>=12): ${rem} (${(100*rem/TOTAL).toFixed(3)}%) | Total BFS: ${(performance.now()-tMove).toFixed(0)}ms | RSS: ${Math.round(process.memoryUsage().rss/1048576)}MB`);
