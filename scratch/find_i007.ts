// Find where i007 (L=18), OOS-2 #3 (L=17), and OOS-3 #3 (L=18) find <= L solutions!
import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage4b_run.ts', 'utf8');
const cutIdx = src.indexOf('initTables();\n\n// Practice set test');
src = src.slice(0, cutIdx);

const tail = `
initTables();
const I = 'kit/practice/input';
let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
for (let k = 0; k < 10; k++) generate(rng); // skip OOS-1
const oos2 = Array.from({ length: 10 }, (_, k) => ({ id: 'o2_' + (k+1), ...generate(rng) }));
const oos3 = Array.from({ length: 10 }, (_, k) => ({ id: 'o3_' + (k+1), ...generate(rng) }));

const targets = [
  { id: 'i007', L: 18, cube: fromFacelets(readFileSync(join(I, 'i007', 'cube.txt'), 'utf8').trim()) },
  { id: 'o2_3', L: 17, cube: fromFacelets(oos2[2].files['cube.txt'].trim()) },
  { id: 'o3_3', L: 18, cube: fromFacelets(oos3[2].files['cube.txt'].trim()) },
];

for (const tg of targets) {
  console.log('\\n=== ' + tg.id + ' (L=' + tg.L + ') ===');
  const task = makeCubeTask(tg.id, tg.cube);
  // Run S <= 12
  while (task.workIdx < task.workQueue.length && task.workQueue[task.workIdx].S <= 12) {
    runWorkItem(task, task.workQueue[task.workIdx++], 4_000_000);
  }
  console.log('  After S<=12: bestLen=' + task.bestLen + ' nodes=' + (task.nodesUsed/1e6).toFixed(2) + 'M');

  // Test S=13 cLen=0..5
  for (const cLen of [3, 2, 1, 4, 0, 5]) {
    if (task.bestLen <= tg.L) break;
    const d1 = 13 - cLen;
    const n = runWorkItem(task, { S: 13, cLen, d1Min: cLen === 5 ? 0 : d1, d1Max: d1, firstCIdx: -1, viewIdx: -1 }, 10_000_000);
    if (task.bestLen <= tg.L) console.log('  FOUND at S=13 cLen=' + cLen + ' -> bestLen=' + task.bestLen + ' (+' + (n/1e6).toFixed(2) + 'M)');
  }
  if (task.bestLen <= tg.L) continue;
  console.log('  After S=13: bestLen=' + task.bestLen + ' nodes=' + (task.nodesUsed/1e6).toFixed(2) + 'M');

  // Test S=14 cLen=0..4 with targetLen = tg.L (exact!)
  task.bestLen = tg.L + 1;
  for (const cLen of [0, 1, 2, 3, 4]) {
    const d1 = 14 - cLen;
    const t0 = performance.now();
    const n = runWorkItem(task, { S: 14, cLen, d1Min: d1, d1Max: d1, firstCIdx: -1, viewIdx: -1 }, 25_000_000);
    const dt = performance.now() - t0;
    console.log(\`  S=14 cLen=\${cLen} d1=\${d1} (target=\${tg.L}): nodes=\${(n/1e6).toFixed(2)}M time=\${dt.toFixed(0)}ms bestLen=\${task.bestLen}\`);
    if (task.bestLen <= tg.L) break;
  }
}
`;

writeFileSync('scratch/find_i007_run.ts', src + tail);
