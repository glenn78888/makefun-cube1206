// Stage 8 Speedup Benchmark (goal: keep 832,254 Practice + ~839k OOS, drop runtime from 14.3-16.1s -> ~11.5-13.0s!):
// 1) initTables: precompute tmcT[(m*16+sym)*N_TWIST + tw] (1.26MB, <2ms) for single-lookup L1 expandLayer & cornerPrun 8->9
// 2) searchP1Fast:
//    - Dedicated remTotal === 10 path: lazy syncAux(pos) ONCE on first surviving child, then direct 1-step transition to searchP1 (zero nextPos path writes/reads!)
//    - Dedicated rem >= 6 fast loop (zero minUdPrun/prun branch!) and rem >= 8 (zero udFmdLim check!)
// 3) Check exact minimum budget (38.5M..41M) for 832,254 + check sharded S=13 c0 (viewOrder6) on Practice + 5 OOS sets!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('main.ts', 'utf8');

src = src.replace(
  "import { join } from 'node:path';",
  "import { join } from 'node:path';\nimport { generate } from '../kit/program/generator/subject/generate.mjs';"
);

// 1. Add tmcT optimization to initTables
const oldTmT = `  // Transposed twist tables for L1-cache sequential m-outer layer expansion
  const tmT = new Uint16Array(18 * N_TWIST);
  for (let tw = 0; tw < N_TWIST; tw++) for (let m = 0; m < 18; m++) tmT[m * N_TWIST + tw] = twistMove[tw * 18 + m];
  const tcT = new Uint16Array(16 * N_TWIST);
  for (let tw = 0; tw < N_TWIST; tw++) for (let s = 0; s < 16; s++) tcT[s * N_TWIST + tw] = twistConj[tw * 16 + s];`;

const newTmcT = `  // Precomputed combined move+conj table tmcT[(m*16+sym)*N_TWIST + tw] (1.26MB, <3ms) for 1-lookup L1 layer expansion
  const tmcT = new Uint16Array(18 * 16 * N_TWIST);
  for (let m = 0; m < 18; m++) {
    for (let s = 0; s < 16; s++) {
      const off = (m * 16 + s) * N_TWIST;
      for (let tw = 0; tw < N_TWIST; tw++) tmcT[off + tw] = twistConj[twistMove[tw * 18 + m] * 16 + s];
    }
  }`;
if (!src.includes(oldTmT)) throw new Error('oldTmT not found');
src = src.replace(oldTmT, newTmcT);

src = src.replace(
  `          const nbase = nc * N_TWIST, mOff = m * N_TWIST, symOff = sym * N_TWIST;
          const smask = fss[nc];
          if (smask === 1) {
            for (let k = 0; k < cnt; k++) {
              const nidx = nbase + tcT[symOff + tmT[mOff + twList[k]]];
              dstBit[nidx >>> 5] |= 1 << nidx;
            }
          } else {
            for (let k = 0; k < cnt; k++) {
              const ntw = tcT[symOff + tmT[mOff + twList[k]]];`,
  `          const nbase = nc * N_TWIST, msOff = (m * 16 + sym) * N_TWIST;
          const smask = fss[nc];
          if (smask === 1) {
            for (let k = 0; k < cnt; k++) {
              const nidx = nbase + tmcT[msOff + twList[k]];
              dstBit[nidx >>> 5] |= 1 << nidx;
            }
          } else {
            for (let k = 0; k < cnt; k++) {
              const ntw = tmcT[msOff + twList[k]];`
);

src = src.replace(
  `        const nbase = nc * N_TWIST, mOff = m * N_TWIST, symOff = sym * N_TWIST, smask = cSelfSym[nc];
        if (smask === 1) {
          for (let k = 0; k < cnt; k++) {
            const nidx = nbase + tcT[symOff + tmT[mOff + cpTwList[k]]];
            if (cpPrun[nidx] === 10) cpPrun[nidx] = 9;
          }
        } else {
          for (let k = 0; k < cnt; k++) {
            const ntw = tcT[symOff + tmT[mOff + cpTwList[k]]];`,
  `        const nbase = nc * N_TWIST, msOff = (m * 16 + sym) * N_TWIST, smask = cSelfSym[nc];
        if (smask === 1) {
          for (let k = 0; k < cnt; k++) {
            const nidx = nbase + tmcT[msOff + cpTwList[k]];
            if (cpPrun[nidx] === 10) cpPrun[nidx] = 9;
          }
        } else {
          for (let k = 0; k < cnt; k++) {
            const ntw = tmcT[msOff + cpTwList[k]];`
);

