// Benchmark pure engine speedups (zero behavioral/scheduling change vs exp_stage6_run):
// 1. initTables:
//    - 6-move quarter-turn derivation for twistMove, flipMove, sliceMove, sliceSortedMove, u4eMove, d4eMove, cpermMove, epermMoveP2
//    - isLe6 bitset (17.6MB) + zero-init prun storing (6 - d) for d <= 5 only (ZERO .fill(0xaa), ZERO prun writes for d>=6!)
//    - m-outer L1-cache loop flip + transposed tmT/tcT for fs6->7, fs7->8, fs8->9, AND cornerPrun 8->9
// 2. searchP1:
//    - isLe6 at rem<=6 (7x fewer 70MB prun reads, ZERO prun reads at rem===6!)
//    - axis1 -> axis2 -> cPrun check order at remTotal <= 9
//    - fsMaskD1 bitmask + lazy c1/c2/cp setup at depth===2 (rem===1)

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

let src = readFileSync('scratch/exp_stage6_run.ts', 'utf8');

// Let's patch scratch/exp_stage6_run.ts into scratch/bench_fast_engine.ts
// 1. Add isLe6, fsMaskD1, SYM_MOVE_INV declarations
src = src.replace(
  'let isLe7: Uint32Array;',
  'let isLe6: Uint32Array;\nlet isLe7: Uint32Array;\nlet fsMaskD1: Int32Array;'
);
src = src.replace(
  'const SYM_INV = new Uint8Array(16);',
  'const SYM_INV = new Uint8Array(16);\nconst SYM_MOVE_INV = new Uint8Array(16 * 18);'
);

// Populate SYM_MOVE_INV right after SYM_INV is computed
src = src.replace(
  '    for (let t = 0; t < 16; t++) if (SYM_MULT[s1 * 16 + t] === 0) { SYM_INV[s1] = t; break; }\n  }\n}',
  '    for (let t = 0; t < 16; t++) if (SYM_MULT[s1 * 16 + t] === 0) { SYM_INV[s1] = t; break; }\n  }\n  for (let s = 0; s < 16; s++) for (let m = 0; m < 18; m++) SYM_MOVE_INV[s * 18 + m] = SYM_MOVE[SYM_INV[s] * 18 + m];\n}'
);

// 2. Replace basic move tables (twist/flip/slice) with 6-quarter-turn derivation
const oldBasic = `  for (let t = 0; t < N_TWIST; t++) {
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
  }`;

const newBasic = `  const tInitMark = () => performance.now();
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
  logStep('basic');`;

if (!src.includes(oldBasic)) throw new Error('oldBasic not found');
src = src.replace(oldBasic, newBasic);

// Add fsMaskD1 build right after DEPTH1_FINISH
const oldDepth1End = `      DEPTH1_FINISH[sym * 2] = SYM_MOVE[invS * 18 + repFin[0]];
      DEPTH1_FINISH[sym * 2 + 1] = SYM_MOVE[invS * 18 + repFin[1]];
    }
  }`;
const newDepth1End = `      DEPTH1_FINISH[sym * 2] = SYM_MOVE[invS * 18 + repFin[0]];
      DEPTH1_FINISH[sym * 2 + 1] = SYM_MOVE[invS * 18 + repFin[1]];
    }
    fsMaskD1 = new Int32Array(N_FS);
    for (let cls = 0; cls < N_FS; cls++) {
      const base = cls * 18; let mask = 0;
      for (let m = 0; m < 18; m++) if ((fsMove[base + m] >>> 4) === DEPTH1_CLS) mask |= 1 << m;
      fsMaskD1[cls] = mask;
    }
  }
  logStep('fsSym');`;
if (!src.includes(oldDepth1End)) throw new Error('oldDepth1End not found');
src = src.replace(oldDepth1End, newDepth1End);

// 3. Replace entire FlipSlice x Twist pruning table build with:
//    - transposed tmT & tcT
//    - zero-init prun storing (6 - d) for d <= 5 only
//    - isLe6, isLe7, isLe8, isLe9
//    - m-outer L1-cache loop flip for depth 6->7, 7->8, 8->9
const fsBlockStart = src.indexOf('  // FlipSlice x Twist pruning table');
const fsBlockEnd = src.indexOf('  // Phase 2 move tables');
if (fsBlockStart < 0 || fsBlockEnd < 0) throw new Error('fsBlock bounds not found');

