// Detailed profiler for Stage 6 (main.ts):
// 1) Measure exact ms in: initTables, shiftDfs, searchP1Fast, searchP1, syncAux/ensureAuxRoot, enterP2, searchP2
// 2) Measure exact per-node cost and per-item breakdown across all 10 Practice cubes
// 3) Measure exact node cost to find shorter solutions on i003 (18->17) and i008 (18->17) and OOS cubes!

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

let src = readFileSync('main.ts', 'utf8');

// Add counters and timers inside runWorkItem
src = src
  .replace(
    'function runWorkItem(',
    `let prof_nFast = 0, prof_nFastHi = 0, prof_nFull = 0, prof_nFullD2 = 0, prof_nShift = 0, prof_nShiftPass = 0;
let prof_nSync = 0, prof_nSyncSteps = 0, prof_nEnsure = 0, prof_nEnterP2 = 0, prof_nP2 = 0;
let prof_nPrunHit = 0, prof_nAx1Hit = 0, prof_nAx2Hit = 0, prof_nCpHit = 0;
let prof_msFast = 0, prof_msFull = 0, prof_msShift = 0, prof_msSync = 0, prof_msP2 = 0;
function runWorkItem(`
  )
  .replace(
    '  function ensureAuxRoot(): void {\n    if (hasAux) return;',
    '  function ensureAuxRoot(): void {\n    if (hasAux) return;\n    prof_nEnsure++;'
  )
  .replace(
    '  function syncAux(targetPos: number): void {\n    if (!hasAux) ensureAuxRoot();',
    '  function syncAux(targetPos: number): void {\n    prof_nSync++; prof_nSyncSteps += (targetPos - auxValid);\n    if (!hasAux) ensureAuxRoot();'
  )
  .replace(
    '    localNodes++;\n    if (localNodes > nodeLimit) return;\n    const moves = P1_NEXT_MOVES[lastFace];',
    '    localNodes++; prof_nFast++; if (rem > 9) prof_nFastHi++;\n    if (localNodes > nodeLimit) return;\n    const moves = P1_NEXT_MOVES[lastFace];'
  )
  .replace(
    '    localNodes++;\n    if (localNodes > nodeLimit) return;\n    const rem = depth - 1;',
    '    localNodes++; prof_nFull++; if (depth === 2) prof_nFullD2++;\n    if (localNodes > nodeLimit) return;\n    const rem = depth - 1;'
  )
  .replace(
    '        localNodes++;\n        if (task.bestLen <= 14',
    '        localNodes++; prof_nShift++;\n        if (task.bestLen <= 14'
  )
  .replace(
    '        curView = v;\n        curCCur = cCur;',
    '        prof_nShiftPass++;\n        curView = v;\n        curCCur = cCur;'
  )
  .replace(
    '  function enterP2(cp: number, lastFace: number): void {',
    '  function enterP2(cp: number, lastFace: number): void {\n    prof_nEnterP2++;'
  )
  .replace(
    '    localNodes++;\n    if (localNodes > nodeLimit) return false;',
    '    localNodes++; prof_nP2++;\n    if (localNodes > nodeLimit) return false;'
  )
  .replace(
    '        const fsm1 = fm[c1_18 + symM1[i]];',
    '        prof_nAx1Hit++;\n        const fsm1 = fm[c1_18 + symM1[i]];'
  )
  .replace(
    '        const fsm2 = fm[c2_18 + symM2[i]];',
    '        prof_nAx2Hit++;\n        const fsm2 = fm[c2_18 + symM2[i]];'
  )
  .replace(
    '        const nCp = cpm[cp18 + m];\n        if (cPrun',
    '        prof_nCpHit++;\n        const nCp = cpm[cp18 + m];\n        if (cPrun'
  );

