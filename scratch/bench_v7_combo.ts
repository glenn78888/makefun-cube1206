// Stage 7b:
// 1) Engine micro-opts on top of Mode B:
//    - Split rem>=6 fast loop in tlSearchP1Fast (no minUdPrun/prun branch) & rem>=8 (no fmd check)
//    - 7-arg Smi-packed tlSearchP1 (cs0, t0, cs1, cs2, t12, cp, dlf) + boolean abort return
// 2) Exact Combinatorial Yield-per-Node Dual-Queue Scheduler:
//    - bestLen >= 19: S=13 c5 (75.3 paths/node!) BEFORE S=14 c0 (46.6 paths/node)
//    - bestLen === 18: S=14 c0 [0,2,4] (13.4 paths/node!) BEFORE S=13 c5 (11.8 paths/node) BEFORE S=14 c0 [1,3,5]
// Benchmark across Practice (33M, 38M, 41M, 43M, 45M) + 5 independent OOS sets (41M, 43M)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/clean_modeB_run.ts', 'utf8');

src = src.replace(
  "import { join } from 'node:path';",
  "import { join } from 'node:path';\nimport { generate } from '../kit/program/generator/subject/generate.mjs';"
);

// Replace tlSearchP1FullD2, tlSearchP1, tlSearchP1Fast with 7-arg Smi-packed + boolean abort + rem>=6 fast path!
const fnStart = src.indexOf('function tlSearchP1FullD2(');
const fnEnd = src.indexOf('function tlShiftDfs(');
if (fnStart < 0 || fnEnd < 0) throw new Error('fn bounds not found');

