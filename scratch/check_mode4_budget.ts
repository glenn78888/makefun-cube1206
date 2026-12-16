// Check exact Practice threshold for Mode 4 (31.5M..34M) + per-cube breakdown + per-OOS fresh timing!
import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/bench_sched_fast_run.ts', 'utf8');
const idx = src.indexOf('for (const mode of [1, 2, 3, 4, 5]) {');
if (idx < 0) throw new Error('loop not found');

const tail = `for (const budget of [31_500_000, 32_000_000, 32_500_000, 33_000_000, 33_500_000, 34_000_000]) {
  const tasks = practiceCubies.map((it: any) => makeCubeTask(it.id, it.cube));
  const t0 = performance.now();
  solveSetMode(tasks, budget, 4);
  const ms = performance.now() - t0;
  let pts = 0;
  const info = tasks.map((t: CubeTask, i: number) => {
    const len = t.bestSol!.length;
    pts += scoreCube(len, practiceCubies[i].par);
    const nxt = t.workIdx < t.workQueue.length ? 'S' + t.workQueue[t.workIdx].S + 'c' + t.workQueue[t.workIdx].cLen + (t.workQueue[t.workIdx].viewIdx>=0?'v'+t.workQueue[t.workIdx].viewIdx:'') : 'DONE';
    return t.id + ':' + len + '/' + practiceCubies[i].L + '(' + (t.nodesUsed/1e6).toFixed(2) + 'M,' + nxt + ')';
  });
  console.log(\`PR \${(budget/1e6).toFixed(1)}M: score=\${Math.round(pts*100)} solve=\${ms.toFixed(0)}ms nps=\${Math.round(budget/(ms/1000))}\`);
  console.log('  ' + info.join(' '));
}
`;
writeFileSync('scratch/check_mode4_budget_run.ts', src.slice(0, idx) + tail);
