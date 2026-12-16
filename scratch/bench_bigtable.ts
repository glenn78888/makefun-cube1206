// Benchmark FlipSlice x Twist exact pruning table (depth 8 vs depth 9) and CPerm x EComb x SPerm in Node 22

const t0 = performance.now();

const FACES = 'URFDLB';
interface Cubie { cp: Uint8Array; co: Uint8Array; ep: Uint8Array; eo: Uint8Array; }

function idC(): Cubie {
  return {
    cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}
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

const BASIC: Cubie[] = [
  { cp: new Uint8Array([3,0,1,2,4,5,6,7]), co: new Uint8Array([0,0,0,0,0,0,0,0]), ep: new Uint8Array([3,0,1,2,4,5,6,7,8,9,10,11]), eo: new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0]) },
  { cp: new Uint8Array([4,1,2,0,7,5,6,3]), co: new Uint8Array([2,0,0,1,1,0,0,2]), ep: new Uint8Array([8,1,2,3,11,5,6,7,4,9,10,0]), eo: new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0]) },
  { cp: new Uint8Array([1,5,2,3,0,4,6,7]), co: new Uint8Array([1,2,0,0,2,1,0,0]), ep: new Uint8Array([0,9,2,3,4,8,6,7,1,5,10,11]), eo: new Uint8Array([0,1,0,0,0,1,0,0,1,1,0,0]) },
  { cp: new Uint8Array([0,1,2,3,5,6,7,4]), co: new Uint8Array([0,0,0,0,0,0,0,0]), ep: new Uint8Array([0,1,2,3,5,6,7,4,8,9,10,11]), eo: new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0]) },
  { cp: new Uint8Array([0,2,6,3,4,1,5,7]), co: new Uint8Array([0,1,2,0,0,2,1,0]), ep: new Uint8Array([0,1,10,3,4,5,9,7,8,2,6,11]), eo: new Uint8Array([0,0,0,0,0,0,0,0,0,0,0,0]) },
  { cp: new Uint8Array([0,1,3,7,4,5,2,6]), co: new Uint8Array([0,0,1,2,0,0,2,1]), ep: new Uint8Array([0,1,2,11,4,5,6,10,8,9,3,7]), eo: new Uint8Array([0,0,0,1,0,0,0,1,0,0,1,1]) },
];
const MOVES: Cubie[] = [];
for (let f = 0; f < 6; f++) { const m1 = BASIC[f], m2 = mulC(m1, m1), m3 = mulC(m2, m1); MOVES.push(m1, m2, m3); }

const S_F2: Cubie = { cp: new Uint8Array([5,4,7,6,1,0,3,2]), co: new Uint8Array(8), ep: new Uint8Array([6,5,4,7,2,1,0,3,9,8,11,10]), eo: new Uint8Array(12) };
const S_U4: Cubie = { cp: new Uint8Array([3,0,1,2,7,4,5,6]), co: new Uint8Array(8), ep: new Uint8Array([3,0,1,2,7,4,5,6,11,8,9,10]), eo: new Uint8Array([0,0,0,0,0,0,0,0,1,1,1,1]) };
const LR2_CP = new Uint8Array([1,0,3,2,5,4,7,6]);
const LR2_EP = new Uint8Array([2,1,0,3,6,5,4,7,9,8,11,10]);

const SYM_P: Cubie[] = [], SYM_PI: Cubie[] = [];
{
  let cf2 = idC();
  for (let f2 = 0; f2 < 2; f2++) {
    let cu4 = cf2;
    for (let u4 = 0; u4 < 4; u4++) {
      SYM_P.push(cu4); SYM_PI.push(invC(cu4));
      cu4 = mulC(cu4, S_U4);
    }
    cf2 = mulC(cf2, S_F2);
  }
}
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

// Compute SYM_INV and SYM_MULT (s1 * s2 meaning apply s1 then s2)
const SYM_INV = new Uint8Array(16);
const SYM_MULT = new Uint8Array(16 * 16);
{
  let probe = idC();
  for (const m of [0, 3, 6, 1, 10, 14]) probe = mulC(probe, MOVES[m]);
  const imgs: Cubie[] = [];
  for (let s = 0; s < 16; s++) imgs.push(conjD4h(probe, s));
  const eq = (a: Cubie, b: Cubie) => a.cp.every((v, i) => v === b.cp[i]) && a.co.every((v, i) => v === b.co[i]) && a.ep.every((v, i) => v === b.ep[i]) && a.eo.every((v, i) => v === b.eo[i]);
  for (let s1 = 0; s1 < 16; s1++) {
    for (let s2 = 0; s2 < 16; s2++) {
      const c12 = conjD4h(imgs[s1], s2);
      for (let t = 0; t < 16; t++) if (eq(c12, imgs[t])) { SYM_MULT[s1 * 16 + s2] = t; break; }
    }
    for (let t = 0; t < 16; t++) if (SYM_MULT[s1 * 16 + t] === 0) { SYM_INV[s1] = t; break; }
  }
}

