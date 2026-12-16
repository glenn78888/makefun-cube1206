// Experiment Stage 4b:
// - Adds isLe9 (17.6MB) alongside isLe7 + isLe8 so rem=7,8,9 and remTotal=7,8,9 NEVER touch 70MB fsTwistPrun!
// - Removes cLen=5 bottleneck before S=14 (puts cLen=1,2,3,4,0 first, interleaves cLen=0 with cLen=1..4 in S=14)
// - Fixes scheduler: exhaust S=13 (cLen=3,2,1,4,0) on ALL cubes (19->18->17->16) BEFORE spending 40M on S=14!
// - Fairly shares S=14 budget across remaining hard cubes (19, 18, 17).
// Benchmarks Practice (65M, 75M, 85M) + 3 OOS sets (75M) + verifies every solution.

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage4.ts', 'utf8');

// 1. Add isLe9 declaration & allocation & population during depth 8->9
src = src.replace(
  'let isLe7: Uint8Array;\nlet isLe8: Uint8Array;',
  'let isLe7: Uint8Array;\nlet isLe8: Uint8Array;\nlet isLe9: Uint8Array;'
);
src = src.replace(
  `    if (USE_BITSETS) {
      isLe7 = new Uint8Array((TOTAL + 7) >>> 3);
      isLe8 = new Uint8Array((TOTAL + 7) >>> 3);
      isLe7[0] = 1;
      isLe8[0] = 1;
    }
    const fm = fsMove, fss = fsSelfSym, tm = twistMove, tc = twistConj, prun = fsTwistPrun;
    const le7 = isLe7, le8 = isLe8;`,
  `    if (USE_BITSETS) {
      isLe7 = new Uint8Array((TOTAL + 7) >>> 3);
      isLe8 = new Uint8Array((TOTAL + 7) >>> 3);
      isLe9 = new Uint8Array((TOTAL + 7) >>> 3);
      isLe7[0] = 1;
      isLe8[0] = 1;
      isLe9[0] = 1;
    }
    const fm = fsMove, fss = fsSelfSym, tm = twistMove, tc = twistConj, prun = fsTwistPrun;
    const le7 = isLe7, le8 = isLe8, le9 = isLe9;`
);
// After depth 0..7 loop, copy isLe8 -> isLe9 and set bits in depth 8->9 loop
src = src.replace(
  '    // Hoisted cls outer loop for depth 8 -> 9',
  `    if (USE_BITSETS) le9.set(le8);
    // Hoisted cls outer loop for depth 8 -> 9`
);
src = src.replace(
  `          if (((curB >>> sh) & 15) === 10) {
            prun[nb] = (curB & ~(15 << sh)) | (9 << sh);
            const smask = nSmaskArr[m];
            if (smask !== 1) {
              const nbase = nBaseArr[m], ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s], sb = sidx >>> 1, ssh = (sidx & 1) << 2;
                const sB = prun[sb];
                if (((sB >>> ssh) & 15) === 10) prun[sb] = (sB & ~(15 << ssh)) | (9 << ssh);
              }
            }
          }`,
  `          if (((curB >>> sh) & 15) === 10) {
            prun[nb] = (curB & ~(15 << sh)) | (9 << sh);
            if (USE_BITSETS) le9[nidx >>> 3] |= 1 << (nidx & 7);
            const smask = nSmaskArr[m];
            if (smask !== 1) {
              const nbase = nBaseArr[m], ntw16 = ntw * 16;
              for (let s = 1; s < 16; s++) if (smask & (1 << s)) {
                const sidx = nbase + tc[ntw16 + s], sb = sidx >>> 1, ssh = (sidx & 1) << 2;
                const sB = prun[sb];
                if (((sB >>> ssh) & 15) === 10) {
                  prun[sb] = (sB & ~(15 << ssh)) | (9 << ssh);
                  if (USE_BITSETS) le9[sidx >>> 3] |= 1 << (sidx & 7);
                }
              }
            }
          }`
);