const fastP1Block = `function tlSearchP1FullD2(
  c0: number, s0: number, t0: number,
  c1: number, s1: number, t1: number,
  c2: number, s2: number, t2: number,
  cp: number, lastFace: number, remTotal: number
): boolean {
  let mask = fsMaskD1[c0];
  if (mask === 0) return false;
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2, smult = SYM_MULT, smInv = SYM_MOVE_INV;
  const mA1 = moveURF3, mA2 = moveURF3Inv, mFace = MOVE_FACE;

  const pos = gCurD1 - 2;
  const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16, s0_18 = s0 * 18, lf18 = lastFace * 18;
  const c1_18 = c1 * 18, t1_18 = t1 * 18, s1_16 = s1 * 16, s1_18 = s1 * 18;
  const c2_18 = c2 * 18, t2_18 = t2 * 18, s2_16 = s2 * 16, s2_18 = s2 * 18;
  const cp18 = cp * 18;
  if (remTotal <= 9) {
    const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
    const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
    const exFmdLim = remTotal < MAX_FMD ? ((remTotal + 1) << 20) - 1 : 0x7fffffff;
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
      if (fsm1 > exFmdLim) continue;
      const nc1 = (fsm1 >>> 4) & 0xffff;
      const ns1 = smult[s1_16 + (fsm1 & 15)];
      const nt1 = tm[t1_18 + mA1[m]];
      const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
      if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

      const fsm2 = fm[c2_18 + sm2[s2_18 + m]];
      if (fsm2 > exFmdLim) continue;
      const nc2 = (fsm2 >>> 4) & 0xffff;
      const ns2 = smult[s2_16 + (fsm2 & 15)];
      const nt2 = tm[t2_18 + mA2[m]];
      const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
      if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

      const nCp = cpm[cp18 + m];
      if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      tlFinishDepth1(ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, nCp, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return true;
    }
  } else {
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
      if (pos < gSsValid) gSsValid = pos;
      tlFinishDepth1(
        ns0, nt0,
        (fsm1 >>> 4) & 0xffff, smult[s1_16 + (fsm1 & 15)], tm[t1_18 + mA1[m]],
        (fsm2 >>> 4) & 0xffff, smult[s2_16 + (fsm2 & 15)], tm[t2_18 + mA2[m]],
        nCp, mFace[m]
      );
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return true;
    }
  }
  return false;
}

// 7-argument Smi-packed tlSearchP1 (zero stack spill on ARM64!):
// cs0=(c0<<4)|s0, t0, cs1=(c1<<4)|s1, cs2=(c2<<4)|s2, t12=(t1<<12)|t2, cp, dlf=(depth<<3)|lastFace
function tlSearchP1(
  cs0: number, t0: number,
  cs1: number, cs2: number, t12: number,
  cp: number, dlf: number
): boolean {
  const depth = dlf >>> 3, lastFace = dlf & 7;
  const c0 = cs0 >>> 4, s0 = cs0 & 15;
  if (depth === 0) {
    if (c0 === 0 && t0 === 0) {
      tlEnterP2(cp, lastFace);
      return gLocalNodes > gNodeLimit || gCurS >= gBestLen;
    }
    return false;
  }
  const c1 = cs1 >>> 4, s1 = cs1 & 15, t1 = t12 >>> 12;
  const c2 = cs2 >>> 4, s2 = cs2 & 15, t2 = t12 & 4095;
  if (depth === 1) {
    if (c0 === DEPTH1_CLS && twistConj[t0 * 16 + s0] === DEPTH1_TWIST) {
      tlFinishDepth1(s0, t0, c1, s1, t1, c2, s2, t2, cp, lastFace);
      return gLocalNodes > gNodeLimit || gCurS >= gBestLen;
    }
    return false;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return true;
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  if (rem === 1) {
    return tlSearchP1FullD2(c0, s0, t0, c1, s1, t1, c2, s2, t2, cp, lastFace, remTotal);
  }

  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const smult = SYM_MULT, mA1 = moveURF3, mA2 = moveURF3Inv, mFace = MOVE_FACE;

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
  const pos = gCurD1 - depth;
  const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
  const minUdPrun = rem < 6 ? 6 - rem : 0;
  const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;
  const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
  const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
  const exFmdLim = remTotal < MAX_FMD ? ((remTotal + 1) << 20) - 1 : 0x7fffffff;
  const remSh = rem << 3;

  for (let i = 0; i < mLen; i++) {
    const fsm0 = fm[c0_18 + symM0[i]];
    if (fsm0 > udFmdLim) continue;
    const nc0 = (fsm0 >>> 4) & 0xffff;
    const m = moves[i];
    const ns0 = smult[s0_16 + (fsm0 & 15)];
    const nt0 = tm[t0_18 + m];
    if (rem <= 9) {
      const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
    }

    const fsm1 = fm[c1_18 + symM1[i]];
    if (fsm1 > exFmdLim) continue;
    const nc1 = (fsm1 >>> 4) & 0xffff;
    const ns1 = smult[s1_16 + (fsm1 & 15)];
    const nt1 = tm[t1_18 + mA1[m]];
    const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
    if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

    const fsm2 = fm[c2_18 + symM2[i]];
    if (fsm2 > exFmdLim) continue;
    const nc2 = (fsm2 >>> 4) & 0xffff;
    const ns2 = smult[s2_16 + (fsm2 & 15)];
    const nt2 = tm[t2_18 + mA2[m]];
    const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
    if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

    const nCp = cpm[cp18 + m];
    if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

    p1Moves[pos] = m;
    if (pos < gSsValid) gSsValid = pos;
    if (tlSearchP1((nc0 << 4) | ns0, nt0, (nc1 << 4) | ns1, (nc2 << 4) | ns2, (nt1 << 12) | nt2, nCp, remSh | mFace[m])) return true;
  }
  return false;
}

function tlSearchP1Fast(c0: number, s0: number, t0: number, depth: number, lastFace: number): boolean {
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  if (remTotal <= 9 || depth <= 1) {
    const pos = gCurD1 - depth;
    tlSyncAux(pos);
    return tlSearchP1(
      (c0 << 4) | s0, t0,
      (c1Path[pos] << 4) | s1Path[pos], (c2Path[pos] << 4) | s2Path[pos],
      (t1Path[pos] << 12) | t2Path[pos], cpPath[pos], (depth << 3) | lastFace
    );
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return true;
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const smult = SYM_MULT, mFace = MOVE_FACE;

  const moves = P1_NEXT_MOVES[lastFace];
  const mLen = moves.length;
  const symM0 = P1_SYM_M0[lastFace * 16 + s0];
  const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
  const pos = gCurD1 - depth;
  const nextPos = pos + 1;

  if (rem <= 9) {
    const nextIsBorder = remTotal === 10;
    if (rem >= 6) {
      // Fast path for rem = 6, 7, 8, 9 (~99% of tlSearchP1Fast calls!): ZERO prun/minUdPrun checks!
      const udBit = rem === 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
      const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;
      const remSh = rem << 3;
      for (let i = 0; i < mLen; i++) {
        const fsm0 = fm[c0_18 + symM0[i]];
        if (fsm0 > udFmdLim) continue;
        const nc0 = (fsm0 >>> 4) & 0xffff;
        const m = moves[i];
        const ns0 = smult[s0_16 + (fsm0 & 15)];
        const nt0 = tm[t0_18 + m];
        const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
        if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;

        p1Moves[pos] = m;
        if (pos < gSsValid) gSsValid = pos;
        if (pos < gAuxValid) gAuxValid = pos;
        if (nextIsBorder) {
          tlSyncAux(nextPos);
          if (tlSearchP1(
            (nc0 << 4) | ns0, nt0,
            (c1Path[nextPos] << 4) | s1Path[nextPos], (c2Path[nextPos] << 4) | s2Path[nextPos],
            (t1Path[nextPos] << 12) | t2Path[nextPos], cpPath[nextPos], remSh | mFace[m]
          )) return true;
        } else {
          if (tlSearchP1Fast(nc0, ns0, nt0, rem, mFace[m])) return true;
        }
      }
    } else {
      const udFmdLim = ((rem + 1) << 20) - 1;
      const minUdPrun = 6 - rem;
      const remSh = rem << 3;
      for (let i = 0; i < mLen; i++) {
        const fsm0 = fm[c0_18 + symM0[i]];
        if (fsm0 > udFmdLim) continue;
        const nc0 = (fsm0 >>> 4) & 0xffff;
        const m = moves[i];
        const ns0 = smult[s0_16 + (fsm0 & 15)];
        const nt0 = tm[t0_18 + m];
        const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
        if ((le6[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        if (((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;

        p1Moves[pos] = m;
        if (pos < gSsValid) gSsValid = pos;
        if (pos < gAuxValid) gAuxValid = pos;
        if (nextIsBorder) {
          tlSyncAux(nextPos);
          if (tlSearchP1(
            (nc0 << 4) | ns0, nt0,
            (c1Path[nextPos] << 4) | s1Path[nextPos], (c2Path[nextPos] << 4) | s2Path[nextPos],
            (t1Path[nextPos] << 12) | t2Path[nextPos], cpPath[nextPos], remSh | mFace[m]
          )) return true;
        } else {
          if (tlSearchP1Fast(nc0, ns0, nt0, rem, mFace[m])) return true;
        }
      }
    }
  } else {
    for (let i = 0; i < mLen; i++) {
      const m = moves[i];
      const fsm0 = fm[c0_18 + symM0[i]];
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      if (pos < gAuxValid) gAuxValid = pos;
      if (tlSearchP1Fast((fsm0 >>> 4) & 0xffff, smult[s0_16 + (fsm0 & 15)], tm[t0_18 + m], rem, mFace[m])) return true;
    }
  }
  return false;
}

`;