// 2. Optimize searchP1Fast with:
//    - Specialized remTotal === 10 (lazy syncAux(pos) ONCE on first surviving child, direct 1-step into searchP1, zero nextPos writes!)
//    - Specialized rem >= 6 (no prun/minUdPrun check!) & rem >= 8 (no fmd check!)
const sp1fStart = src.indexOf('function searchP1Fast(');
const sp1fEnd = src.indexOf('function shiftDfs(');
if (sp1fStart < 0 || sp1fEnd < 0) throw new Error('sp1f bounds not found');

const fastSp1f = `function searchP1Fast(c0: number, s0: number, t0: number, depth: number, lastFace: number): void {
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  if (remTotal <= 9 || depth <= 1) {
    const pos = gCurD1 - depth;
    syncAux(pos);
    searchP1(c0, s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], depth, lastFace);
    return;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return;
  const fm = fsMove, tm = twistMove, tc = twistConj;
  const smult = SYM_MULT, mFace = MOVE_FACE;

  const moves = P1_NEXT_MOVES[lastFace];
  const mLen = moves.length;
  const lf16 = lastFace * 16;
  const symM0 = P1_SYM_M0[lf16 + s0];
  const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
  const pos = gCurD1 - depth;

  if (remTotal === 10) {
    // Border ply: next call enters searchP1 (remTotal === 9)!
    // Lazily sync aux to \`pos\` ONCE on the first child surviving axis 0, then step 1 move directly into searchP1!
    const udBit = rem <= 6 ? isLe6 : rem === 7 ? isLe7 : rem === 8 ? isLe8 : isLe9;
    const minUdPrun = rem < 6 ? 6 - rem : 0;
    const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;
    const prun = fsTwistPrun;
    let synced = false;
    let c1_18 = 0, t1_18 = 0, s1_16 = 0, symM1!: Uint8Array;
    let c2_18 = 0, t2_18 = 0, s2_16 = 0, symM2!: Uint8Array;
    let cp18 = 0;
    const cpm = cpermMove, mA1 = moveURF3, mA2 = moveURF3Inv;

    for (let i = 0; i < mLen; i++) {
      const fsm0 = fm[c0_18 + symM0[i]];
      if (fsm0 > udFmdLim) continue;
      const nc0 = (fsm0 >>> 4) & 0xffff;
      const m = moves[i];
      const ns0 = smult[s0_16 + (fsm0 & 15)];
      const nt0 = tm[t0_18 + m];
      const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;

      if (!synced) {
        syncAux(pos);
        c1_18 = c1Path[pos] * 18; t1_18 = t1Path[pos] * 18; s1_16 = s1Path[pos] * 16; symM1 = P1_SYM_M1[lf16 + s1Path[pos]];
        c2_18 = c2Path[pos] * 18; t2_18 = t2Path[pos] * 18; s2_16 = s2Path[pos] * 16; symM2 = P1_SYM_M2[lf16 + s2Path[pos]];
        cp18 = cpPath[pos] * 18;
        synced = true;
      }
      const fsm1 = fm[c1_18 + symM1[i]];
      const fsm2 = fm[c2_18 + symM2[i]];
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      searchP1(
        nc0, ns0, nt0,
        (fsm1 >>> 4) & 0xffff, smult[s1_16 + (fsm1 & 15)], tm[t1_18 + mA1[m]],
        (fsm2 >>> 4) & 0xffff, smult[s2_16 + (fsm2 & 15)], tm[t2_18 + mA2[m]],
        cpm[cp18 + m], rem, mFace[m]
      );
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
    return;
  }

  if (rem >= 8) {
    if (rem <= 9) {
      const udBit = rem === 8 ? isLe8 : isLe9;
      for (let i = 0; i < mLen; i++) {
        const fsm0 = fm[c0_18 + symM0[i]];
        const nc0 = (fsm0 >>> 4) & 0xffff;
        const m = moves[i];
        const ns0 = smult[s0_16 + (fsm0 & 15)];
        const nt0 = tm[t0_18 + m];
        const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
        if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        p1Moves[pos] = m;
        if (pos < gSsValid) gSsValid = pos;
        if (pos < gAuxValid) gAuxValid = pos;
        searchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
        if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
      }
    } else {
      for (let i = 0; i < mLen; i++) {
        const m = moves[i];
        const fsm0 = fm[c0_18 + symM0[i]];
        p1Moves[pos] = m;
        if (pos < gSsValid) gSsValid = pos;
        if (pos < gAuxValid) gAuxValid = pos;
        searchP1Fast((fsm0 >>> 4) & 0xffff, smult[s0_16 + (fsm0 & 15)], tm[t0_18 + m], rem, mFace[m]);
        if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
      }
    }
  } else if (rem >= 6) {
    const udBit = rem === 6 ? isLe6 : isLe7;
    const udFmdLim = ((rem + 1) << 20) - 1;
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
      searchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  } else {
    const udBit = isLe6;
    const prun = fsTwistPrun;
    const minUdPrun = 6 - rem;
    const udFmdLim = ((rem + 1) << 20) - 1;
    for (let i = 0; i < mLen; i++) {
      const fsm0 = fm[c0_18 + symM0[i]];
      if (fsm0 > udFmdLim) continue;
      const nc0 = (fsm0 >>> 4) & 0xffff;
      const m = moves[i];
      const ns0 = smult[s0_16 + (fsm0 & 15)];
      const nt0 = tm[t0_18 + m];
      const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      if (pos < gAuxValid) gAuxValid = pos;
      searchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  }
}

`;

