// Experiment Stage 5c:
// - Fix cap=4M truncation bug on S=14 cLen=0 when bestLen>=19 (use cap=10M for cLen===0 so no view is ever aborted mid-search!)
// - Also test giving cheap bestLen<=16 cubes a shot at S=14 cLen=0 (only ~1-2M nodes for all 6 views when maxD2<=1!)
// - Test Practice (85M) + 5 OOS sets (85M)

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/exp_stage5b_run.ts', 'utf8');

// 1. Raise per-item cap for cLen===0 (and S=14) from 4M to 10M so views on bestLen>=19 are NEVER truncated!
src = src.replace(
  'setNodes += runWorkItem(t, item, Math.min(totalSetBudget - setNodes, 4_000_000));\n  }\n}\n\ninitTables();',
  'const itemCap = item.cLen === 0 ? 10_000_000 : 4_000_000;\n    setNodes += runWorkItem(t, item, Math.min(totalSetBudget - setNodes, itemCap));\n  }\n}\n\ninitTables();'
);

// 2. Skip S=13 cLen=5 on bestLen===16 (move straight to S=14 cLen=0 which is faster and higher yield!)
// And allow bestLen===15 to also check S=13 cLen=0..4 (tiny cost ~0.3M!)
src = src.replace(
  `  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestKey = -1e9;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 15 || t.workIdx >= t.workQueue.length) continue;
      const item = t.workQueue[t.workIdx];
      if (item.S !== 13) continue;
      if (t.bestLen === 16 && item.cLen === 5) continue;
      const key = t.bestLen * 100 - item.cLen * 5;
      if (key > bestKey) { bestKey = key; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
    setNodes += runWorkItem(t, item, Math.min(totalSetBudget - setNodes, 4_000_000));
  }`,
  `  // Pass 2: Exhaust S = 13 (cLen=0..5 for bestLen>=17, cLen=0..4 for bestLen=15,16), hardest cubes first
  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestKey = -1e9;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      const item = t.workQueue[t.workIdx];
      if (item.S !== 13) continue;
      if (t.bestLen <= 16 && item.cLen === 5) {
        // Advance past S=13 cLen=5 shards directly to S=14 cLen=0 on <=16 cubes!
        while (t.workIdx < t.workQueue.length && t.workQueue[t.workIdx].S === 13 && t.workQueue[t.workIdx].cLen === 5) t.workIdx++;
        continue;
      }
      const key = t.bestLen * 100 - item.cLen * 5;
      if (key > bestKey) { bestKey = key; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
    setNodes += runWorkItem(t, item, Math.min(totalSetBudget - setNodes, 4_000_000));
  }`
);

// Only run 85M on practice (skip 95M to save 35s) + 5 OOS sets at 85M
src = src.replace(
  'for (const budget of [85_000_000, 95_000_000]) {',
  'for (const budget of [85_000_000]) {'
);

writeFileSync('scratch/exp_stage5c_run.ts', src);