src = src.slice(0, fnStart) + fastP1Block + src.slice(fnEnd);

// Replace solveSet + benchmark harness with Dual-Queue Combinatorial Scheduler!
const ssIdx = src.indexOf('function solveSet(');
if (ssIdx < 0) throw new Error('solveSet not found');

const dualQueueHarness = `
interface DualTask extends CubeTask {
  c5Queue: WorkItem[];
  c5Idx: number;
}

function makeDualTask(id: string, cube: Cubie): DualTask {
  const base = makeCubeTask(id, cube);
  const mainQ: WorkItem[] = [];
  const c5Q: WorkItem[] = [];
  for (const it of base.workQueue) {
    if (it.S === 13 && it.cLen === 5) c5Q.push(it);
    else mainQ.push(it);
  }
  base.workQueue = mainQ;
  return { ...base, c5Queue: c5Q, c5Idx: 0 };
}

function solveSetDual(tasks: DualTask[], totalSetBudget: number): void {
  let setNodes = 0;
  // Pass 1: Exhaust S <= 12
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

  // Unified combinatorial yield-per-node priority scheduler:
  // Once S=13 c0..4 finishes on a cube, both mainQueue (S=14 c0 [0,2,4,1,3,5], ...) and c5Queue (S=13 c5) compete by exact EV:
  // - bestLen >= 19: S=13 c5 (d2<=5, 75.3 paths/node) beats S=14 c0 (d2<=4, 46.6 paths/node)!
  // - bestLen === 18: S=14 c0 [0,2,4] (d2<=3, 13.4 paths/node) beats S=13 c5 (d2<=4, 11.8 paths/node) beats S=14 c0 [1,3,5]!
  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestUseC5 = false, bestKey = -1e9, bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14) continue;
      const mUsed = Math.floor(t.nodesUsed / 1_000_000);
      const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;

      // Candidate A: next item in mainQueue
      if (t.workIdx < t.workQueue.length) {
        const item = t.workQueue[t.workIdx];
        const nextS = item.S;
        let sPen: number;
        if (nextS === 13) sPen = 0;
        else if (nextS === 14 && item.cLen === 0) {
          // 3 orthogonal forward axes [0,2,4] before inverse [1,3,5]
          const isInv = (item.viewIdx & 1) === 1;
          sPen = t.bestLen >= 19 ? (isInv ? 130 : 100) : (isInv ? 150 : 60);
        } else {
          sPen = (nextS - 13) * 150 + 40;
        }
        const key = lenWeight - sPen - mUsed * 12;
        if (key > bestKey || (key === bestKey && t.nodesUsed < bestNodes)) {
          bestKey = key; bestNodes = t.nodesUsed; bestIdx = i; bestUseC5 = false;
        }
      }

      // Candidate B: next S=13 c5 shard (only eligible after S=13 c0..4 are finished, and only for bestLen >= 17)
      const finishedS13c4 = t.workIdx >= t.workQueue.length || t.workQueue[t.workIdx].S >= 14;
      if (finishedS13c4 && t.bestLen >= 17 && t.c5Idx < t.c5Queue.length) {
        // For bestLen >= 19: cPen = 40 (beats S=14 c0's sPen=100!)
        // For bestLen <= 18: cPen = 110 (after S=14 c0 [0,2,4]'s sPen=60, before S=14 c0 [1,3,5]'s sPen=150!)
        const cPen = t.bestLen >= 19 ? 40 : 110;
        const key = lenWeight - cPen - mUsed * 12;
        if (key > bestKey || (key === bestKey && t.nodesUsed < bestNodes)) {
          bestKey = key; bestNodes = t.nodesUsed; bestIdx = i; bestUseC5 = true;
        }
      }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = bestUseC5 ? t.c5Queue[t.c5Idx++] : t.workQueue[t.workIdx++];
    const rem = totalSetBudget - setNodes;
    const itemCap = item.cLen === 0 ? 10_000_000 : 4_000_000;
    setNodes += runWorkItem(t, item, Math.min(rem, itemCap));
  }
}

const t0 = performance.now();
initTables();
console.log(\`initTables: \${(performance.now() - t0).toFixed(0)}ms rss=\${(process.memoryUsage().rss / 1048576).toFixed(0)}MB\`);

const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const prCubes = manifest.instances.map((inst: any) => ({
  id: inst.id,
  cube: fromFacelets(readFileSync(join('kit/practice/input', inst.id, 'cube.txt'), 'utf8').trim()),
  par: inst.key.par,
  L: inst.key.L,
}));

let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
const oosSets: any[][] = [];
for (let s = 1; s <= 5; s++) {
  const insts = Array.from({ length: 10 }, (_, k) => ({ id: 'o' + (k + 1), ...generate(rng) }));
  oosSets.push(insts.map((inst: any) => ({
    id: inst.id,
    cube: fromFacelets(inst.files['cube.txt'].trim()),
    par: inst.key.par,
    L: inst.key.L,
  })));
}

function evalDual(items: any[], budget: number) {
  const tasks = items.map((c) => makeDualTask(c.id, c.cube));
  const ta = performance.now();
  solveSetDual(tasks, budget);
  const dt = performance.now() - ta;
  let pts = 0;
  const info: string[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    const len = t.bestSol!.length;
    if (!isSolvedCubie(applyMovesCubie(t.cube, t.bestSol!))) throw new Error('BAD SOL');
    pts += 200 + 800 * Math.min(1, items[i].par / len) ** 2;
    info.push(\`\${t.id}:\${len}/\${items[i].L}(\${(t.nodesUsed/1e6).toFixed(2)}M)\`);
  }
  return { score: Math.round(pts * 100), dt, info: info.join(' ') };
}

for (const b of [33_000_000, 38_000_000, 41_000_000, 43_000_000, 45_000_000]) {
  const r = evalDual(prCubes, b);
  console.log(\`PR \${b/1e6}M: score=\${r.score} solve=\${r.dt.toFixed(0)}ms nps=\${Math.round(b/(r.dt/1000))}\`);
  console.log('  ' + r.info);
}

for (const b of [41_000_000, 43_000_000]) {
  let sum = 0, maxDt = 0;
  const scs: number[] = [];
  for (let s = 0; s < 5; s++) {
    const r = evalDual(oosSets[s], b);
    sum += r.score; scs.push(r.score); if (r.dt > maxDt) maxDt = r.dt;
  }
  console.log(\`OOS \${b/1e6}M MEAN=\${Math.round(sum/5)} [\${scs.join(', ')}] maxSolve=\${maxDt.toFixed(0)}ms\`);
}
`;

writeFileSync('scratch/bench_v7_combo_run.ts', src.slice(0, ssIdx) + dualQueueHarness);
