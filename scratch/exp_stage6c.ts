// Experiment Stage 6c:
// - Keep S=13 cLen=5 on >=19 cubes (critical: finds 19->18 at S=13!)
// - Raise >=19 priority weight (2380, nodePen * 10) so >=19 cubes finish S=14 cLen=0 instead of stalling at 50%!
// - Tests Practice (28M, 32M, 35M -> ~11-14s total!) + 5 independent OOS sets at 32M (~12-14s total!)

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage6_run.ts', 'utf8');

src = src.replace(
  `      const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const sPen = (nextS - 13) * 150;
      const cPen = item.cLen === 5 ? 40 : 0;
      const nodePen = Math.floor(t.nodesUsed / 1_000_000) * 12;`,
  `      const lenWeight = t.bestLen >= 19 ? 2380 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const sPen = (nextS - 13) * 150;
      const cPen = item.cLen === 5 ? 25 : 0;
      const nodePen = Math.floor(t.nodesUsed / 1_000_000) * 10;`
);

src = src.replace(
  'for (const budget of [24_000_000, 28_000_000, 32_000_000, 36_000_000]) {',
  'for (const budget of [28_000_000, 32_000_000, 35_000_000]) {'
);
src = src.replace(
  'solveSet(tasks, 30_000_000);',
  'solveSet(tasks, 32_000_000);'
);
src = src.replace(
  'OOS-\' + s + \' (30M)',
  'OOS-\' + s + \' (32M)'
);
src = src.replace(
  'OOS MEAN (30M, 5 sets):',
  'OOS MEAN (32M, 5 sets):'
);

writeFileSync('scratch/exp_stage6c_run.ts', src);
