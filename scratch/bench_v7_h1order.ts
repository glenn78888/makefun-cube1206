// Benchmark descending-h1 orthogonal view ordering (Option A vs Option B)
// on Clean Mode B (3.39M nps, 1.05s init) + Fair-Share Dual-Queue Scheduler
// across Practice (36M, 39M, 41M, 43M) + 5 independent OOS sets (41M)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/clean_modeB_run.ts', 'utf8');
src = src.replace(
  "import { join } from 'node:path';",
  "import { join } from 'node:path';\nimport { generate } from '../kit/program/generator/subject/generate.mjs';"
);

const ssIdx = src.indexOf('function solveSet(');
if (ssIdx < 0) throw new Error('solveSet not found');

const harness = `
function viewH1(vc: Cubie): number {
  const fl = getFlip(vc), sl = getSlice(vc.ep), tw = getTwist(vc);
  const fsm = fsRawToSym[fl * N_SLICE + sl];
  const idx0 = (fsm >>> 4) * N_TWIST + twistConj[tw * 16 + (fsm & 15)];
  if ((isLe6[idx0 >>> 5] & (1 << idx0)) !== 0) {
    const pv = (fsTwistPrun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15;
    return pv > 0 ? 6 - pv : 6;
  }
  if ((isLe7[idx0 >>> 5] & (1 << idx0)) !== 0) return 7;
  if ((isLe8[idx0 >>> 5] & (1 << idx0)) !== 0) return 8;
  if ((isLe9[idx0 >>> 5] & (1 << idx0)) !== 0) return 9;
  return 10;
}

interface DualTask extends CubeTask {
  c5Queue: WorkItem[];
  c5Idx: number;
  primaryViews: Set<number>;
}

function makeDualTaskOpt(id: string, cube: Cubie, opt: number): DualTask {
  const base = makeCubeTask(id, cube);
  const hs = base.viewCubies.map(viewH1);
  let primary: number[];
  let secondary: number[];
  if (opt === 1) {
    // Option A: forward views [0,2,4] sorted by desc h1, then inverse views [1,3,5] sorted by desc h1
    primary = [0, 2, 4].sort((a, b) => hs[b] - hs[a] || a - b);
    secondary = [1, 3, 5].sort((a, b) => hs[b] - hs[a] || a - b);
  } else {
    // Option B: highest-h1 view per axis (covering all 3 orthogonal G1 subgroups!) sorted by desc h1, then other 3 sorted by desc h1
    primary = [];
    secondary = [];
    for (let ax = 0; ax < 3; ax++) {
      const f = ax * 2, r = ax * 2 + 1;
      if (hs[r] > hs[f]) { primary.push(r); secondary.push(f); }
      else { primary.push(f); secondary.push(r); }
    }
    primary.sort((a, b) => hs[b] - hs[a] || a - b);
    secondary.sort((a, b) => hs[b] - hs[a] || a - b);
  }
  const order6 = [...primary, ...secondary];

  const mainQ: WorkItem[] = [];
  const c5Q: WorkItem[] = [];
  for (const it of base.workQueue) {
    if (it.S === 13 && it.cLen === 5) c5Q.push(it);
    else if ((it.S === 14 || it.S === 15) && it.cLen === 0) continue; // rebuild in order6!
    else mainQ.push(it);
  }
  // Insert S=14 cLen=0 right after S=13 c4, and S=15 cLen=0 right before S=15 c1
  const s14Pos = mainQ.findIndex((x) => x.S === 14);
  const s14Items = order6.map((v) => ({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v }));
  mainQ.splice(s14Pos >= 0 ? s14Pos : mainQ.length, 0, ...s14Items);
  const s15Pos = mainQ.findIndex((x) => x.S === 15);
  const s15Items = order6.map((v) => ({ S: 15, cLen: 0, d1Min: 15, d1Max: 15, firstCIdx: -1, viewIdx: v }));
  mainQ.splice(s15Pos >= 0 ? s15Pos : mainQ.length, 0, ...s15Items);

  base.workQueue = mainQ;
  return { ...base, c5Queue: c5Q, c5Idx: 0, primaryViews: new Set(primary) };
}

function solveSetOpt(tasks: DualTask[], totalSetBudget: number, c5Before14On19: boolean): void {
  let setNodes = 0;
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

  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestUseC5 = false, bestKey = -1e9, bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14) continue;
      const u100k = Math.floor(t.nodesUsed / 100_000);
      const lenWeight = t.bestLen >= 19 ? 2280 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const nodePen = u100k * 2; // 20 per 1M nodes: fair proportional share!

      if (t.workIdx < t.workQueue.length) {
        const item = t.workQueue[t.workIdx];
        const nextS = item.S;
        let sPen: number;
        if (nextS === 13) sPen = 0;
        else if (nextS === 14 && item.cLen === 0) {
          const isSec = !t.primaryViews.has(item.viewIdx);
          if (t.bestLen >= 19) sPen = c5Before14On19 ? (isSec ? 140 : 100) : (isSec ? 130 : 40);
          else sPen = isSec ? 130 : 0; // On <=18, S=13 c0..4 and primary S=14 c0 form ONE equal-EV fair band!
        } else {
          sPen = (nextS - 13) * 150 + 40;
        }
        const key = lenWeight - sPen - nodePen;
        if (key > bestKey || (key === bestKey && t.nodesUsed < bestNodes)) {
          bestKey = key; bestNodes = t.nodesUsed; bestIdx = i; bestUseC5 = false;
        }
      }

      const finishedS13c4 = t.workIdx >= t.workQueue.length || t.workQueue[t.workIdx].S >= 14;
      if (finishedS13c4 && t.bestLen >= 17 && t.c5Idx < t.c5Queue.length) {
        const cPen = t.bestLen >= 19 ? (c5Before14On19 ? 40 : 90) : 80;
        const key = lenWeight - cPen - nodePen;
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

function evalRun(items: any[], budget: number, opt: number, c5On19: boolean) {
  const tasks = items.map((c) => makeDualTaskOpt(c.id, c.cube, opt));
  const ta = performance.now();
  solveSetOpt(tasks, budget, c5On19);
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

for (const [label, opt, c5On19] of [
  ['OptA (fwd desc-h1) + c5-first on >=19', 1, true],
  ['OptB (best/axis desc-h1) + c5-first on >=19', 2, true],
  ['OptA (fwd desc-h1) + S14c0-first on >=19', 1, false],
  ['OptB (best/axis desc-h1) + S14c0-first on >=19', 2, false],
] as [string, number, boolean][]) {
  console.log(\`=== \${label} ===\`);
  for (const b of [36_000_000, 39_000_000, 41_000_000, 43_000_000]) {
    const r = evalRun(prCubes, b, opt, c5On19);
    console.log(\`  PR \${b/1e6}M: score=\${r.score} solve=\${r.dt.toFixed(0)}ms nps=\${Math.round(b/(r.dt/1000))}\`);
    if (b === 41_000_000 || r.score >= 832254) console.log('    ' + r.info);
  }
  let sum = 0, maxDt = 0;
  const scs: number[] = [];
  for (let s = 0; s < 5; s++) {
    const r = evalRun(oosSets[s], 41_000_000, opt, c5On19);
    sum += r.score; scs.push(r.score); if (r.dt > maxDt) maxDt = r.dt;
  }
  console.log(\`  OOS 41M MEAN=\${Math.round(sum/5)} [\${scs.join(', ')}] maxSolve=\${maxDt.toFixed(0)}ms\`);
}
`;

writeFileSync('scratch/bench_v7_h1order_run.ts', src.slice(0, ssIdx) + harness);
