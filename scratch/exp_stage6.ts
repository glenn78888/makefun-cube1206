// Experiment Stage 6:
// 1) Slash initTables() by ~1.3s: NEVER write depth 8 or 9 into 70MB fsTwistPrun!
//    - Depth 0..7 fills prun (0..7) + le7 + le8
//    - Depth 7->8 writes ONLY 17.6MB le8 (zero 70MB prun writes!)
//    - Depth 8->9 scans (le8 & ~le7) and writes ONLY 17.6MB le9 (zero 70MB prun writes!)
//    - Also hoist cls in cornerPrun depth 8->9
// 2) Unified difficulty-aware priority scheduler (no artificial Pass 2 barrier blocking >=19 cubes from S=14 cLen=0!)
// 3) Test 24M, 28M, 32M budgets (~10-14s total!) on Practice + 5 independent OOS sets (50 cubes)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('main.ts', 'utf8');

src = src.replace(
  "import { join } from 'node:path';",
  "import { join } from 'node:path';\nimport { generate } from '../kit/program/generator/subject/generate.mjs';"
);

// 1. Add timing to initTables & optimize depth 7->8 and 8->9 to NOT touch 70MB fsTwistPrun!
src = src.replace(
  'function initTables(): void {',
  'function initTables(): void {\n  const tInit0 = performance.now();'
);

// Replace depth 0..7 + depth 8->9 block in initTables
const oldFsBlock = `    for (let depth = 0; depth <= 7; depth++) {
      const nextD = depth + 1; let nextLen = 0; const rec = depth <= 6;
      const mark7 = nextD <= 7;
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
            le8[nidx >>> 5] |= 1 << nidx;
            if (mark7) le7[nidx >>> 5] |= 1 << nidx;
            if (rec) nextQ[nextLen++] = nidx;
            const smask = fss[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s], sb = sidx >>> 1, ssh = (sidx & 1) << 2;
                const scb = prun[sb];
                if (((scb >>> ssh) & 15) === 10) {
                  prun[sb] = (scb & ~(15 << ssh)) | (nextD << ssh);
                  le8[sidx >>> 5] |= 1 << sidx;
                  if (mark7) le7[sidx >>> 5] |= 1 << sidx;
                  if (rec) nextQ[nextLen++] = sidx;
                }
              }
            }
          }
        }
      }
      if (rec) { const t = curQ; curQ = nextQ; nextQ = t; curLen = nextLen; }
    }

    le9.set(le8);
    const nBaseArr = new Int32Array(18), nSymArr = new Int32Array(18), nSmaskArr = new Int32Array(18);
    for (let cls = 0; cls < N_FS; cls++) {
      const cls18 = cls * 18;
      for (let m = 0; m < 18; m++) {
        const fsm = fm[cls18 + m], nc = fsm >>> 4;
        nBaseArr[m] = nc * N_TWIST;
        nSymArr[m] = fsm & 15;
        nSmaskArr[m] = fss[nc];
      }
      const base = cls * N_TWIST, end = base + N_TWIST;
      const wStart = base >>> 5, wEnd = (end - 1) >>> 5;
      const startOff = base & 31, endOff = end & 31;
      for (let wi = wStart; wi <= wEnd; wi++) {
        let w = le8[wi] & ~le7[wi];
        if (wi === wStart && startOff !== 0) w &= (~0 << startOff);
        if (wi === wEnd && endOff !== 0) w &= ((1 << endOff) - 1);
        if (w === 0) continue;
        const wBase = (wi << 5) - base;
        while (w !== 0) {
          const lsb = w & -w;
          w ^= lsb;
          const tw = wBase + (31 - Math.clz32(lsb));
          const tw18 = tw * 18;
          for (let m = 0; m < 18; m++) {
            const ntw = tc[tm[tw18 + m] * 16 + nSymArr[m]];
            const nidx = nBaseArr[m] + ntw;
            const nwi = nidx >>> 5, nbit = 1 << nidx;
            if ((le9[nwi] & nbit) === 0) {
              le9[nwi] |= nbit;
              const nb = nidx >>> 1, sh = (nidx & 1) << 2;
              prun[nb] = (prun[nb] & ~(15 << sh)) | (9 << sh);
              const smask = nSmaskArr[m];
              if (smask !== 1) {
                const nbase = nBaseArr[m], ntw16 = ntw * 16;
                for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                  const sidx = nbase + tc[ntw16 + s];
                  const swi = sidx >>> 5, sbit = 1 << sidx;
                  if ((le9[swi] & sbit) === 0) {
                    le9[swi] |= sbit;
                    const sb = sidx >>> 1, ssh = (sidx & 1) << 2;
                    prun[sb] = (prun[sb] & ~(15 << ssh)) | (9 << ssh);
                  }
                }
              }
            }
          }
        }
      }
    }`;

