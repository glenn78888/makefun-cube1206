import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Read main.ts and instrument timing/stats cleanly
let src = readFileSync('main.ts', 'utf8');

// Add timing inside initTables and stats inside runWorkItem/solveSet
src = src.replace(
  'function initTables(): void {',
  `let tInitStart = 0;
function initTables(): void {
  tInitStart = performance.now();
  let tMark = tInitStart;
  const lap = (label: string) => { const now = performance.now(); console.log('[init]', label, (now - tMark).toFixed(0) + 'ms'); tMark = now; };`
);
src = src.replace(
  '// FlipSlice symmetry classes + packed fsMove + fsMinDist + DEPTH1 constants',
  'lap("basic move tables");\n  // FlipSlice symmetry classes + packed fsMove + fsMinDist + DEPTH1 constants'
);
src = src.replace(
  '// FlipSlice x Twist pruning table up to depth 9',
  'lap("fsSym + fsMove + fsMinDist");\n  // FlipSlice x Twist pruning table up to depth 9'
);
src = src.replace(
  '// Phase 2 move tables & CPerm symmetry classes',
  'lap("fsTwistPrun (depth 0..9)");\n  // Phase 2 move tables & CPerm symmetry classes'
);
src = src.replace(
  '// Exact 8-Corner Pruning Table',
  'lap("p2 move tables + cpermSym");\n  // Exact 8-Corner Pruning Table'
);
src = src.replace(
  '// Queue-based BFS for Phase 2 pruning tables',
  'lap("cornerPrun (depth 0..9)");\n  // Queue-based BFS for Phase 2 pruning tables'
);
src = src.replace(
  '  }\n}\n\n// ---------------------------------------------------------------------------\n// 5. Shifted 6-Axis',
  '  }\n  lap("p2 pruning tables");\n  console.log("[init] TOTAL", (performance.now() - tInitStart).toFixed(0) + "ms", "rss=", Math.round(process.memoryUsage().rss/1048576) + "MB");\n}\n\n// ---------------------------------------------------------------------------\n// 5. Shifted 6-Axis'
);

// Instrument stats
src = src.replace(
  'const tmpX: Cubie = identityCubie();',
  `const tmpX: Cubie = identityCubie();
let statShiftLeaves = 0, statShiftViews = 0, statShiftPassH1 = 0, statShiftPassCorner = 0;
let statP1Nodes = 0, statP2Nodes = 0, statEnterP2 = 0, statPassH1 = 0, statPassH2 = 0, statPassH3 = 0, statSearchP2Calls = 0;
let statTimeByCLen = new Float64Array(8);
let statNodesByCLen = new Float64Array(8);`
);

