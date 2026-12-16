// Benchmark 4 principled unified schedulers on the fast Stage 6 engine (1.07s init + lazy aux searchP1Fast)
// across Practice + 5 independent OOS sets (60 cubes total) at 32M, 34M, 35M budgets (~12.2-13.5s total!).

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/bench_lazy_aux_run.ts', 'utf8');

// Clean up dead branches in searchP1? Keep searchP1 handling remTotal > 9 only if depth <= 1,
// which is already checked before calling searchP1Fast's body. Actually keeping searchP1 safe for depth<=1 is clean.

// Replace the main benchmark harness at the bottom with a 4-mode comparison across Practice + 5 OOS sets!
const mainMarker = 'initTables();';
const mainIdx = src.lastIndexOf(mainMarker);
if (mainIdx < 0) throw new Error('initTables() call not found');

// Parameterize solveSet by mode:
// Mode 1 (Stage6c-style): >=19 at S=13 (2250), >=19 at S=14 c0 (2100), 18 at S=13 (1980), 17 at S=13 (1820)
//   (Prioritizes resolving all >=19 cubes to <=18 via S=13 + S=14 c0 before 18-move cubes!)
// Mode 2 (Balanced EV-Interleaved):
//   >=19 S=13 (2400), >=19 S=14 c0 (2100 - 15*M), 18 S=13 c0..4 (2070 - 15*M), 18 S=13 c5 (1920 - 15*M), 17 S=13 (1820 - 15*M)
//   (Interleaves stubborn >=19 S=14 c0 views fairly with 18-move S=13 c0..4!)
// Mode 3 (Strong-19 + Fast-18-c0):
//   >=19 S=13 (2500), 18 S=13 c0 (2250, ~1M/cube), >=19 S=14 c0 (2150 - 8*M), 18 S=13 c1..4 (2020 - 12*M), 18 S=13 c5 (1900 - 12*M)
// Mode 4 (All-Axis-First View Ordering + Mode 1):
//   Same as Mode 1, EXCEPT S=14 cLen=0 visits 1 view per axis first (v = 0, 2, 4, 1, 3, 5) instead of (0, 1, 2, 3, 4, 5)!
//   (Testing if testing UD-fwd, RL-fwd, FB-fwd before UD-inv, RL-inv, FB-inv improves expected time-to-solution!)

const oldSolveSetStart = src.indexOf('function solveSet(');
if (oldSolveSetStart < 0) throw new Error('solveSet not found');