const newFsBlock = `    // Depths 0..6 -> 1..7: write exact 0..7 into prun + le7 (only 2.7M states!)
    for (let depth = 0; depth <= 6; depth++) {
      const nextD = depth + 1; let nextLen = 0;
      for (let qi = 0; qi < curLen; qi++) {
        const idx = curQ[qi], cls = (idx / N_TWIST) | 0, tw = idx - cls * N_TWIST;
        const cls18 = cls * 18, tw18 = tw * 18;
        for (let m = 0; m < 18; m++) {
          const fsm = fm[cls18 + m], ncls = fsm >>> 4;
          const ntw = tc[tm[tw18 + m] * 16 + (fsm & 15)];
          const nidx = ncls * N_TWIST + ntw, nwi = nidx >>> 5, nbit = 1 << nidx;
          if ((le7[nwi] & nbit) === 0) {
            le7[nwi] |= nbit;
            const b = nidx >>> 1, sh = (nidx & 1) << 2;
            prun[b] = (prun[b] & ~(15 << sh)) | (nextD << sh);
            nextQ[nextLen++] = nidx;
            const smask = fss[ncls];
            if (smask !== 1) {
              const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s], swi = sidx >>> 5, sbit = 1 << sidx;
                if ((le7[swi] & sbit) === 0) {
                  le7[swi] |= sbit;
                  const sb = sidx >>> 1, ssh = (sidx & 1) << 2;
                  prun[sb] = (prun[sb] & ~(15 << ssh)) | (nextD << ssh);
                  nextQ[nextLen++] = sidx;
                }
              }
            }
          }
        }
      }
      const t = curQ; curQ = nextQ; nextQ = t; curLen = nextLen;
    }

    // Depth 7 -> 8: write ONLY into 17.6MB le8 (ZERO touches to 70MB prun!)
    le8.set(le7);
    for (let qi = 0; qi < curLen; qi++) {
      const idx = curQ[qi], cls = (idx / N_TWIST) | 0, tw = idx - cls * N_TWIST;
      const cls18 = cls * 18, tw18 = tw * 18;
      for (let m = 0; m < 18; m++) {
        const fsm = fm[cls18 + m], ncls = fsm >>> 4;
        const ntw = tc[tm[tw18 + m] * 16 + (fsm & 15)];
        const nidx = ncls * N_TWIST + ntw, nwi = nidx >>> 5, nbit = 1 << nidx;
        if ((le8[nwi] & nbit) === 0) {
          le8[nwi] |= nbit;
          const smask = fss[ncls];
          if (smask !== 1) {
            const nbase = ncls * N_TWIST, ntw16 = ntw * 16;
            for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
              const sidx = nbase + tc[ntw16 + s];
              le8[sidx >>> 5] |= 1 << sidx;
            }
          }
        }
      }
    }

    // Depth 8 -> 9: 32-bit bit-scan on (le8 & ~le7), writing ONLY into 17.6MB le9 (ZERO touches to 70MB prun!)
    le9.set(le8);
    const nBaseArr = new Int32Array(18), nSymArr = new Int32Array(18), nSmaskArr = new Int32Array(18);
    for (let cls = 0; cls < N_FS; cls++) {
      const cls18 = cls * 18;
      for (let m = 0; m < 18; m++) {
        const fsm = fm[cls18 + m], nc = fsm >>> 4;
        nBaseArr[m] = nc * N_TWIST;
        nSymArr[m] = fsm & 15;
        nSmaskArr[m] = fss[nc];
      }
      const base = cls * N_TWIST, end = base + N_TWIST;
      const wStart = base >>> 5, wEnd = (end - 1) >>> 5;
      const startOff = base & 31, endOff = end & 31;
      for (let wi = wStart; wi <= wEnd; wi++) {
        let w = le8[wi] & ~le7[wi];
        if (wi === wStart && startOff !== 0) w &= (~0 << startOff);
        if (wi === wEnd && endOff !== 0) w &= ((1 << endOff) - 1);
        if (w === 0) continue;
        const wBase = (wi << 5) - base;
        while (w !== 0) {
          const lsb = w & -w;
          w ^= lsb;
          const tw = wBase + (31 - Math.clz32(lsb));
          const tw18 = tw * 18;
          for (let m = 0; m < 18; m++) {
            const ntw = tc[tm[tw18 + m] * 16 + nSymArr[m]];
            const nidx = nBaseArr[m] + ntw;
            const nwi = nidx >>> 5, nbit = 1 << nidx;
            if ((le9[nwi] & nbit) === 0) {
              le9[nwi] |= nbit;
              const smask = nSmaskArr[m];
              if (smask !== 1) {
                const nbase = nBaseArr[m], ntw16 = ntw * 16;
                for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                  const sidx = nbase + tc[ntw16 + s];
                  le9[sidx >>> 5] |= 1 << sidx;
                }
              }
            }
          }
        }
      }
    }`;