// Use le9 inside runWorkItem
src = src.replace(
  '  const le7 = isLe7, le8 = isLe8;',
  '  const le7 = isLe7, le8 = isLe8, le9 = isLe9;'
);
src = src.replaceAll(
  '} else if (((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) > rem) continue;',
  '} else if ((le9[idx0 >>> 3] & (1 << (idx0 & 7))) === 0) continue;'
);
src = src.replaceAll(
  '} else if (((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) > remTotal) continue;',
  '} else if ((le9[idx1 >>> 3] & (1 << (idx1 & 7))) === 0) continue;'
);
src = src.replaceAll(
  '} else if (((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) > remTotal) continue;',
  '} else if ((le9[idx2 >>> 3] & (1 << (idx2 & 7))) === 0) continue;'
);
src = src.replaceAll(
  '} else if (((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) > maxD2) continue;',
  '} else if ((le9[idx1 >>> 3] & (1 << (idx1 & 7))) === 0) continue;'
);
src = src.replaceAll(
  '} else if (((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) > maxD2) continue;',
  '} else if ((le9[idx2 >>> 3] & (1 << (idx2 & 7))) === 0) continue;'
);

// 2. Replace workQueue construction (clean S=13 without cLen=5 blocking S=14; interleaved S=14 including cLen=0!)
src = src.replace(
  `  // Pass 2 (S = 13): fast middle shifts first, sharded cleanly!
  workQueue.push({ S: 13, cLen: 3, d1Min: 10, d1Max: 10, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 2, d1Min: 11, d1Max: 11, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 1, d1Min: 12, d1Max: 12, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 4, d1Min: 9, d1Max: 9, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 0, d1Min: 13, d1Max: 13, firstCIdx: -1, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 13, cLen: 5, d1Min: 0, d1Max: 8, firstCIdx: fc, viewIdx: -1 });
  // Pass 3 (S = 14): sharded by firstCIdx (8 slices) or viewIdx (6 slices for cLen=0) so NOTHING is ever truncated!
  for (let fc = 0; fc < 8; fc++) {
    workQueue.push({ S: 14, cLen: 3, d1Min: 11, d1Max: 11, firstCIdx: fc, viewIdx: -1 });
    workQueue.push({ S: 14, cLen: 2, d1Min: 12, d1Max: 12, firstCIdx: fc, viewIdx: -1 });
    workQueue.push({ S: 14, cLen: 4, d1Min: 10, d1Max: 10, firstCIdx: fc, viewIdx: -1 });
    workQueue.push({ S: 14, cLen: 1, d1Min: 13, d1Max: 13, firstCIdx: fc, viewIdx: -1 });
  }
  for (let v = 0; v < 6; v++) workQueue.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 14, cLen: 5, d1Min: 9, d1Max: 9, firstCIdx: fc, viewIdx: -1 });`,
  `  // Pass 2 (S = 13): cLen = 3, 2, 1, 4, 0 (super fast: ~0.4-1.2M nodes each; NO cLen=5 bottleneck!)
  workQueue.push({ S: 13, cLen: 3, d1Min: 10, d1Max: 10, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 2, d1Min: 11, d1Max: 11, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 1, d1Min: 12, d1Max: 12, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 4, d1Min: 9, d1Max: 9, firstCIdx: -1, viewIdx: -1 });
  workQueue.push({ S: 13, cLen: 0, d1Min: 13, d1Max: 13, firstCIdx: -1, viewIdx: -1 });
  // Pass 3 (S = 14): interleaved shards across cLen=1,2,3,4,0 so every split gets covered quickly!
  for (let fc = 0; fc < 8; fc++) {
    workQueue.push({ S: 14, cLen: 1, d1Min: 13, d1Max: 13, firstCIdx: fc, viewIdx: -1 });
    workQueue.push({ S: 14, cLen: 2, d1Min: 12, d1Max: 12, firstCIdx: fc, viewIdx: -1 });
    workQueue.push({ S: 14, cLen: 3, d1Min: 11, d1Max: 11, firstCIdx: fc, viewIdx: -1 });
    workQueue.push({ S: 14, cLen: 4, d1Min: 10, d1Max: 10, firstCIdx: fc, viewIdx: -1 });
    if (fc < 6) workQueue.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: fc });
  }
  // Deferred S=13 cLen=5 (only if S=14 completes!)
  for (let fc = 0; fc < 8; fc++) workQueue.push({ S: 14, cLen: 5, d1Min: 8, d1Max: 9, firstCIdx: fc, viewIdx: -1 });`
);

