// Compare 3 general, zero-overfitting scheduler strategies at ~12s total (28M / 31M nodes)
// across Practice (10 cubes) + 5 independent OOS sets (50 cubes) = 60 cubes!
import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage6_run.ts', 'utf8');

// Cut off from solveSet onward and replace with parameterized solveSet(tasks, budget, mode)
const cutIdx = src.indexOf('function solveSet(');
src = src.slice(0, cutIdx);

const tail = `
function makeTaskMode(id: string, cube: Cubie, c5Early: boolean): CubeTask {
  const t = makeCubeTask(id, cube);
  if (c5Early) {
    // Reorder S=13 items: cLen=0, then cLen=5 (covers BOTH S<=12 cLen=5 AND S=13 cLen=5!), then cLen=1,2,3,4
    const s12 = t.workQueue.filter(w => w.S <= 12);
    const s13c0 = t.workQueue.filter(w => w.S === 13 && w.cLen === 0);
    const s13c5 = t.workQueue.filter(w => w.S === 13 && w.cLen === 5);
    const s13rest = t.workQueue.filter(w => w.S === 13 && w.cLen >= 1 && w.cLen <= 4);
    const s14plus = t.workQueue.filter(w => w.S >= 14);
    t.workQueue = [...s12, ...s13c0, ...s13c5, ...s13rest, ...s14plus];
  }
  return t;
}

function solveSetMode(tasks: CubeTask[], totalSetBudget: number, mode: string): void {
  let setNodes = 0;

  // Pass 1: Exhaust S = 0..12 on all cubes (~1.5s total)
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

  // Pass 2: Unified priority scheduler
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
      let key = 0;
      if (mode === 'A_s13_18_then_19s14') {
        // Exhaust S=13 on >=19, then S=13 on 18, then S=14 on >=19, then S=13 on 17/16, then S=14 on 18
        if (t.bestLen >= 19 && nextS === 13) key = 3000 - Math.floor(t.nodesUsed / 1_000_000) * 5;
        else if (t.bestLen === 18 && nextS === 13) key = 2500 - Math.floor(t.nodesUsed / 1_000_000) * 15;
        else if (t.bestLen >= 19 && nextS === 14) key = 2200 - Math.floor(t.nodesUsed / 1_000_000) * 8;
        else if (t.bestLen === 17 && nextS === 13) key = 1900 - Math.floor(t.nodesUsed / 1_000_000) * 10;
        else if (t.bestLen === 16 && nextS === 13) key = 1750 - Math.floor(t.nodesUsed / 1_000_000) * 10;
        else key = t.bestLen * 100 - (nextS - 14) * 150 - Math.floor(t.nodesUsed / 1_000_000) * 10;
      } else if (mode === 'B_c5early_s13_18_then_19s14') {
        // Same as A, but S=13 runs c0, c5, c1..4 (so S<=12 cLen=5 interior split is checked early!)
        if (t.bestLen >= 19 && nextS === 13) key = 3000 - Math.floor(t.nodesUsed / 1_000_000) * 5;
        else if (t.bestLen === 18 && nextS === 13) key = 2500 - Math.floor(t.nodesUsed / 1_000_000) * 15;
        else if (t.bestLen >= 19 && nextS === 14) key = 2200 - Math.floor(t.nodesUsed / 1_000_000) * 8;
        else if (t.bestLen === 17 && nextS === 13) key = 1900 - Math.floor(t.nodesUsed / 1_000_000) * 10;
        else if (t.bestLen === 16 && nextS === 13) key = 1750 - Math.floor(t.nodesUsed / 1_000_000) * 10;
        else key = t.bestLen * 100 - (nextS - 14) * 150 - Math.floor(t.nodesUsed / 1_000_000) * 10;
      } else {
        // C_c5early_balanced: c0, c5 early AND >=19 S=14c0 competes fairly with 18 S=13
        const lenWeight = t.bestLen >= 19 ? 2360 : t.bestLen === 18 ? 2020 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
        key = lenWeight - (nextS - 13) * 160 - Math.floor(t.nodesUsed / 1_000_000) * 14;
      }
      if (key > bestKey || (key === bestKey && t.nodesUsed < bestNodes)) {
        bestKey = key; bestNodes = t.nodesUsed; bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
    const rem = totalSetBudget - setNodes;
    const itemCap = item.cLen === 0 ? 10_000_000 : 4_000_000;
    setNodes += runWorkItem(t, item, Math.min(rem, itemCap));
  }
}

initTables();
const I = 'kit/practice/input';
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const practiceCubes = manifest.instances.map((inst: any) => ({
  id: inst.id, key: inst.key, cube: fromFacelets(readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim())
}));

let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
const oosSets = Array.from({ length: 5 }, (_, s) =>
  Array.from({ length: 10 }, (_, k) => {
    const inst = generate(rng);
    return { id: 'o' + (k + 1), key: inst.key, cube: fromFacelets(inst.files['cube.txt'].trim()) };
  })
);

const BUDGET = 30_000_000;
for (const mode of ['A_s13_18_then_19s14', 'B_c5early_s13_18_then_19s14', 'C_c5early_balanced']) {
  const c5Early = mode !== 'A_s13_18_then_19s14';
  console.log('\\n=== MODE ' + mode + ' (budget=' + (BUDGET/1e6) + 'M) ===');
  for (const b of [26_000_000, 30_000_000, 33_000_000]) {
    const tasks = practiceCubes.map((p: any) => makeTaskMode(p.id, p.cube, c5Early));
    const ts = performance.now();
    solveSetMode(tasks, b, mode);
    const dt = performance.now() - ts;
    let pts = 0;
    const lens = tasks.map((t: CubeTask, i: number) => {
      const len = t.bestSol!.length;
      pts += 200 + 800 * Math.min(1, practiceCubes[i].key.par / len) ** 2;
      return len + '/' + practiceCubes[i].key.L;
    });
    console.log('  PRACTICE ' + (b/1e6) + 'M: SCORE=' + Math.round(pts*100) + ' solve=' + dt.toFixed(0) + 'ms | ' + lens.join(' '));
  }
  let oosSum = 0, maxDt = 0;
  for (let s = 0; s < 5; s++) {
    const tasks = oosSets[s].map(p => makeTaskMode(p.id, p.cube, c5Early));
    const ts = performance.now();
    solveSetMode(tasks, BUDGET, mode);
    const dt = performance.now() - ts;
    if (dt > maxDt) maxDt = dt;
    let pts = 0;
    tasks.forEach((t, i) => { pts += 200 + 800 * Math.min(1, oosSets[s][i].key.par / t.bestSol!.length) ** 2; });
    const sc = Math.round(pts * 100);
    oosSum += sc;
    console.log('  OOS-' + (s+1) + ' (30M): SCORE=' + sc + ' solve=' + dt.toFixed(0) + 'ms | ' + tasks.map((t,i)=>t.bestSol!.length+'/'+oosSets[s][i].key.L).join(' '));
  }
  console.log('  OOS MEAN (30M, 5 sets): ' + Math.round(oosSum / 5) + ' (max solve=' + maxDt.toFixed(0) + 'ms)');
}
`;

writeFileSync('scratch/compare_sched_12s_run.ts', src + tail);