const fastFsPrun = `  // FlipSlice x Twist pruning table (exact 0..9 / >=10) using L1-cache m-outer bit-scan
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

`;
src = src.slice(0, fsBlockStart) + fastFsPrun + src.slice(fsBlockEnd);

// 4. Optimize Phase 2 move tables using 6-quarter-turn derivation
const oldP2Moves = `  // Phase 2 move tables & CPerm symmetry classes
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
  }`;

const newP2Moves = `  // Phase 2 move tables & CPerm symmetry classes (derive half/inv turns from quarter turns!)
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
  derive18(d4eMove, N_SLICE_SORTED);`;
if (!src.includes(oldP2Moves)) throw new Error('oldP2Moves not found');
src = src.replace(oldP2Moves, newP2Moves);

// Also derive cpermMove and epermMoveP2
src = src.replace(
  `    for (let cp = 0; cp < N_CPERM; cp++) {
      setPerm8(cc.cp, cp);
      for (let m = 0; m < 18; m++) { const mCp = MOVE_CUBIES[m].cp; for (let i = 0; i < 8; i++) tmpCp[i] = cc.cp[mCp[i]]; cpermMove[cp * 18 + m] = getPerm8(tmpCp); }
    }`,
  `    for (let cp = 0; cp < N_CPERM; cp++) {
      setPerm8(cc.cp, cp);
      for (let f = 0; f < 6; f++) { const m = f * 3, mCp = MOVE_CUBIES[m].cp; for (let i = 0; i < 8; i++) tmpCp[i] = cc.cp[mCp[i]]; cpermMove[cp * 18 + m] = getPerm8(tmpCp); }
    }
    derive18(cpermMove, N_CPERM);`
);

// epermMoveP2: P2_TO_P1 = [0(U), 1(U2), 2(U'), 4(R2), 7(F2), 9(D), 10(D2), 11(D'), 13(L2), 16(B2)]
// Compute only [0, 3, 4, 5, 8, 9] (6 moves) and derive 1, 2 from 0 and 6, 7 from 5!
src = src.replace(
  `    for (let e = 0; e < N_EPERM; e++) {
      setPerm8(cc.ep, e);
      for (let m2 = 0; m2 < 10; m2++) { const mEp = MOVE_CUBIES[P2_TO_P1[m2]].ep; for (let i = 0; i < 8; i++) tmpEp[i] = cc.ep[mEp[i]]; epermMoveP2[e * 10 + m2] = getPerm8(tmpEp); }
    }
  }`,
  `    const epBaseIdx = [0, 3, 4, 5, 8, 9];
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
  logStep('p2Moves');`
);

// 5. Optimize cornerPrun depth 8->9 with m-outer loop flip + tmT/tcT!
const cpStart = src.indexOf('    for (let cls = 0; cls < N_CPERM_SYM; cls++) {\n      const base = cls * N_TWIST, cls18 = cls * 18;');
const cpEnd = src.indexOf('  // Queue-based BFS for Phase 2 pruning tables');
if (cpStart < 0 || cpEnd < 0) throw new Error('cp8->9 not found');
const fastCp89 = `    const cpTwList = new Uint16Array(N_TWIST);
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

`;
src = src.slice(0, cpStart) + fastCp89 + src.slice(cpEnd);

src = src.replace(
  'console.log(`initTables TOTAL:',
  "logStep('p2Prun');\nconsole.log(`initTables TOTAL:"
);

// 6. Update runWorkItem to use le6 + new prun encoding (6 - d for d<=5, 0 for d>=6)
//    + axis1 -> axis2 -> cPrun ordering + fsMaskD1 at depth===2!
src = src.replace(
  'const le7 = isLe7, le8 = isLe8, le9 = isLe9, maxFmd = MAX_FMD;',
  'const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9, maxFmd = MAX_FMD, maskD1 = fsMaskD1, smInv = SYM_MOVE_INV;'
);