const C_NK = new Int32Array(13 * 13);
for (let n = 0; n <= 12; n++) { C_NK[n * 13] = 1; for (let k = 1; k <= n; k++) C_NK[n * 13 + k] = C_NK[(n - 1) * 13 + k - 1] + C_NK[(n - 1) * 13 + k]; }

function getTwist(c: Cubie): number { let r = 0; for (let i = 0; i < 7; i++) r = r * 3 + c.co[i]; return r; }
function setTwist(c: Cubie, t: number): void { let p = 0; for (let i = 6; i >= 0; i--) { const v = t % 3; c.co[i] = v; p += v; t = (t / 3) | 0; } c.co[7] = (3 - (p % 3)) % 3; }
function getFlip(c: Cubie): number { let r = 0; for (let i = 0; i < 11; i++) r = (r << 1) | c.eo[i]; return r; }
function setFlip(c: Cubie, f: number): void { let p = 0; for (let i = 10; i >= 0; i--) { const v = f & 1; c.eo[i] = v; p ^= v; f >>= 1; } c.eo[11] = p; }
function getSlice(ep: Uint8Array): number {
  let comb = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { k++; comb += C_NK[i * 13 + k]; }
  return 494 - comb;
}
function setSlice(ep: Uint8Array, sl: number): void {
  let comb = 494 - sl, k = 4, u = 0, s = 8;
  for (let i = 11; i >= 0; i--) {
    const c = C_NK[i * 13 + k];
    if (k > 0 && comb >= c) { comb -= c; k--; ep[i] = s++; } else ep[i] = u++;
  }
}

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FS_RAW = N_FLIP * N_SLICE;
const twistMove = new Uint16Array(N_TWIST * 18);
const twistConj = new Uint16Array(N_TWIST * 16);
const flipMove = new Uint16Array(N_FLIP * 18);
const sliceMove = new Uint16Array(N_SLICE * 18);

const c = idC();
for (let t = 0; t < N_TWIST; t++) {
  setTwist(c, t);
  for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = getTwist(mulC(c, MOVES[m]));
  for (let s = 0; s < 16; s++) twistConj[t * 16 + s] = getTwist(conjD4h(c, s));
}
c.co.fill(0);
for (let fl = 0; fl < N_FLIP; fl++) {
  setFlip(c, fl);
  for (let m = 0; m < 18; m++) flipMove[fl * 18 + m] = getFlip(mulC(c, MOVES[m]));
}
c.eo.fill(0);
for (let sl = 0; sl < N_SLICE; sl++) {
  setSlice(c.ep, sl);
  for (let m = 0; m < 18; m++) sliceMove[sl * 18 + m] = getSlice(mulC(c, MOVES[m]).ep);
}

// Fast FlipSlice conjugation using linearity:
// conjFlip(fl, sl, s) = flipPermSym[fl*16+s] ^ sliceEoMask[sl*16+s]
const flipPermSym = new Uint16Array(N_FLIP * 16);
const sliceSymConj = new Uint16Array(N_SLICE * 16);
const sliceEoMask = new Uint16Array(N_SLICE * 16);
{
  const cc = idC();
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
}

// Verify linearity on 1000 random (fl, sl, s)
{
  const cc = idC();
  for (let i = 0; i < 200; i++) {
    const fl = (i * 137) % N_FLIP;
    const sl = (i * 89) % N_SLICE;
    const s = i % 16;
    setFlip(cc, fl);
    setSlice(cc.ep, sl);
    const r = conjD4h(cc, s);
    const gotFl = flipPermSym[fl * 16 + s] ^ sliceEoMask[sl * 16 + s];
    const gotSl = sliceSymConj[sl * 16 + s];
    if (gotFl !== getFlip(r) || gotSl !== getSlice(r.ep)) {
      throw new Error(`Linearity failed at fl=${fl} sl=${sl} s=${s}: got (${gotFl},${gotSl}) vs (${getFlip(r)},${getSlice(r.ep)})`);
    }
  }
}

// Build FlipSlice symmetry classes!
const fsRawToSym = new Uint32Array(N_FS_RAW); // (cls << 4) | symIdxToRep
const fsRep: number[] = [];
const fsSelfSymList: number[] = [];
{
  fsRawToSym.fill(0xffffffff);
  for (let fl = 0; fl < N_FLIP; fl++) {
    const fl16 = fl * 16;
    const flBase = fl * N_SLICE;
    for (let sl = 0; sl < N_SLICE; sl++) {
      const raw = flBase + sl;
      if (fsRawToSym[raw] !== 0xffffffff) continue;
      const cls = fsRep.length;
      fsRep.push(raw);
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
      fsSelfSymList.push(smask);
    }
  }
}
const N_FS = fsRep.length;
const fsSelfSym = new Uint16Array(fsSelfSymList);
console.log(`N_FS = ${N_FS} built in ${(performance.now() - t0).toFixed(1)} ms`);

