// Experiment Stage 5d:
// - Adds effBestLen = (task.bestSol !== null && curS >= 13 && task.bestLen > 19) ? 19 : task.bestLen
//   so cubes that exit S<=12 with bestLen=20/21 don't explode S=13 to 21M nodes with maxD2=6/7!
// - Tests 80M budget on Practice + 5 independent OOS sets (50 cubes)

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage5c_run.ts', 'utf8');

// Add helper inline effBest inside runWorkItem: whenever task.bestSol !== null && curS >= 13 && task.bestLen > 19, target <= 18 (effBest = 19)!
src = src.replace(
  'const maxD2 = task.bestLen - 1 - curS;',
  'const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;\n    const maxD2 = effBest - 1 - curS;'
);
src = src.replace(
  'const maxD2 = task.bestLen - 1 - curS;\n    if (maxD2 < 0) return;\n    const exBit',
  'const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;\n    const maxD2 = effBest - 1 - curS;\n    if (maxD2 < 0) return;\n    const exBit'
);
src = src.replace(
  'const remTotal = rem + (task.bestLen - 1 - curS);',
  'const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;\n    const remTotal = rem + (effBest - 1 - curS);'
);
src = src.replace(
  'maxD2Cap = task.bestSol === null ? 13 : Math.min(curS <= 5 ? 13 : 12, task.bestLen - 1 - curS);',
  'const effBestRoot = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;\n          maxD2Cap = task.bestSol === null ? 13 : Math.min(curS <= 5 ? 13 : 12, effBestRoot - 1 - curS);'
);

// Test 80M budget on Practice + 5 OOS sets
src = src.replace('for (const budget of [85_000_000]) {', 'for (const budget of [80_000_000, 85_000_000]) {');
src = src.replace('solveSet(tasks, 85_000_000);', 'solveSet(tasks, 80_000_000);');
src = src.replace('OOS-${setNum} (85M)', 'OOS-${setNum} (80M)');
src = src.replace('Math.round(85e6/(dt/1000))', 'Math.round(80e6/(dt/1000))');

writeFileSync('scratch/exp_stage5d_run.ts', src);