src = src.replace(
  'localNodes++;\n    if (localNodes > nodeLimit) return false;',
  'statP2Nodes++; localNodes++;\n    if (localNodes > nodeLimit) return false;'
);
src = src.replace(
  'localNodes++;\n    if (localNodes > nodeLimit) return;',
  'statP1Nodes++; localNodes++;\n    if (localNodes > nodeLimit) return;'
);
src = src.replace(
  'function enterP2(cp: number, lastFace: number): void {',
  'function enterP2(cp: number, lastFace: number): void {\n    statEnterP2++;'
);
src = src.replace(
  'const h1 = cpermSlicePrun[cp * 24 + ss];\n    if (h1 > maxD2) return;',
  'const h1 = cpermSlicePrun[cp * 24 + ss];\n    if (h1 > maxD2) return;\n    statPassH1++;'
);
src = src.replace(
  'const h2 = epermSlicePrun[ep * 24 + ss];\n    if (h2 > maxD2) return;',
  'const h2 = epermSlicePrun[ep * 24 + ss];\n    if (h2 > maxD2) return;\n    statPassH2++;'
);
src = src.replace(
  'const h3 = cpermEcombPrun[csc[cp] * N_COMB + ecombSymConj[epermToEcomb[ep] * 16 + csi[cp]]];\n    if (h3 > maxD2) return;',
  'const h3 = cpermEcombPrun[csc[cp] * N_COMB + ecombSymConj[epermToEcomb[ep] * 16 + csi[cp]]];\n    if (h3 > maxD2) return;\n    statPassH3++;'
);
src = src.replace(
  'if (searchP2(cp, ep, ss, d2, lastFace)) return;',
  'statSearchP2Calls++; if (searchP2(cp, ep, ss, d2, lastFace)) return;'
);
src = src.replace(
  'if (depthLeft === 0) {',
  'if (depthLeft === 0) {\n      statShiftLeaves++;'
);
src = src.replace(
  'for (let v = 0; v < 6; v++) {',
  'for (let v = 0; v < 6; v++) {\n        statShiftViews++;'
);
src = src.replace(
  'if (h1 > d1Max) continue;',
  'if (h1 > d1Max) continue;\n        statShiftPassH1++;'
);
src = src.replace(
  'if (rootMaxTotal <= 9 && cPrun[csc[cp0] * N_TWIST + tc[tw * 16 + csi[cp0]]] > rootMaxTotal) continue;',
  'if (rootMaxTotal <= 9 && cPrun[csc[cp0] * N_TWIST + tc[tw * 16 + csi[cp0]]] > rootMaxTotal) continue;\n        statShiftPassCorner++;'
);
src = src.replace(
  '  shiftDfs(cStack[0], cLen, 6);\n  task.nodesUsed += localNodes;\n  return localNodes;',
  '  const tw0 = performance.now();\n  shiftDfs(cStack[0], cLen, 6);\n  statTimeByCLen[cLen] += performance.now() - tw0;\n  statNodesByCLen[cLen] += localNodes;\n  task.nodesUsed += localNodes;\n  return localNodes;'
);
src = src.replace(
  `const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const tasks = ids.map((id) => makeCubeTask(id, fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim())));

const TOTAL_SET_BUDGET = 25_000_000;
solveSet(tasks, TOTAL_SET_BUDGET);

for (const task of tasks) {
  const sol = task.bestSol ?? [];
  mkdirSync(join(O, task.id), { recursive: true });
  writeFileSync(join(O, task.id, 'solution.txt'), sol.map((m) => MOVE_NAMES[m]).join(' ') + '\\n');
}`,
  `const I = 'kit/practice/input';
const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const tasks = manifest.instances.map((inst: any) => makeCubeTask(inst.id, fromFacelets(readFileSync(join(I, inst.id, 'cube.txt'), 'utf8').trim())));
const ts = performance.now();
solveSet(tasks, 25_000_000);
const dt = performance.now() - ts;
let totalPts = 0;
console.log('\\nSolve time:', dt.toFixed(0) + 'ms', 'rss=', Math.round(process.memoryUsage().rss/1048576) + 'MB');
console.log('Nodes: P1=' + statP1Nodes + ' P2=' + statP2Nodes + ' shiftLeaves=' + statShiftLeaves + ' shiftViews=' + statShiftViews + ' passH1=' + statShiftPassH1 + ' passCorner=' + statShiftPassCorner);
console.log('EnterP2=' + statEnterP2 + ' passH1=' + statPassH1 + ' passH2=' + statPassH2 + ' passH3=' + statPassH3 + ' searchP2Calls=' + statSearchP2Calls);
for (let c = 0; c <= 5; c++) console.log('  cLen=' + c + ': time=' + statTimeByCLen[c].toFixed(0) + 'ms nodes=' + statNodesByCLen[c] + ' nps=' + (statTimeByCLen[c] > 0 ? Math.round(statNodesByCLen[c]/(statTimeByCLen[c]/1000)) : 0));
for (let i = 0; i < tasks.length; i++) {
  const t = tasks[i], inst = manifest.instances[i];
  const len = t.bestSol!.length;
  const pts = 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
  totalPts += pts;
  const nextS = t.workIdx < t.workQueue.length ? t.workQueue[t.workIdx].S : -1;
  console.log(t.id, 'len=' + len, 'L=' + inst.key.L, 'par=' + inst.key.par, 'pts=' + pts.toFixed(1), 'nodes=' + (t.nodesUsed/1e6).toFixed(2) + 'M', 'workIdx=' + t.workIdx + '/' + t.workQueue.length, 'nextS=' + nextS);
}
console.log('TOTAL SCORE:', Math.round(totalPts * 100));`
);

import { writeFileSync } from 'node:fs';
writeFileSync('scratch/diag_v4_run.ts', src);