if (!src.includes(oldFsBlock)) throw new Error('oldFsBlock not found');
src = src.replace(oldFsBlock, newFsBlock);

// Update shiftDfs root h1 / idx1 / idx2 lookups so they use le7/le8/le9 (since prun only stores exact 0..7!)
src = src.replace(
  `        if (d1Max <= 9 && (rootBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        const h1 = d1Min === d1Max && d1Max >= 8 ? d1Max : ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15);
        if (h1 > d1Max) continue;`,
  `        if (d1Max <= 9 && (rootBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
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
        if (h1 > d1Max) continue;`
);

src = src.replace(
  `        if (rootMaxTotal <= 9) {
          const idx1 = cls1 * N_TWIST + tc[tw1 * 16 + sym1];
          if (((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) > rootMaxTotal) continue;
        }`,
  `        if (rootMaxTotal <= 9) {
          const idx1 = cls1 * N_TWIST + tc[tw1 * 16 + sym1];
          const rBit = rootMaxTotal <= 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          if ((rBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
          if (rootMaxTotal < 7 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) > rootMaxTotal) continue;
        }`
);

src = src.replace(
  `        if (rootMaxTotal <= 9) {
          const idx2 = cls2 * N_TWIST + tc[tw2 * 16 + sym2];
          if (((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) > rootMaxTotal) continue;
        }`,
  `        if (rootMaxTotal <= 9) {
          const idx2 = cls2 * N_TWIST + tc[tw2 * 16 + sym2];
          const rBit = rootMaxTotal <= 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          if ((rBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
          if (rootMaxTotal < 7 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) > rootMaxTotal) continue;
        }`
);

// Log initTables time
src = src.replace(
  '  }\n}\n\n// ---------------------------------------------------------------------------\n// 5. High-Throughput',
  '  }\n  console.log("initTables TOTAL:", (performance.now() - tInit0).toFixed(0) + "ms rss=" + Math.round(process.memoryUsage().rss/1048576) + "MB");\n}\n\n// ---------------------------------------------------------------------------\n// 5. High-Throughput'
);

// 2. Replace Pass 2 + Pass 3 with Unified Value-Aware Priority Scheduler (no S=13 barrier freezing >=19 cubes!)
const oldSolveSet = `  // Pass 2: Exhaust S = 13 (cLen=0..5 for bestLen>=17, cLen=0..4 for bestLen=16), hardest cubes first
  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestKey = -1e9;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 15 || t.workIdx >= t.workQueue.length) continue;
      const item = t.workQueue[t.workIdx];
      if (item.S !== 13) continue;
      if (t.bestLen <= 16 && item.cLen === 5) {
        while (t.workIdx < t.workQueue.length && t.workQueue[t.workIdx].S === 13 && t.workQueue[t.workIdx].cLen === 5) t.workIdx++;
        continue;
      }
      const key = t.bestLen * 100 - item.cLen * 5;
      if (key > bestKey) { bestKey = key; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
    setNodes += runWorkItem(t, item, Math.min(totalSetBudget - setNodes, 4_000_000));
  }

  // Pass 3: Fair difficulty-aware priority scheduler across S = 14, 15
  while (setNodes < totalSetBudget) {
    let bestIdx = -1;
    let bestKey = -1e9;
    let bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      const item = t.workQueue[t.workIdx];
      const nextS = item.S;
      const lenWeight = t.bestLen >= 19 ? 2140 : t.bestLen === 18 ? 1880 : t.bestLen === 17 ? 1750 : t.bestLen === 16 ? 1600 : 1480;
      const c5Pen = item.cLen === 5 ? 160 : 0;
      const key = lenWeight - (nextS - 14) * 140 - c5Pen - Math.floor(t.nodesUsed / 1_000_000) * 9;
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
  }`;