const newHarness = `function solveSetMode(tasks: CubeTask[], totalSetBudget: number, mode: number): void {
  let setNodes = 0;

  // For mode 4 (or 5), reorder S=14 cLen=0 views to 0, 2, 4, 1, 3, 5 (1 per axis first!)
  if (mode === 4 || mode === 5) {
    const viewOrder = [0, 2, 4, 1, 3, 5];
    for (const task of tasks) {
      for (const S of [14, 15]) {
        let start = -1;
        for (let i = 0; i < task.workQueue.length; i++) {
          if (task.workQueue[i].S === S && task.workQueue[i].cLen === 0) { start = i; break; }
        }
        if (start >= 0) {
          for (let k = 0; k < 6; k++) task.workQueue[start + k].viewIdx = viewOrder[k];
        }
      }
    }
  }

  // Pass 1: Exhaust S = 0..12 on all cubes (~0.2s/cube)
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

  // Unified difficulty-aware priority scheduler across S >= 13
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
      const mUsed = Math.floor(t.nodesUsed / 1_000_000);
      let key: number;
      if (mode === 1 || mode === 4) {
        // Mode 1/4: Resolve >=19 first (S=13 + S=14 c0), then 18 at S=13, etc.
        const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
        const sPen = (nextS - 13) * 150;
        const cPen = item.cLen === 5 ? 40 : 0;
        key = lenWeight - sPen - cPen - mUsed * 12;
      } else if (mode === 2 || mode === 5) {
        // Mode 2/5: Balanced EV-Interleaved: >=19 S=13 first, then interleave >=19 S=14 c0 with 18 S=13 c0..4
        if (t.bestLen >= 19 && nextS === 13) key = 2600 - item.cLen * 5 - mUsed * 5;
        else if (t.bestLen >= 19 && nextS === 14 && item.cLen === 0) key = 2180 - mUsed * 14;
        else if (t.bestLen === 18 && nextS === 13 && item.cLen <= 4) key = 2070 - item.cLen * 5 - mUsed * 14;
        else if (t.bestLen === 18 && nextS === 13) key = 1920 - mUsed * 12;
        else {
          const lw = t.bestLen >= 19 ? 2100 : t.bestLen === 18 ? 1900 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
          key = lw - (nextS - 13) * 150 - mUsed * 12;
        }
      } else {
        // Mode 3: >=19 S=13 -> 18 S=13 c0 (cheap ~1M/cube!) -> >=19 S=14 c0 -> 18 S=13 c1..5
        if (t.bestLen >= 19 && nextS === 13) key = 2600 - item.cLen * 5 - mUsed * 5;
        else if (t.bestLen === 18 && nextS === 13 && item.cLen === 0) key = 2300 - mUsed * 10;
        else if (t.bestLen >= 19 && nextS === 14 && item.cLen === 0) key = 2180 - mUsed * 8;
        else if (t.bestLen === 18 && nextS === 13) key = 2000 - (item.cLen === 5 ? 80 : 0) - mUsed * 12;
        else {
          const lw = t.bestLen >= 19 ? 2100 : t.bestLen === 18 ? 1900 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
          key = lw - (nextS - 13) * 150 - mUsed * 12;
        }
      }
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
  }
}

initTables();

function scoreCube(len: number, par: number): number {
  return 200 + 800 * Math.min(1, par / len) ** 2;
}

// Load Practice
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const practiceCubies = manifest.instances.map((inst: any) => ({
  id: inst.id,
  cube: fromFacelets(readFileSync(join('kit/practice/input', inst.id, 'cube.txt'), 'utf8').trim()),
  par: inst.key.par,
  L: inst.key.L,
}));

// Generate 5 independent OOS sets (exact same seed 135792468 as earlier comparisons!)
let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
const oosSets: { id: string; cube: Cubie; par: number; L: number }[][] = [];
for (let s = 1; s <= 5; s++) {
  const insts = Array.from({ length: 10 }, (_, k) => ({ id: 'o' + (k + 1), ...generate(rng) }));
  oosSets.push(insts.map((inst: any) => ({
    id: inst.id,
    cube: fromFacelets(inst.files['cube.txt'].trim()),
    par: inst.key.par,
    L: inst.key.L,
  })));
}

function evalSet(items: { id: string; cube: Cubie; par: number; L: number }[], budget: number, mode: number) {
  const tasks = items.map((it) => makeCubeTask(it.id, it.cube));
  const t0 = performance.now();
  solveSetMode(tasks, budget, mode);
  const ms = performance.now() - t0;
  let pts = 0;
  const lens: string[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const len = tasks[i].bestSol!.length;
    if (!isSolvedCubie(applyMovesCubie(tasks[i].cube, tasks[i].bestSol!))) throw new Error('INVALID ' + tasks[i].id);
    pts += scoreCube(len, items[i].par);
    lens.push(len + '/' + items[i].L);
  }
  return { score: Math.round(pts * 100), ms, lens: lens.join(' ') };
}

for (const mode of [1, 2, 3, 4, 5]) {
  console.log(\`=== MODE \${mode} ===\`);
  for (const budget of [31_000_000, 34_000_000]) {
    const pr = evalSet(practiceCubies, budget, mode);
    console.log(\`  PR \${budget/1e6}M: score=\${pr.score} solve=\${pr.ms.toFixed(0)}ms (\${pr.lens})\`);
  }
  let oosSum = 0, maxMs = 0;
  const oosScores: number[] = [];
  for (let s = 0; s < 5; s++) {
    const r = evalSet(oosSets[s], 34_000_000, mode);
    oosSum += r.score;
    oosScores.push(r.score);
    if (r.ms > maxMs) maxMs = r.ms;
  }
  console.log(\`  OOS 34M MEAN=\${Math.round(oosSum / 5)} [\${oosScores.join(', ')}] maxSolve=\${maxMs.toFixed(0)}ms\`);
}
`;

src = src.slice(0, oldSolveSetStart) + newHarness;
writeFileSync('scratch/bench_sched_fast_run.ts', src);
