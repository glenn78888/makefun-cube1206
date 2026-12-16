// Profile current Stage 5 main.ts at 20M, 25M, 30M, 35M budgets on Practice + 5 OOS sets
// + detailed initTables() breakdown + per-pass node breakdown!
import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('main.ts', 'utf8');

// Add import for generate
src = src.replace(
  "import { join } from 'node:path';",
  "import { join } from 'node:path';\nimport { generate } from '../kit/program/generator/subject/generate.mjs';"
);

// Instrument initTables breakdown
src = src.replace(
  'function initTables(): void {',
  `function initTables(): void {
  const t0 = performance.now(); let tm0 = t0;
  const lap = (s: string) => { const n = performance.now(); console.log('[init]', s, (n - tm0).toFixed(0) + 'ms'); tm0 = n; };`
);
src = src.replace(
  '// FlipSlice symmetry classes + packed fsMove',
  'lap("basic twist/flip/slice");\n  // FlipSlice symmetry classes + packed fsMove'
);
src = src.replace(
  '// FlipSlice x Twist pruning table',
  'lap("fsSym + fsMove + fsMinDist");\n  // FlipSlice x Twist pruning table'
);
src = src.replace(
  '// Phase 2 move tables & CPerm symmetry classes',
  'lap("fsTwistPrun (0..9 + bitsets)");\n  // Phase 2 move tables & CPerm symmetry classes'
);
src = src.replace(
  '// Exact 8-Corner Pruning Table',
  'lap("p2 move tables + cpermSym");\n  // Exact 8-Corner Pruning Table'
);
src = src.replace(
  '// Queue-based BFS for Phase 2 pruning tables',
  'lap("cornerPrun (0..9)");\n  // Queue-based BFS for Phase 2 pruning tables'
);
src = src.replace(
  '  }\n}\n\n// ---------------------------------------------------------------------------\n// 5. High-Throughput',
  '  }\n  lap("p2 pruning tables");\n  console.log("[init] TOTAL", (performance.now() - t0).toFixed(0) + "ms rss=" + Math.round(process.memoryUsage().rss/1048576) + "MB");\n}\n\n// ---------------------------------------------------------------------------\n// 5. High-Throughput'
);

// Replace entry point with fast budget sweep
const epIdx = src.indexOf('// ---------------------------------------------------------------------------\n// 6. Entry Point');
src = src.slice(0, epIdx) + `
initTables();
const I = 'kit/practice/input';
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));

for (const budget of [22_000_000, 28_000_000, 34_000_000, 40_000_000]) {
  const tasks = manifest.instances.map((inst: any) =>
    makeCubeTask(inst.id, fromFacelets(readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim()))
  );
  const ts = performance.now();
  solveSet(tasks, budget);
  const dt = performance.now() - ts;
  let pts = 0;
  const info = tasks.map((t: CubeTask, i: number) => {
    const inst = manifest.instances[i];
    const len = t.bestSol!.length;
    pts += 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
    const nxt = t.workIdx < t.workQueue.length ? 'S' + t.workQueue[t.workIdx].S + 'c' + t.workQueue[t.workIdx].cLen : 'DONE';
    return t.id + ':' + len + '/' + inst.key.L + '(' + (t.nodesUsed/1e6).toFixed(2) + 'M,' + nxt + ')';
  });
  console.log('PRACTICE ' + (budget/1e6) + 'M -> SCORE=' + Math.round(pts*100) + ' solve=' + dt.toFixed(0) + 'ms nps=' + Math.round(budget/(dt/1000)));
  console.log(' ', info.join(' '));
}

let seed = 135792468;
const rng = { int(lo: number, hi: number) { seed = (seed * 1664525 + 1013904223) >>> 0; return lo + (seed % (hi - lo + 1)); } };
let sum = 0;
for (let s = 1; s <= 5; s++) {
  const insts = Array.from({ length: 10 }, (_, k) => ({ id: 'o' + (k+1), ...generate(rng) }));
  const tasks = insts.map(inst => makeCubeTask(inst.id, fromFacelets(inst.files['cube.txt'].trim())));
  const ts = performance.now();
  solveSet(tasks, 30_000_000);
  const dt = performance.now() - ts;
  let pts = 0;
  tasks.forEach((t, i) => { pts += 200 + 800 * Math.min(1, insts[i].key.par / t.bestSol!.length) ** 2; });
  const sc = Math.round(pts * 100);
  sum += sc;
  console.log('OOS-' + s + ' (30M) -> SCORE=' + sc + ' solve=' + dt.toFixed(0) + 'ms | ' + tasks.map((t,i)=>t.bestSol!.length+'/'+insts[i].key.L).join(' '));
}
console.log('OOS MEAN (30M, 5 sets):', Math.round(sum / 5));
`;

writeFileSync('scratch/prof_fast12s_run.ts', src);