// Build fsMove[N_FS * 18] storing (ncls << 4) | nsym
const t1 = performance.now();
const fsMove = new Uint32Array(N_FS * 18);
for (let cls = 0; cls < N_FS; cls++) {
  const raw = fsRep[cls];
  const fl = (raw / N_SLICE) | 0;
  const sl = raw - fl * N_SLICE;
  const fl18 = fl * 18;
  const sl18 = sl * 18;
  const outBase = cls * 18;
  for (let m = 0; m < 18; m++) {
    const nfl = flipMove[fl18 + m];
    const nsl = sliceMove[sl18 + m];
    fsMove[outBase + m] = fsRawToSym[nfl * N_SLICE + nsl];
  }
}
console.log(`fsMove built in ${(performance.now() - t1).toFixed(1)} ms`);

// Build 4-bit packed FlipSlice x Twist pruning table up to depth 8, then depth 9!
const t2 = performance.now();
const TOTAL = N_FS * N_TWIST;
const prun = new Uint8Array((TOTAL + 1) >> 1);
prun.fill(0xff); // 15 = unvisited

// Helper inline: index idx -> byte idx>>1, shift (idx&1)*4
prun[0] = 0xf0; // idx 0 has depth 0, idx 1 is 15

// Use a frontier array for depths 0..7 (since total states <= depth 7 is only ~2.7M!!),
// and scan for depth 8->9!
let curQ = new Int32Array(2_600_000);
let nextQ = new Int32Array(2_600_000);
let curLen = 1;
curQ[0] = 0;
let done = 1;

for (let depth = 0; depth <= 8; depth++) {
  const td = performance.now();
  const nextD = depth + 1;
  let nextLen = 0;
  const useQueue = depth <= 6; // depth 7 has 2.45M states, depth 8 has 20.7M states (don't store depth 8 in queue!)

  if (depth <= 7) {
    for (let qi = 0; qi < curLen; qi++) {
      const idx = curQ[qi];
      const cls = (idx / N_TWIST) | 0;
      const tw = idx - cls * N_TWIST;
      const cls18 = cls * 18;
      const tw18 = tw * 18;
      for (let m = 0; m < 18; m++) {
        const fsm = fsMove[cls18 + m];
        const ncls = fsm >>> 4;
        const nsym = fsm & 15;
        const ntw = twistConj[twistMove[tw18 + m] * 16 + nsym];
        const nidx = ncls * N_TWIST + ntw;
        const b = nidx >>> 1;
        const sh = (nidx & 1) << 2;
        if (((prun[b] >>> sh) & 15) === 15) {
          prun[b] = (prun[b] & ~(15 << sh)) | (nextD << sh);
          done++;
          if (useQueue) nextQ[nextLen++] = nidx;
          const smask = fsSelfSym[ncls];
          if (smask !== 1) {
            const nbase = ncls * N_TWIST;
            const ntw16 = ntw * 16;
            for (let s = 1; s < 16; s++) {
              if (smask & (1 << s)) {
                const sidx = nbase + twistConj[ntw16 + s];
                const sb = sidx >>> 1;
                const ssh = (sidx & 1) << 2;
                if (((prun[sb] >>> ssh) & 15) === 15) {
                  prun[sb] = (prun[sb] & ~(15 << ssh)) | (nextD << ssh);
                  done++;
                  if (useQueue) nextQ[nextLen++] = sidx;
                }
              }
            }
          }
        }
      }
    }
    if (useQueue) {
      const tmp = curQ; curQ = nextQ; nextQ = tmp; curLen = nextLen;
    }
  } else {
    // depth === 8: scan table for depth 8 states and mark neighbors depth 9!
    for (let cls = 0; cls < N_FS; cls++) {
      const base = cls * N_TWIST;
      const cls18 = cls * 18;
      for (let tw = 0; tw < N_TWIST; tw++) {
        const idx = base + tw;
        if (((prun[idx >>> 1] >>> ((idx & 1) << 2)) & 15) !== 8) continue;
        const tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const fsm = fsMove[cls18 + m];
          const ncls = fsm >>> 4;
          const nsym = fsm & 15;
          const ntw = twistConj[twistMove[tw18 + m] * 16 + nsym];
          const nidx = ncls * N_TWIST + ntw;
          const b = nidx >>> 1;
          const sh = (nidx & 1) << 2;
          if (((prun[b] >>> sh) & 15) === 15) {
            prun[b] = (prun[b] & ~(15 << sh)) | (9 << sh);
            done++;
            const smask = fsSelfSym[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST;
              const ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) {
                if (smask & (1 << s)) {
                  const sidx = nbase + twistConj[ntw16 + s];
                  const sb = sidx >>> 1;
                  const ssh = (sidx & 1) << 2;
                  if (((prun[sb] >>> ssh) & 15) === 15) {
                    prun[sb] = (prun[sb] & ~(15 << ssh)) | (9 << ssh);
                    done++;
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  console.log(`depth ${depth} -> ${nextD}: done=${done} (${(100 * done / TOTAL).toFixed(2)}%) in ${(performance.now() - td).toFixed(1)} ms`);
}
console.log(`Total time: ${(performance.now() - t0).toFixed(1)} ms, RSS: ${(process.memoryUsage().rss / 1048576).toFixed(1)} MB`);
