// Experiment Stage 6d:
// Principled EV-per-node tiered scheduler for ~12-14s total budget:
//   Tier 1: >=19 cubes at S=13 (100% chance of <=18, cheap!)
//   Tier 2: 18-move cubes at S=13 cLen=0..1 (~2M/cube high-density sweep -> catches cheap 18->17 wins on OOS!)
//   Tier 3: >=19 cubes at S=14 cLen=0 (100% chance of <=18, high-yield 2.25x G1 density -> cracks stubborn 19-move cubes!)
//   Tier 4: 18-move cubes at S=13 cLen=2..5 (remaining S=13 on 18-move cubes)
//   Tier 5: 17-move & 16-move cubes at S=13, then S=14+ fairly across all remaining cubes!
// Tests Practice (30M, 33M, 36M) + 5 OOS sets (32M, 35M)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage6_run.ts', 'utf8');

const oldLoop = `      const nextS = item.S;
      // Priority tiers:
      //  >=19 at S=13 (2250), >=19 at S=14 c0 (2090) -> resolves 19-move cubes first!
      //  18   at S=13 (1980) -> resolves 18/17 cubes quickly!
      //  17   at S=13 (1820), 16 at S=13 (1680)
      //  18   at S=14 (1830)
      const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const sPen = (nextS - 13) * 150;
      const cPen = item.cLen === 5 ? 40 : 0;
      const nodePen = Math.floor(t.nodesUsed / 1_000_000) * 12;
      const key = lenWeight - sPen - cPen - nodePen;`;

const newLoop = `      const nextS = item.S;
      let key: number;
      if (t.bestLen >= 19 && nextS === 13) {
        key = 3200 - item.cLen * 5 - Math.floor(t.nodesUsed / 1_000_000) * 4;
      } else if (t.bestLen === 18 && nextS === 13 && item.cLen <= 1) {
        key = 2800 - item.cLen * 10 - Math.floor(t.nodesUsed / 1_000_000) * 10;
      } else if (t.bestLen >= 19 && nextS === 14 && item.cLen === 0) {
        key = 2500 - Math.floor(t.nodesUsed / 1_000_000) * 6;
      } else if (t.bestLen === 18 && nextS === 13) {
        key = 2200 - Math.floor(t.nodesUsed / 1_000_000) * 12;
      } else if (t.bestLen >= 19) {
        key = 2050 - (nextS - 14) * 150 - Math.floor(t.nodesUsed / 1_000_000) * 8;
      } else if (t.bestLen === 17 && nextS === 13) {
        key = 1900 - Math.floor(t.nodesUsed / 1_000_000) * 10;
      } else if (t.bestLen === 16 && nextS === 13) {
        key = 1750 - Math.floor(t.nodesUsed / 1_000_000) * 10;
      } else {
        key = t.bestLen * 100 - (nextS - 14) * 150 - Math.floor(t.nodesUsed / 1_000_000) * 10;
      }`;

if (!src.includes(oldLoop)) throw new Error('oldLoop not found');
src = src.replace(oldLoop, newLoop);

src = src.replace(
  'for (const budget of [24_000_000, 28_000_000, 32_000_000, 36_000_000]) {',
  'for (const budget of [30_000_000, 33_000_000, 36_000_000, 38_000_000]) {'
);
src = src.replace(
  'solveSet(tasks, 30_000_000);',
  'solveSet(tasks, 33_000_000);'
);
src = src.replace(
  'OOS-\' + s + \' (30M)',
  'OOS-\' + s + \' (33M)'
);
src = src.replace(
  'OOS MEAN (30M, 5 sets):',
  'OOS MEAN (33M, 5 sets):'
);

writeFileSync('scratch/exp_stage6d_run.ts', src);