const newSolveSet = `  // Pass 2: Unified difficulty- & yield-aware priority scheduler across S = 13, 14, 15!
  // Key insight: a cube at bestLen >= 19 has 100% chance of a <= 18 solution (since L <= 18),
  // so it MUST NOT be blocked behind S=13 on <=18-move cubes when moving into S=14 cLen=0!
  // Meanwhile, within bestLen === 18, fair diminishing returns ensures all 18-move cubes exhaust S=13 cleanly.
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
      // Priority tiers:
      //  >=19 at S=13 (2250), >=19 at S=14 c0 (2090) -> resolves 19-move cubes first!
      //  18   at S=13 (1980) -> resolves 18/17 cubes quickly!
      //  17   at S=13 (1820), 16 at S=13 (1680)
      //  18   at S=14 (1830)
      const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const sPen = (nextS - 13) * 150;
      const cPen = item.cLen === 5 ? 40 : 0;
      const nodePen = Math.floor(t.nodesUsed / 1_000_000) * 12;
      const key = lenWeight - sPen - cPen - nodePen;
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
  }`;

if (!src.includes(oldSolveSet)) throw new Error('oldSolveSet not found');
src = src.replace(oldSolveSet, newSolveSet);

// Replace Entry Point with 10-15s budget sweep on Practice + 5 OOS sets
const epIdx = src.indexOf('// ---------------------------------------------------------------------------\n// 6. Entry Point');
src = src.slice(0, epIdx) + `
initTables();
const I = 'kit/practice/input';
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));

for (const budget of [24_000_000, 28_000_000, 32_000_000, 36_000_000]) {
  const tasks = manifest.instances.map((inst: any) =>
    makeCubeTask(inst.id, fromFacelets(readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim()))
  );
  const ts = performance.now();
  solveSet(tasks, budget);
  const dt = performance.now() - ts;
  let pts = 0;
  const info = tasks.map((t: CubeTask, i: number) => {
    const inst = manifest.instances[i];
    const len = t.bestSol!.length;
    if (!isSolvedCubie(applyMovesCubie(t.cube, t.bestSol!))) throw new Error('INVALID ' + t.id);
    pts += 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
    const nxt = t.workIdx < t.workQueue.length ? 'S' + t.workQueue[t.workIdx].S + 'c' + t.workQueue[t.workIdx].cLen : 'DONE';
    return t.id + ':' + len + '/' + inst.key.L + '(' + (t.nodesUsed/1e6).toFixed(2) + 'M,' + nxt + ')';
  });
  console.log('PRACTICE ' + (budget/1e6) + 'M -> SCORE=' + Math.round(pts*100) + ' solve=' + dt.toFixed(0) + 'ms nps=' + Math.round(budget/(dt/1000)));
  console.log(' ', info.join(' '));
}

let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
let sum = 0;
for (let s = 1; s <= 5; s++) {
  const insts = Array.from({ length: 10 }, (_, k) => ({ id: 'o' + (k+1), ...generate(rng) }));
  const tasks = insts.map(inst => makeCubeTask(inst.id, fromFacelets(inst.files['cube.txt'].trim())));
  const ts = performance.now();
  solveSet(tasks, 30_000_000);
  const dt = performance.now() - ts;
  let pts = 0;
  tasks.forEach((t, i) => {
    if (!isSolvedCubie(applyMovesCubie(t.cube, t.bestSol!))) throw new Error('INVALID OOS');
    pts += 200 + 800 * Math.min(1, insts[i].key.par / t.bestSol!.length) ** 2;
  });
  const sc = Math.round(pts * 100);
  sum += sc;
  console.log('OOS-' + s + ' (30M) -> SCORE=' + sc + ' solve=' + dt.toFixed(0) + 'ms | ' + tasks.map((t,i)=>t.bestSol!.length+'/'+insts[i].key.L).join(' '));
}
console.log('OOS MEAN (30M, 5 sets):', Math.round(sum / 5));
`;

writeFileSync('scratch/exp_stage6_run.ts', src);
