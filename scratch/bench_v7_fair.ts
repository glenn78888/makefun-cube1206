// Test Fair-Share Dual-Queue Scheduler on Clean Mode B (3.39M nps, 12-arg, 1.05s init)
// across Practice (38M, 42M, 44M, 46M) + ALL 5 independent OOS sets (42M, 44M)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/clean_modeB_run.ts', 'utf8');
src = src.replace(
  "import { join } from 'node:path';",
  "import { join } from 'node:path';\nimport { generate } from '../kit/program/generator/subject/generate.mjs';"
);

const ssIdx = src.indexOf('function solveSet(');
if (ssIdx < 0) throw new Error('solveSet not found');

const harness = `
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

function solveSetFair(tasks: DualTask[], totalSetBudget: number, cfgId: number): void {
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

  // Config 1: sPen(S14c0_fwd, len<=18) = 15, nodePen = 15/M (continuous per 100k)
  // Config 2: sPen(S14c0_fwd, len<=18) = 0,  nodePen = 20/M (pure equal-EV band for S13c0..4 + S14c0[0,2,4] on len<=18!)
  // Config 3: sPen(S14c0_fwd, len<=18) = 0,  nodePen = 12/M, and on >=19 let S14c0[0,2,4] beat S13c5 (Order 2 on all!)
  // Config 4: same as Config 2, EXCEPT slightly favor progress (smaller nodesUsed) among 18-move cubes: nodePen = 25/M
  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestUseC5 = false, bestKey = -1e9, bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14) continue;
      const u100k = Math.floor(t.nodesUsed / 100_000);
      const lenWeight = t.bestLen >= 19 ? 2280 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const nodePen = cfgId === 1 ? Math.floor(u100k * 1.5) : cfgId === 2 ? u100k * 2 : cfgId === 3 ? Math.floor(u100k * 1.2) : Math.floor(u100k * 2.5);

      if (t.workIdx < t.workQueue.length) {
        const item = t.workQueue[t.workIdx];
        const nextS = item.S;
        let sPen: number;
        if (nextS === 13) sPen = 0;
        else if (nextS === 14 && item.cLen === 0) {
          const isInv = (item.viewIdx & 1) === 1;
          if (t.bestLen >= 19) {
            sPen = cfgId === 3 ? (isInv ? 130 : 40) : (isInv ? 140 : 100);
          } else {
            const fwdPen = cfgId === 1 ? 15 : 0;
            sPen = isInv ? 130 : fwdPen;
          }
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
        let cPen: number;
        if (t.bestLen >= 19) cPen = cfgId === 3 ? 90 : 40;
        else cPen = 80;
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

function evalCfg(items: any[], budget: number, cfgId: number) {
  const tasks = items.map((c) => makeDualTask(c.id, c.cube));
  const ta = performance.now();
  solveSetFair(tasks, budget, cfgId);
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

for (const cfgId of [1, 2, 3, 4]) {
  console.log(\`=== CFG \${cfgId} ===\`);
  for (const b of [40_000_000, 43_000_000, 46_000_000]) {
    const r = evalCfg(prCubes, b, cfgId);
    console.log(\`  PR \${b/1e6}M: score=\${r.score} solve=\${r.dt.toFixed(0)}ms nps=\${Math.round(b/(r.dt/1000))}\`);
    if (b === 43_000_000 || r.score > 825526) console.log('    ' + r.info);
  }
  let sum = 0, maxDt = 0;
  const scs: number[] = [];
  for (let s = 0; s < 5; s++) {
    const r = evalCfg(oosSets[s], 43_000_000, cfgId);
    sum += r.score; scs.push(r.score); if (r.dt > maxDt) maxDt = r.dt;
  }
  console.log(\`  OOS 43M MEAN=\${Math.round(sum/5)} [\${scs.join(', ')}] maxSolve=\${maxDt.toFixed(0)}ms\`);
}
`;

writeFileSync('scratch/bench_v7_fair_run.ts', src.slice(0, ssIdx) + harness);
