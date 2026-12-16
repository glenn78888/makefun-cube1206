// Clean Mode B (no dead mode branches, no dead gAx1/gAx2/gCpValid) + profile + check further hot-loop micro-opts
import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/bench_v7_run.ts', 'utf8');

// Remove unused gAx1Valid/gAx2Valid/gCpValid/gEngineMode/gAuxThresh checks from tlSearchP1Fast for clean Mode B
src = src
  .replace(/let gAx1Valid = 0;\nlet gAx2Valid = 0;\nlet gCpValid = 0;\n/, '')
  .replace(/let gAuxThresh = 9;.*\nlet gEngineMode = 0;.*\n/, '')
  .replace(/  gAx1Valid = 0;\n  gAx2Valid = 0;\n  gCpValid = 0;\n/, '')
  .replace(/gAuxValid = 0; gAx1Valid = 0; gAx2Valid = 0; gCpValid = 0;/, 'gAuxValid = 0;')
  .replace(/if \(maxD2 <= gAuxThresh\)/g, 'if (maxD2 <= 9)')
  .replace(/if \(remTotal <= gAuxThresh\)/g, 'if (remTotal <= 9)')
  .replace(
    `  if (remTotal <= gAuxThresh || depth <= 1) {
    if (gEngineMode === 0) {
      const pos = gCurD1 - depth;
      tlSyncAux(pos);
      tlSearchP1(c0, s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], depth, lastFace);
    } else {
      tlSearchP1Border(c0, s0, t0, depth, lastFace);
    }
    return;
  }`,
    `  if (remTotal <= 9 || depth <= 1) {
    const pos = gCurD1 - depth;
    tlSyncAux(pos);
    tlSearchP1(c0, s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], depth, lastFace);
    return;
  }`
  )
  .replace('const nextIsBorder = remTotal === gAuxThresh + 1;', 'const nextIsBorder = remTotal === 10;')
  .replace(
    `      if (pos < gAuxValid) gAuxValid = pos;
      if (pos < gAx1Valid) gAx1Valid = pos;
      if (pos < gAx2Valid) gAx2Valid = pos;
      if (pos < gCpValid) gCpValid = pos;
      if (nextIsBorder) {
        if (gEngineMode === 0) {
          tlSyncAux(nextPos);
          tlSearchP1(nc0, ns0, nt0, c1Path[nextPos], s1Path[nextPos], t1Path[nextPos], c2Path[nextPos], s2Path[nextPos], t2Path[nextPos], cpPath[nextPos], rem, mFace[m]);
        } else {
          tlSearchP1Border(nc0, ns0, nt0, rem, mFace[m]);
        }
      } else {
        tlSearchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
      }`,
    `      if (pos < gAuxValid) gAuxValid = pos;
      if (nextIsBorder) {
        tlSyncAux(nextPos);
        tlSearchP1(nc0, ns0, nt0, c1Path[nextPos], s1Path[nextPos], t1Path[nextPos], c2Path[nextPos], s2Path[nextPos], t2Path[nextPos], cpPath[nextPos], rem, mFace[m]);
      } else {
        tlSearchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
      }`
  )
  .replace(
    `      if (pos < gAuxValid) gAuxValid = pos;
      if (pos < gAx1Valid) gAx1Valid = pos;
      if (pos < gAx2Valid) gAx2Valid = pos;
      if (pos < gCpValid) gCpValid = pos;`,
    '      if (pos < gAuxValid) gAuxValid = pos;'
  );

// Replace benchmark bottom with single clean 33M Practice run for V8 --cpu-prof
const cfgIdx = src.indexOf('const configs = [');
if (cfgIdx < 0) throw new Error('configs not found');
const tail = `
const tasks = cubes.map((c: any) => makeCubeTask(c.id, c.cube));
const ta = performance.now();
solveSet(tasks, 33_000_000);
const dt = performance.now() - ta;
let pts = 0;
for (let i = 0; i < tasks.length; i++) {
  const len = tasks[i].bestSol!.length;
  if (!isSolvedCubie(applyMovesCubie(tasks[i].cube, tasks[i].bestSol!))) throw new Error('BAD SOL');
  pts += 200 + 800 * Math.min(1, cubes[i].par / len) ** 2;
}
console.log(\`CLEAN MODE B 33M: score=\${Math.round(pts*100)} solve=\${dt.toFixed(0)}ms total=\${(performance.now()-t0).toFixed(0)}ms nps=\${Math.round(33e6/(dt/1000))}\`);
`;
// Also remove dead tlSyncAx1/tlSyncAx2/tlSyncCp/tlSearchP1Border
src = src.slice(0, cfgIdx) + tail;
writeFileSync('scratch/clean_modeB_run.ts', src);