src = src.slice(0, sp1fStart) + fastSp1f + src.slice(sp1fEnd);

// Replace entry point with clean benchmark of initTables + Practice 39M..41M + 5 OOS sets!
const entryIdx = src.lastIndexOf('\ninitTables();');
if (entryIdx < 0) throw new Error('entryIdx not found');

const harness = `
const tI0 = performance.now();
initTables();
const tI1 = performance.now();
console.log(\`initTables: \${(tI1 - tI0).toFixed(0)}ms rss=\${(process.memoryUsage().rss / 1048576).toFixed(0)}MB\`);

const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const prCubes = manifest.instances.map((inst: any) => ({
  id: inst.id,
  cube: fromFacelets(readFileSync(join('kit/practice/input', inst.id, 'cube.txt'), 'utf8').trim()),
  par: inst.key.par,
  L: inst.key.L,
}));

// Also test sharded S=13 c0 (viewOrder6) vs unsharded S=13 c0
function makeCubeTaskShardS13c0(id: string, cube: Cubie): CubeTask {
  const t = makeCubeTask(id, cube);
  const hs = t.viewCubies.map(viewH1);
  const fwd = [0, 2, 4].sort((a, b) => hs[b] - hs[a] || a - b);
  const inv = [1, 3, 5].sort((a, b) => hs[b] - hs[a] || a - b);
  const vo6 = [...fwd, ...inv];
  const idx = t.workQueue.findIndex((x) => x.S === 13 && x.cLen === 0);
  if (idx >= 0) {
    t.workQueue.splice(idx, 1, ...vo6.map((v) => ({ S: 13, cLen: 0, d1Min: 13, d1Max: 13, firstCIdx: -1, viewIdx: v })));
  }
  return t;
}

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

function evalSet(items: any[], budget: number, shardS13c0: boolean) {
  const tasks = items.map((c) => shardS13c0 ? makeCubeTaskShardS13c0(c.id, c.cube) : makeCubeTask(c.id, c.cube));
  const ta = performance.now();
  solveSet(tasks, budget);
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

for (const shard of [false, true]) {
  console.log(\`=== shardS13c0=\${shard} ===\`);
  for (const b of [37_000_000, 38_500_000, 39_500_000, 40_500_000, 41_000_000]) {
    const r = evalSet(prCubes, b, shard);
    console.log(\`  PR \${(b/1e6).toFixed(1)}M: score=\${r.score} solve=\${r.dt.toFixed(0)}ms total=\${(r.dt + tI1 - tI0).toFixed(0)}ms nps=\${Math.round(b/(r.dt/1000))}\`);
    if (b === 39_500_000 || b === 40_500_000) console.log('    ' + r.info);
  }
  let sum = 0, maxDt = 0;
  const scs: number[] = [];
  for (let s = 0; s < 5; s++) {
    const r = evalSet(oosSets[s], 39_500_000, shard);
    sum += r.score; scs.push(r.score); if (r.dt > maxDt) maxDt = r.dt;
  }
  console.log(\`  OOS 39.5M MEAN=\${Math.round(sum/5)} [\${scs.join(', ')}] maxSolve=\${maxDt.toFixed(0)}ms\`);
}
`;

writeFileSync('scratch/bench_stage8_run.ts', src.slice(0, entryIdx) + harness);
