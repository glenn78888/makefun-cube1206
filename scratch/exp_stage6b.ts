// Experiment Stage 6b:
// - On bestLen >= 19 cubes, skip slow S=13 cLen=5 and jump directly into high-yield S=14 cLen=0!
// - Give bestLen >= 19 enough priority to complete S=14 cLen=0 (~15-17M) instead of abandoning halfway!
// - Tests Practice (26M, 30M, 34M) + 5 independent OOS sets (30M)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage6_run.ts', 'utf8');

// 1. Update unified scheduler:
//    - Skip S=13 cLen=5 on bestLen <= 16 AND bestLen >= 19 (on >=19, S=14 cLen=0 has much higher G1 yield/node!)
//    - Raise >=19 weight so it finishes S=14 cLen=0 instead of stalling at 50%
src = src.replace(
  `      if (t.bestLen <= 16 && item.S === 13 && item.cLen === 5) {
        while (t.workIdx < t.workQueue.length && t.workQueue[t.workIdx].S === 13 && t.workQueue[t.workIdx].cLen === 5) t.workIdx++;
        if (t.workIdx >= t.workQueue.length) continue;
        item = t.workQueue[t.workIdx];
      }
      const nextS = item.S;
      // Priority tiers:
      //  >=19 at S=13 (2250), >=19 at S=14 c0 (2090) -> resolves 19-move cubes first!
      //  18   at S=13 (1980) -> resolves 18/17 cubes quickly!
      //  17   at S=13 (1820), 16 at S=13 (1680)
      //  18   at S=14 (1830)
      const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const sPen = (nextS - 13) * 150;
      const cPen = item.cLen === 5 ? 40 : 0;
      const nodePen = Math.floor(t.nodesUsed / 1_000_000) * 12;
      const key = lenWeight - sPen - cPen - nodePen;`,
  `      if ((t.bestLen <= 16 || t.bestLen >= 19) && item.S === 13 && item.cLen === 5) {
        while (t.workIdx < t.workQueue.length && t.workQueue[t.workIdx].S === 13 && t.workQueue[t.workIdx].cLen === 5) t.workIdx++;
        if (t.workIdx >= t.workQueue.length) continue;
        item = t.workQueue[t.workIdx];
      }
      const nextS = item.S;
      const lenWeight = t.bestLen >= 19 ? 2360 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const sPen = (nextS - 13) * 150;
      const cPen = item.cLen === 5 ? 40 : 0;
      const nodePen = Math.floor(t.nodesUsed / 1_000_000) * 10;
      const key = lenWeight - sPen - cPen - nodePen;`
);

src = src.replace(
  'for (const budget of [24_000_000, 28_000_000, 32_000_000, 36_000_000]) {',
  'for (const budget of [26_000_000, 30_000_000, 34_000_000]) {'
);

writeFileSync('scratch/exp_stage6b_run.ts', src);