// 3. Replace solveSet with clean S=13 sweep + fair S=14 priority scheduler
src = src.replace(
  `  // Pass 1.5: Cheap quick-win sweep on <=16-move cubes (S=13 takes only ~0.15-0.4M nodes with 3-axis pruning!)
  for (const task of tasks) {
    if (task.bestLen <= 16 && task.bestLen > 14) {
      while (setNodes < totalSetBudget && task.workIdx < task.workQueue.length && task.workQueue[task.workIdx].S === 13) {
        const item = task.workQueue[task.workIdx++];
        if (task.bestLen <= 14) { task.done = true; break; }
        setNodes += runWorkItem(task, item, Math.min(totalSetBudget - setNodes, 2_000_000));
      }
    }
  }

  // Pass 2: Fair value-aware priority scheduler across S = 13, 14, 15
  while (setNodes < totalSetBudget) {
    let bestIdx = -1;
    let bestKey = -1e9;
    let bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      const nextS = t.workQueue[t.workIdx].S;
      // Strongly prioritize >=19 (100% chance of <=18!), then 18, then 17, then 16;
      // prefer cheaper nextS and cubes that have spent fewer nodes so no single cube starves others.
      const lenWeight = t.bestLen >= 19 ? 2050 : t.bestLen === 18 ? 1850 : t.bestLen === 17 ? 1700 : t.bestLen * 100;
      const key = lenWeight - (nextS - 13) * 85 - Math.floor(t.nodesUsed / 1_000_000) * 12;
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
    // Generous per-shard cap (since S=14/15 are sharded into 8/6 slices!)
    const cap = Math.min(rem, 4_000_000);
    setNodes += runWorkItem(t, item, cap);
  }`,
  `  // Pass 2: Exhaust S = 13 (cLen = 3,2,1,4,0) on ALL cubes with bestLen >= 16!
  // With 3-axis + corner pruning, ALL of S=13 (cLen=0..4) takes only ~0.7M (16), ~2.1M (17), ~3.3M (18), ~4.4M (19).
  // Process hardest cubes first (highest bestLen) so any 19->18 or 18->17 drop happens immediately!
  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestLen = -1;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 15 || t.workIdx >= t.workQueue.length) continue;
      if (t.workQueue[t.workIdx].S === 13 && t.bestLen > bestLen) {
        bestLen = t.bestLen;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
    setNodes += runWorkItem(t, item, Math.min(totalSetBudget - setNodes, 4_000_000));
  }

  // Pass 3: Fair value-aware priority scheduler across S = 14, 15 (and remaining S=13 on bestLen=15)
  // Balances hardest cubes (>=19, 18, 17) while preventing any single stubborn cube from starving others!
  while (setNodes < totalSetBudget) {
    let bestIdx = -1;
    let bestKey = -1e9;
    let bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      const nextS = t.workQueue[t.workIdx].S;
      const lenWeight = t.bestLen >= 19 ? 1960 : t.bestLen === 18 ? 1850 : t.bestLen === 17 ? 1730 : t.bestLen === 16 ? 1600 : 1400;
      const key = lenWeight - (nextS - 14) * 140 - Math.floor(t.nodesUsed / 1_000_000) * 14;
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
    const cap = Math.min(rem, 4_000_000);
    setNodes += runWorkItem(t, item, cap);
  }`
);

// Test budgets 65M and 80M on practice + 3 OOS sets at 75M
src = src.replace(
  'for (const budget of [50_000_000, 70_000_000]) {',
  'for (const budget of [65_000_000, 80_000_000]) {'
);
src = src.replace(
  'solveSet(tasks, 65_000_000);',
  'solveSet(tasks, 75_000_000);'
);
src = src.replace(
  'OOS-${setNum} (65M)',
  'OOS-${setNum} (75M)'
);

writeFileSync('scratch/exp_stage4b_run.ts', src);
