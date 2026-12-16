// Experiment Stage 5b:
// - Calibrated shiftDfs accounting: localNodes += 1 per view check (matches exact ~420ns/node of searchP1 -> flat runtime across all sets!)
// - Fused comb + fl loop in shiftDfs
// - Improved Pass 3 scheduler: strong priority for >=19 (2140), no +140 bug on S=13 cLen=5 for 16-move cubes
// Tests Practice (85M, 95M) + 5 OOS sets (85M)

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage5.ts', 'utf8');

// 1. Change localNodes += 2 -> localNodes++ in shiftDfs
src = src.replace('        localNodes += 2;', '        localNodes++;');

// 2. Fuse comb + fl0 loop in shiftDfs
src = src.replace(
  `        let comb = 0, k = 0;
        for (let i = 0; i < 12; i++) if (cEp[vEp[i]] >= 8) { k++; comb += C_NK[i * 13 + k]; }
        const sl0 = 494 - comb;
        let fl0 = 0;
        for (let i = 0; i < 11; i++) fl0 = (fl0 << 1) | (cEo[vEp[i]] ^ vEo[i]);`,
  `        let comb = 0, k = 0, fl0 = 0;
        for (let i = 0; i < 11; i++) {
          const e = vEp[i];
          if (cEp[e] >= 8) { k++; comb += C_NK[i * 13 + k]; }
          fl0 = (fl0 << 1) | (cEo[e] ^ vEo[i]);
        }
        if (cEp[vEp[11]] >= 8) { k++; comb += C_NK[11 * 13 + k]; }
        const sl0 = 494 - comb;`
);

// 3. Fix Pass 3 scheduler weights (stronger >=19 priority so 19-move cubes finish S=14 cLen=0, and penalize cLen=5 so 16-move S13c5 doesn't steal budget from 18-move S14c0!)
src = src.replace(
  `      const lenWeight = t.bestLen >= 19 ? 2040 : t.bestLen === 18 ? 1860 : t.bestLen === 17 ? 1730 : t.bestLen === 16 ? 1580 : 1400;
      const key = lenWeight - (nextS - 14) * 140 - Math.floor(t.nodesUsed / 1_000_000) * 11;`,
  `      const lenWeight = t.bestLen >= 19 ? 2140 : t.bestLen === 18 ? 1880 : t.bestLen === 17 ? 1750 : t.bestLen === 16 ? 1600 : 1480;
      const c5Pen = item.cLen === 5 ? 160 : 0;
      const key = lenWeight - (nextS - 14) * 140 - c5Pen - Math.floor(t.nodesUsed / 1_000_000) * 9;`
);

// 4. Test 85M and 95M on Practice + 85M on 5 OOS sets
src = src.replace(
  'for (const budget of [90_000_000, 105_000_000]) {',
  'for (const budget of [85_000_000, 95_000_000]) {'
);
src = src.replace(
  'solveSet(tasks, 95_000_000);',
  'solveSet(tasks, 85_000_000);'
);
src = src.replace(
  'OOS-${setNum} (95M)',
  'OOS-${setNum} (85M)'
);
src = src.replace(
  'Math.round(95e6/(dt/1000))',
  'Math.round(85e6/(dt/1000))'
);

writeFileSync('scratch/exp_stage5b_run.ts', src);