// Update finishDepth1
const oldFin = `    const exBit = maxD2 <= 7 ? le7 : maxD2 === 8 ? le8 : le9;
    const needExPrun = maxD2 < 7;
    const checkFmdEx = maxD2 < maxFmd;

    for (let k = 0; k < 2; k++) {
      const m = DEPTH1_FINISH[s0 * 2 + k];
      if (!MOVE_ALLOWED[lf18 + m] || tm[t0_18 + m] !== 0) continue;
      const nCp = cpm[cp18 + m];
      if (maxD2 <= 9) {
        if (cPrun[csc[nCp] * N_TWIST] > maxD2) continue;
        const fsm1 = fm[c1 * 18 + sm1[s1 * 18 + m]];
        const nc1 = fsm1 >>> 4;
        if (checkFmdEx && fmd[nc1] > maxD2) continue;
        const ns1 = smult[s1 * 16 + (fsm1 & 15)];
        const nt1 = tm[t1 * 18 + mA1[m]];
        const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
        if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
        if (needExPrun && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) > maxD2) continue;

        const fsm2 = fm[c2 * 18 + sm2[s2 * 18 + m]];
        const nc2 = fsm2 >>> 4;
        if (checkFmdEx && fmd[nc2] > maxD2) continue;
        const ns2 = smult[s2 * 16 + (fsm2 & 15)];
        const nt2 = tm[t2 * 18 + mA2[m]];
        const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
        if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
        if (needExPrun && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) > maxD2) continue;
      }`;

const newFin = `    const exBit = maxD2 <= 6 ? le6 : maxD2 === 7 ? le7 : maxD2 === 8 ? le8 : le9;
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
      }`;
if (!src.includes(oldFin)) throw new Error('oldFin not found');
src = src.replace(oldFin, newFin);

// Update searchP1 completely
const sp1Start = src.indexOf('    localNodes++;\n    if (localNodes > nodeLimit) return;\n    const moves = P1_NEXT_MOVES[lastFace];');
const sp1End = src.indexOf('  function shiftDfs(');
if (sp1Start < 0 || sp1End < 0) throw new Error('sp1 bounds not found');

const newSp1Body = `    localNodes++;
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

`;
src = src.slice(0, sp1Start) + newSp1Body + src.slice(sp1End);

// Update shiftDfs root lookup for le6/le7/le8/le9 + (6-d) prun
const oldShiftLookup = `        const idx0 = cls0 * N_TWIST + tc[tw0 * 16 + sym0];
        if (d1Max <= 9 && (rootBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        let h1: number;
        if (d1Min === d1Max && d1Max >= 8) {
          h1 = d1Max;
        } else if ((le7[idx0 >>> 5] & (1 << idx0)) !== 0) {
          h1 = (prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15;
        } else if ((le8[idx0 >>> 5] & (1 << idx0)) !== 0) {
          h1 = 8;
        } else if ((le9[idx0 >>> 5] & (1 << idx0)) !== 0) {
          h1 = 9;
        } else {
          h1 = 10;
        }
        if (h1 > d1Max) continue;`;

const newShiftLookup = `        const idx0 = cls0 * N_TWIST + tc[tw0 * 16 + sym0];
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
        if (h1 > d1Max) continue;`;
if (!src.includes(oldShiftLookup)) throw new Error('oldShiftLookup not found');
src = src.replace(oldShiftLookup, newShiftLookup);

// Also update shiftDfs rootBit and rootMaxTotal<=9 axis1/axis2 checks
src = src.replace(
  'const rootBit = d1Max <= 7 ? le7 : d1Max === 8 ? le8 : le9;',
  'const rootBit = d1Max <= 6 ? le6 : d1Max === 7 ? le7 : d1Max === 8 ? le8 : le9;'
);
src = src.replace(
  `          const rBit = rootMaxTotal <= 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          if ((rBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
          if (rootMaxTotal < 7 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) > rootMaxTotal) continue;`,
  `          const rBit = rootMaxTotal <= 6 ? le6 : rootMaxTotal === 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          if ((rBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
          if (rootMaxTotal < 6 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < 6 - rootMaxTotal) continue;`
);
src = src.replace(
  `          const rBit = rootMaxTotal <= 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          if ((rBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
          if (rootMaxTotal < 7 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) > rootMaxTotal) continue;`,
  `          const rBit = rootMaxTotal <= 6 ? le6 : rootMaxTotal === 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          if ((rBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
          if (rootMaxTotal < 6 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < 6 - rootMaxTotal) continue;`
);

// Only run Practice 30M, 35M, 40M first to see exact speed!
src = src.replace(
  'for (const budget of [24_000_000, 28_000_000, 32_000_000, 36_000_000]) {',
  'for (const budget of [30_000_000, 35_000_000]) {'
);
src = src.replace('for (let s = 1; s <= 5; s++) {', 'for (let s = 1; s <= 0; s++) {');

import { writeFileSync } from 'node:fs';
writeFileSync('scratch/bench_fast_engine.ts', src);
