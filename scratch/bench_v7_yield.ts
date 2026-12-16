// Test 7-arg Smi-packed tlSearchP1 + boolean abort return
// AND compare 4 principled combinatorial workQueue orderings across Practice + 5 OOS sets (60 cubes) at 38M..44M (~12-14s)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/clean_modeB_run.ts', 'utf8');

// Add generate import
src = src.replace(
  "import { join } from 'node:path';",
  "import { join } from 'node:path';\nimport { generate } from '../kit/program/generator/subject/generate.mjs';"
);

// Replace benchmark bottom with 4-ordering comparison across Practice (38M, 40M, 42M, 44M) + 5 OOS sets (42M)!
const solveSetIdx = src.indexOf('function solveSet(');
if (solveSetIdx < 0) throw new Error('solveSet not found');

const harness = `
function buildQueueForOrder(cube: Cubie, id: string, order: number): CubeTask {
  const t = makeCubeTask(id, cube);
  const wq: WorkItem[] = [];
  // Pass 1 (S <= 12)
  for (let d1 = 0; d1 <= 12; d1++) wq.push({ S: d1, cLen: 0, d1Min: d1, d1Max: d1, firstCIdx: -1, viewIdx: -1 });
  wq.push({ S: 12, cLen: 1, d1Min: 0, d1Max: 11, firstCIdx: -1, viewIdx: -1 });
  wq.push({ S: 12, cLen: 2, d1Min: 0, d1Max: 10, firstCIdx: -1, viewIdx: -1 });
  wq.push({ S: 12, cLen: 3, d1Min: 0, d1Max: 9, firstCIdx: -1, viewIdx: -1 });
  wq.push({ S: 12, cLen: 4, d1Min: 0, d1Max: 8, firstCIdx: -1, viewIdx: -1 });

  if (order === 1) {
    // Stage 6 current: S13 c0..4 -> S13 c5 -> S14 c0 [0,2,4,1,3,5]
    for (let c = 0; c <= 4; c++) wq.push({ S: 13, cLen: c, d1Min: 13 - c, d1Max: 13 - c, firstCIdx: -1, viewIdx: -1 });
    for (let fc = 0; fc < 8; fc++) wq.push({ S: 13, cLen: 5, d1Min: 0, d1Max: 8, firstCIdx: fc, viewIdx: -1 });
    for (const v of [0, 2, 4, 1, 3, 5]) wq.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
  } else if (order === 2) {
    // Order 2: S13 c0..4 -> S14 c0 [0,2,4] (3 orthogonal axes!) -> S13 c5 -> S14 c0 [1,3,5]
    for (let c = 0; c <= 4; c++) wq.push({ S: 13, cLen: c, d1Min: 13 - c, d1Max: 13 - c, firstCIdx: -1, viewIdx: -1 });
    for (const v of [0, 2, 4]) wq.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
    for (let fc = 0; fc < 8; fc++) wq.push({ S: 13, cLen: 5, d1Min: 0, d1Max: 8, firstCIdx: fc, viewIdx: -1 });
    for (const v of [1, 3, 5]) wq.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
  } else if (order === 3) {
    // Order 3: S13 c0..4 -> S14 c0 [0,2,4,1,3,5] -> S13 c5
    for (let c = 0; c <= 4; c++) wq.push({ S: 13, cLen: c, d1Min: 13 - c, d1Max: 13 - c, firstCIdx: -1, viewIdx: -1 });
    for (const v of [0, 2, 4, 1, 3, 5]) wq.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
    for (let fc = 0; fc < 8; fc++) wq.push({ S: 13, cLen: 5, d1Min: 0, d1Max: 8, firstCIdx: fc, viewIdx: -1 });
  } else {
    // Order 4: S13 c0..2 -> S14 c0 [0,2,4] -> S13 c3..4 -> S14 c0 [1,3,5] -> S13 c5
    for (let c = 0; c <= 2; c++) wq.push({ S: 13, cLen: c, d1Min: 13 - c, d1Max: 13 - c, firstCIdx: -1, viewIdx: -1 });
    for (const v of [0, 2, 4]) wq.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
    for (let c = 3; c <= 4; c++) wq.push({ S: 13, cLen: c, d1Min: 13 - c, d1Max: 13 - c, firstCIdx: -1, viewIdx: -1 });
    for (const v of [1, 3, 5]) wq.push({ S: 14, cLen: 0, d1Min: 14, d1Max: 14, firstCIdx: -1, viewIdx: v });
    for (let fc = 0; fc < 8; fc++) wq.push({ S: 13, cLen: 5, d1Min: 0, d1Max: 8, firstCIdx: fc, viewIdx: -1 });
  }
  for (let fc = 0; fc < 8; fc++) wq.push({ S: 14, cLen: 1, d1Min: 13, d1Max: 13, firstCIdx: fc, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) wq.push({ S: 14, cLen: 2, d1Min: 12, d1Max: 12, firstCIdx: fc, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) wq.push({ S: 14, cLen: 3, d1Min: 11, d1Max: 11, firstCIdx: fc, viewIdx: -1 });
  for (let fc = 0; fc < 8; fc++) wq.push({ S: 14, cLen: 4, d1Min: 10, d1Max: 10, firstCIdx: fc, viewIdx: -1 });
  for (const v of [0, 2, 4, 1, 3, 5]) wq.push({ S: 15, cLen: 0, d1Min: 15, d1Max: 15, firstCIdx: -1, viewIdx: v });
  t.workQueue = wq;
  return t;
}

function solveSetV7(tasks: CubeTask[], totalSetBudget: number): void {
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
    let bestIdx = -1, bestKey = -1e9, bestNodes = Infinity;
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
      // Note: S=14 cLen=0 has higher yield/node than S=13 cLen=5, so give S=14 c0 a smaller sPen (80 instead of 150)!
      const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const sPen = nextS === 14 && item.cLen === 0 ? 80 : (nextS - 13) * 150;
      const cPen = item.cLen === 5 ? 90 : 0;
      const key = lenWeight - sPen - cPen - Math.floor(t.nodesUsed / 1_000_000) * 14;
      if (key > bestKey || (key === bestKey && t.nodesUsed < bestNodes)) { bestKey = key; bestNodes = t.nodesUsed; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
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

function evalSet(items: any[], budget: number, order: number) {
  const tasks = items.map((c) => buildQueueForOrder(c.cube, c.id, order));
  const ta = performance.now();
  solveSetV7(tasks, budget);
  const dt = performance.now() - ta;
  let pts = 0;
  const lens: string[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const len = tasks[i].bestSol!.length;
    if (!isSolvedCubie(applyMovesCubie(tasks[i].cube, tasks[i].bestSol!))) throw new Error('BAD SOL');
    pts += 200 + 800 * Math.min(1, items[i].par / len) ** 2;
    lens.push(len + '/' + items[i].L);
  }
  return { score: Math.round(pts * 100), dt, lens: lens.join(' '), tasks };
}

for (const order of [1, 2, 3, 4]) {
  console.log(\`=== ORDER \${order} ===\`);
  for (const b of [38_000_000, 41_000_000, 44_000_000]) {
    const r = evalSet(prCubes, b, order);
    console.log(\`  PR \${b/1e6}M: score=\${r.score} solve=\${r.dt.toFixed(0)}ms (\${r.lens})\`);
  }
  let oosSum = 0, maxDt = 0;
  const scs: number[] = [];
  for (let s = 0; s < 5; s++) {
    const r = evalSet(oosSets[s], 41_000_000, order);
    oosSum += r.score; scs.push(r.score); if (r.dt > maxDt) maxDt = r.dt;
  }
  console.log(\`  OOS 41M MEAN=\${Math.round(oosSum/5)} [\${scs.join(', ')}] maxSolve=\${maxDt.toFixed(0)}ms\`);
}
`;

writeFileSync('scratch/bench_v7_yield_run.ts', src.slice(0, solveSetIdx) + harness);
