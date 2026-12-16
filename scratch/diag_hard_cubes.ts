// Profile exact nodes & time for each (S, cLen, targetLen) on 3 hard cubes:
// i003 (L=17), i007 (L=18), and OOS-2 #3 (L=17)!
import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage4.ts', 'utf8');
const cutIdx = src.indexOf('initTables();\n\n// Practice set test');
src = src.slice(0, cutIdx);

// Add a targetLen-capped helper so we can test searching with a stricter targetLen (e.g. targetLen=17 on a bestLen=19 cube!)
const diagTail = `
initTables();

const I = 'kit/practice/input';
let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
for (let k = 0; k < 10; k++) generate(rng); // skip OOS-1
const oos2 = Array.from({ length: 10 }, (_, k) => ({ id: 'o2_' + (k+1), ...generate(rng) }));

const hardCubes = [
  { id: 'i003', L: 17, cube: fromFacelets(readFileSync(join(I, 'i003', 'cube.txt'), 'utf8').trim()) },
  { id: 'i007', L: 18, cube: fromFacelets(readFileSync(join(I, 'i007', 'cube.txt'), 'utf8').trim()) },
  { id: 'o2_3', L: 17, cube: fromFacelets(oos2[2].files['cube.txt'].trim()) },
];

for (const hc of hardCubes) {
  console.log('\\n=== HARD CUBE ' + hc.id + ' (L=' + hc.L + ') ===');
  const task = makeCubeTask(hc.id, hc.cube);
  // First run S <= 12
  let n12 = 0;
  while (task.workIdx < task.workQueue.length && task.workQueue[task.workIdx].S <= 12) {
    n12 += runWorkItem(task, task.workQueue[task.workIdx++], 4_000_000);
  }
  console.log('  After S<=12: bestLen=' + task.bestLen + ' nodes=' + n12);

  // Now test EACH cLen for S=13 and S=14 with targetLen = min(task.bestLen-1, 17) first, then 18!
  for (const capTarget of [16, 17, 18]) {
    if (task.bestLen <= capTarget) continue;
    const savedBest = task.bestLen;
    task.bestLen = capTarget + 1; // force search for <= capTarget!
    console.log('  --- Trying targetLen <= ' + capTarget + ' (real best=' + savedBest + ') ---');
    for (const S of [13, 14, 15]) {
      if (task.bestLen <= capTarget) break;
      for (const cLen of [0, 1, 2, 3, 4]) {
        if (task.bestLen <= capTarget) break;
        const d1 = S - cLen;
        const t0 = performance.now();
        const item: WorkItem = { S, cLen, d1Min: d1, d1Max: d1, firstCIdx: -1, viewIdx: -1 };
        const n = runWorkItem(task, item, 4_000_000);
        const dt = performance.now() - t0;
        const found = task.bestLen <= capTarget ? ' *** FOUND ' + task.bestLen + '! ***' : '';
        console.log(\`    S=\${S} cLen=\${cLen} d1=\${d1} (maxD2=\${capTarget-S}): nodes=\${(n/1e6).toFixed(3)}M time=\${dt.toFixed(0)}ms\${found}\`);
        if (task.bestLen <= capTarget) break;
      }
    }
    if (task.bestLen > capTarget) task.bestLen = savedBest;
  }
}
`;

writeFileSync('scratch/diag_hard_cubes_run.ts', src + diagTail);
