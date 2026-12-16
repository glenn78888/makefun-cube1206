// Test fair priority scheduler + simplifyMoves on BOTH practice set AND 20 fresh out-of-sample cubes!
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generate } from '../kit/program/generator/subject/generate.mjs';

const fs = await import('node:fs');
let code = fs.readFileSync('scratch/test_shifted_v3.ts', 'utf8');

// Replace solveSet + main runner in v3 to test fair priority scheduler on practice + 20 OOS cubes
const marker = 'function solveSet(tasks: CubeTask[], totalSetBudget: number): void {';
const idx = code.indexOf(marker);
const head = code.slice(0, idx);

const tail = `
function simplifyMoves(moves: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    const f = (m / 3) | 0;
    const p = (m % 3) + 1; // 1, 2, 3
    if (out.length > 0) {
      const prev = out[out.length - 1];
      const pf = (prev / 3) | 0;
      if (pf === f) {
        const np = ((prev % 3) + 1 + p) % 4;
        if (np === 0) out.pop();
        else out[out.length - 1] = f * 3 + (np - 1);
        continue;
      }
      // Check commuting opposite face (out[len-2] == f && out[len-1] == opposite(f))
      if (out.length > 1 && Math.abs(pf - f) === 3) {
        const prev2 = out[out.length - 2];
        if (((prev2 / 3) | 0) === f) {
          const np = ((prev2 % 3) + 1 + p) % 4;
          if (np === 0) {
            out.splice(out.length - 2, 1);
          } else {
            out[out.length - 2] = f * 3 + (np - 1);
          }
          continue;
        }
      }
    }
    out.push(m);
  }
  return out;
}

function solveSetFair(tasks: CubeTask[], totalSetBudget: number): void {
  let setNodes = 0;

  // Phase 1: Exhaust S = 0..12 on ALL cubes (~0.25s/cube)
  for (const task of tasks) {
    while (!task.done && task.workIdx < task.workQueue.length && task.workQueue[task.workIdx].S <= 12) {
      const item = task.workQueue[task.workIdx++];
      if (task.bestLen <= 14) { task.done = true; break; }
      setNodes += runWorkItem(task, item, 5_000_000);
    }
    if (task.bestSol === null) {
      while (task.bestSol === null && task.workIdx < task.workQueue.length) {
        const item = task.workQueue[task.workIdx++];
        setNodes += runWorkItem(task, item, 5_000_000);
      }
    }
  }

  // Phase 2: Fair diminishing-returns priority scheduler!
  // Priority favours:
  //   1) Higher bestLen (19 > 18 > 17 > 16 > 15)
  //   2) Cheaper nextS (S=13 strongly preferred over S=14)
  //   3) Fewer nodesUsed so no single stubborn cube starves other 18/19-move cubes!
  while (setNodes < totalSetBudget) {
    let bestIdx = -1;
    let bestKey = -1e9;
    let bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      const nextS = t.workQueue[t.workIdx].S;
      // Diminishing returns: every 6M nodes spent on a cube lowers its effective priority by ~0.5 move
      const key = t.bestLen * 100 - (nextS - 13) * 140 - Math.floor(t.nodesUsed / 1_000_000) * 6;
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
    const cap = item.S >= 14 ? Math.min(rem, 2_500_000) : Math.min(rem, 3_000_000);
    setNodes += runWorkItem(t, item, cap);
  }
}

// 1. Test on practice set at 55M nodes
for (const budget of [55_000_000, 75_000_000]) {
  const I = 'kit/practice/input';
  const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
  const tasks = manifest.instances.map((inst: any) =>
    makeCubeTask(inst.id, fromFacelets(readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim()))
  );
  const ts = performance.now();
  solveSetFair(tasks, budget);
  const dt = performance.now() - ts;
  let totalPts = 0, sumNodes = 0;
  const summary: string[] = [];
  tasks.forEach((t: CubeTask, i: number) => {
    const inst = manifest.instances[i];
    const sol = simplifyMoves(t.bestSol ?? []);
    const len = sol.length;
    const pts = 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
    totalPts += pts;
    sumNodes += t.nodesUsed;
    summary.push(\`\${t.id}:\${len}/\${inst.key.L}(\${(t.nodesUsed/1e6).toFixed(1)}M)\`);
  });
  console.log(\`PRACTICE budget=\${budget/1e6}M -> SCORE=\${Math.round(totalPts*100)} solve=\${dt.toFixed(0)}ms total=\${(dt+4560).toFixed(0)}ms | \${summary.join(' ')}\`);
}

// 2. Test on 2 independent synthetic 10-cube sets (20 OOS cubes!) at 55M nodes/set!
let seed = 987654321;
const rng = {
  int(lo: number, hi: number) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return lo + (seed % (hi - lo + 1));
  }
};
for (let setNum = 1; setNum <= 2; setNum++) {
  const insts = Array.from({ length: 10 }, (_, k) => ({ id: 'o' + (k+1), ...generate(rng) }));
  const tasks = insts.map(inst => makeCubeTask(inst.id, fromFacelets(inst.files['cube.txt'].trim())));
  const ts = performance.now();
  solveSetFair(tasks, 55_000_000);
  const dt = performance.now() - ts;
  let totalPts = 0;
  const summary: string[] = [];
  tasks.forEach((t: CubeTask, i: number) => {
    const inst = insts[i];
    const sol = simplifyMoves(t.bestSol ?? []);
    const len = sol.length;
    const pts = 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
    totalPts += pts;
    summary.push(\`\${len}/\${inst.key.L}\`);
  });
  console.log(\`OOS set \${setNum} (55M) -> SCORE=\${Math.round(totalPts*100)} solve=\${dt.toFixed(0)}ms | \${summary.join(' ')}\`);
}
`;

fs.writeFileSync('scratch/run_fair_oos.ts', head + tail);
console.log('Generated scratch/run_fair_oos.ts');