const harness = `
const tI0 = performance.now();
initTables();
const tI1 = performance.now();
console.log(\`initTables: \${(tI1 - tI0).toFixed(0)}ms rss=\${(process.memoryUsage().rss / 1048576).toFixed(0)}MB\`);

const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const tasks = manifest.instances.map((inst: any) =>
  makeCubeTask(inst.id, fromFacelets(readFileSync(join('kit/practice/input', inst.id, 'cube.txt'), 'utf8').trim()))
);

const tS0 = performance.now();
solveSet(tasks, 33_000_000);
const tS1 = performance.now();

let pts = 0;
const info = tasks.map((t: CubeTask, i: number) => {
  const inst = manifest.instances[i];
  const len = t.bestSol!.length;
  pts += 200 + 800 * Math.min(1, inst.key.par / len) ** 2;
  const nxt = t.workIdx < t.workQueue.length ? 'S' + t.workQueue[t.workIdx].S + 'c' + t.workQueue[t.workIdx].cLen : 'DONE';
  return \`\${t.id}:\${len}/\${inst.key.L}(\${(t.nodesUsed/1e6).toFixed(2)}M,\${nxt})\`;
});
console.log(\`33M: score=\${Math.round(pts*100)} solve=\${(tS1-tS0).toFixed(0)}ms total=\${(tS1-tI0).toFixed(0)}ms nps=\${Math.round(33e6/((tS1-tS0)/1000))}\`);
console.log(' ', info.join(' '));
console.log(\`COUNTERS:\`);
console.log(\`  shiftLeaf=\${(prof_nShift/1e6).toFixed(2)}M (passed=\${(prof_nShiftPass/1e6).toFixed(2)}M)\`);
console.log(\`  searchP1Fast=\${(prof_nFast/1e6).toFixed(2)}M (rem>9=\${(prof_nFastHi/1e6).toFixed(2)}M)\`);
console.log(\`  searchP1Full=\${(prof_nFull/1e6).toFixed(2)}M (d2=\${(prof_nFullD2/1e6).toFixed(2)}M)\`);
console.log(\`  ensureAux=\${(prof_nEnsure/1e6).toFixed(2)}M syncAux=\${(prof_nSync/1e6).toFixed(2)}M syncSteps=\${(prof_nSyncSteps/1e6).toFixed(2)}M\`);
console.log(\`  inFull: ax1Checks=\${(prof_nAx1Hit/1e6).toFixed(2)}M ax2Checks=\${(prof_nAx2Hit/1e6).toFixed(2)}M cpChecks=\${(prof_nCpHit/1e6).toFixed(2)}M\`);
console.log(\`  enterP2=\${(prof_nEnterP2/1e6).toFixed(2)}M searchP2=\${(prof_nP2/1e6).toFixed(2)}M\`);

// Now time each work item type separately on i003 and i008 to see exact ms/Mnode of cLen=0 vs cLen=1..5!
for (const targetId of ['i003', 'i008']) {
  const inst = manifest.instances.find((x: any) => x.id === targetId);
  const task = makeCubeTask(inst.id, fromFacelets(readFileSync(join('kit/practice/input', inst.id, 'cube.txt'), 'utf8').trim()));
  console.log(\`\\n=== ITEM PROFILE \${targetId} (L=\${inst.key.L}, par=\${inst.key.par}) ===\`);
  let cumN = 0, cumMs = 0;
  for (const item of task.workQueue) {
    if (item.S > 14 || (item.S === 14 && item.cLen > 1)) break;
    const prevLen = task.bestLen;
    const ta = performance.now();
    const n = runWorkItem(task, item, 10_000_000);
    const dt = performance.now() - ta;
    cumN += n; cumMs += dt;
    if (n > 20000 || task.bestLen < prevLen) {
      const nps = dt > 1 ? Math.round(n / (dt / 1000)) : 0;
      const tag = task.bestLen < prevLen ? \` -> IMPROVED \${prevLen}->\${task.bestLen}!\` : '';
      console.log(\`  S\${item.S} c\${item.cLen} fc=\${item.firstCIdx} v=\${item.viewIdx}: n=\${(n/1e6).toFixed(2)}M dt=\${dt.toFixed(0)}ms nps=\${(nps/1e6).toFixed(2)}M (cum=\${(cumN/1e6).toFixed(2)}M,\${cumMs.toFixed(0)}ms)\${tag}\`);
    }
    if (task.bestLen <= 17) break;
  }
}
`;

const entryIdx = src.lastIndexOf('\ninitTables();');
if (entryIdx < 0) throw new Error('initTables() call not found');
writeFileSync('scratch/prof_stage6_detail_run.ts', src.slice(0, entryIdx) + harness);
