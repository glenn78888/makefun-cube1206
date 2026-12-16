// Deep benchmark of 3-Axis + Corner-Pruned Shifted Two-Phase:
// Measures:
//  1) Practice set at 30M, 50M, 65M, 80M nodes
//  2) 3 independent OOS 10-cube sets (30 cubes) at 60M nodes
//  3) Cost of each (S, cLen) item by bestLen
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generate } from '../kit/program/generator/subject/generate.mjs';

let src = readFileSync('scratch/test_3axis_shifted.ts', 'utf8');

// Cut off the bottom test runner of test_3axis_shifted.ts
const cutMarker = 'for (const budget of [12_000_000, 22_000_000]) {';
const cutIdx = src.indexOf(cutMarker);
if (cutIdx < 0) throw new Error('marker not found');
src = src.slice(0, cutIdx);

// Fix P2_FIRST_MOVES so opposite-face P2 move (R2 after L, F2 after B) is allowed at move 0 of P2!
src = src.replace(
  'const P2_NEXT_MOVES: number[][] = [];',
  `const P2_NEXT_MOVES: number[][] = [];
const P2_FIRST_MOVES: number[][] = [];`
);
src = src.replace(
  '  P2_NEXT_MOVES.push(m2);\n}',
  `  P2_NEXT_MOVES.push(m2);
  const mf: number[] = [];
  for (let k = 0; k < 10; k++) {
    const f = (P2_TO_P1[k] / 3) | 0;
    if (lf < 6 && f === lf) continue;
    mf.push(k);
  }
  P2_FIRST_MOVES.push(mf);
}`
);
src = src.replace(
  'const moves = P2_NEXT_MOVES[lastFace];',
  'const moves = depth === p2TargetDepth ? P2_FIRST_MOVES[lastFace] : P2_NEXT_MOVES[lastFace];'
);
// Raise maxD2Cap to 12
src = src.replace(
  'maxD2Cap = task.bestSol === null ? 12 : Math.min(11, task.bestLen - 1 - curS);',
  'maxD2Cap = task.bestSol === null ? 12 : Math.min(12, task.bestLen - 1 - curS);'
);

// Also check what workQueue looks like in test_3axis_shifted.ts, and add S=15 items if not present
const runner = `
console.log('workQueue length:', makeCubeTask('x', identityCubie()).workQueue.length);
const sampleQ = makeCubeTask('x', identityCubie()).workQueue;
console.log('workQueue S counts:', [12,13,14,15].map(s => s + ':' + sampleQ.filter(w => w.S === s).length).join(' '));

for (const budget of [30_000_000, 50_000_000, 65_000_000]) {
  const I = 'kit/practice/input';
  const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
  const tasks = manifest.instances.map((inst: any) =>
    makeCubeTask(inst.id, fromFacelets(readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim()))
  );
  const ts = performance.now();
  solveSet(tasks, budget);
  const dt = performance.now() - ts;
  let totalPts = 0, sumNodes = 0;
  const summary: string[] = [];
  tasks.forEach((t, i) => {
    const inst = manifest.instances[i];
    const len = t.bestSol!.length;
    totalPts += 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
    sumNodes += t.nodesUsed;
    const nxt = t.workIdx < t.workQueue.length ? \`S\${t.workQueue[t.workIdx].S}c\${t.workQueue[t.workIdx].cLen}\` : 'DONE';
    summary.push(\`\${t.id}:\${len}/\${inst.key.L}(\${(t.nodesUsed/1e6).toFixed(2)}M,\${nxt})\`);
  });
  console.log(\`\\nPRACTICE budget=\${budget/1e6}M -> SCORE=\${Math.round(totalPts*100)} nodes=\${(sumNodes/1e6).toFixed(2)}M solve=\${dt.toFixed(0)}ms nps=\${Math.round(sumNodes/(dt/1000))}\`);
  console.log(' ', summary.join(' '));
}

let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
let oosSum = 0;
for (let setNum = 1; setNum <= 3; setNum++) {
  const insts = Array.from({ length: 10 }, (_, k) => ({ id: 'o' + (k+1), ...generate(rng) }));
  const tasks = insts.map(inst => makeCubeTask(inst.id, fromFacelets(inst.files['cube.txt'].trim())));
  const ts = performance.now();
  solveSet(tasks, 60_000_000);
  const dt = performance.now() - ts;
  let totalPts = 0;
  const summary: string[] = [];
  tasks.forEach((t, i) => {
    const inst = insts[i];
    const len = t.bestSol!.length;
    totalPts += 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
    summary.push(\`\${len}/\${inst.key.L}\`);
  });
  const sc = Math.round(totalPts * 100);
  oosSum += sc;
  console.log(\`OOS-\${setNum} (60M) -> SCORE=\${sc} solve=\${dt.toFixed(0)}ms | \${summary.join(' ')}\`);
}
console.log('OOS MEAN (3 sets, 30 cubes):', Math.round(oosSum / 3));
`;

import { writeFileSync } from 'node:fs';
writeFileSync('scratch/bench_3axis_deep_run.ts', src + runner);
