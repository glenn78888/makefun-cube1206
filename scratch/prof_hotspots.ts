// Profile initTables breakdown + searchP1 depth histogram + shiftDfs/searchP2 time
// AND test pure speedups:
//  1) initTables: m-outer L1-cache loop flip + transposed tmT/tcT + 6-move quarter-turn derivation
//  2) searchP1: fsMaskD1/D2/D3/D4 bitmasks + lazy axis1/2 setup at rem===1

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// First, let's profile the exact breakdown of exp_stage6_run's initTables and searchP1
let src = readFileSync('scratch/exp_stage6_run.ts', 'utf8');

// Let's write a standalone quick profiler script that patches exp_stage6_run.ts minimally
// to measure: (a) each initTables phase, (b) searchP1 calls by depth, (c) shiftDfs calls, (d) enterP2/searchP2 calls
const profCode = src
  .replace(
    'const tInit0 = performance.now();',
    'const tInit0 = performance.now(); let tMark = tInit0; const logT = (s: string) => { const now = performance.now(); console.log("  init " + s + ": " + (now - tMark).toFixed(1) + "ms"); tMark = now; };'
  )
  .replace(
    '  // FlipSlice symmetry classes',
    '  logT("basic");\n  // FlipSlice symmetry classes'
  )
  .replace(
    '  // FlipSlice x Twist pruning table',
    '  logT("fsSym");\n  // FlipSlice x Twist pruning table'
  )
  .replace(
    '    // Depth 7 -> 8:',
    '    logT("fs0..7");\n    // Depth 7 -> 8:'
  )
  .replace(
    '    // Depth 8 -> 9:',
    '    logT("fs7->8");\n    // Depth 8 -> 9:'
  )
  .replace(
    '  // Phase 2 move tables',
    '  logT("fs8->9");\n  // Phase 2 move tables'
  )
  .replace(
    '  // Exact 8-Corner Pruning Table',
    '  logT("p2Moves");\n  // Exact 8-Corner Pruning Table'
  )
  .replace(
    '  // Queue-based BFS for Phase 2 pruning tables',
    '  logT("cornerPrun");\n  // Queue-based BFS for Phase 2 pruning tables'
  )
  .replace(
    'console.log(`initTables TOTAL:',
    'logT("p2Prun");\nconsole.log(`initTables TOTAL:'
  )
  .replace(
    'function runWorkItem(',
    'const depthHits = new Int32Array(20); let shiftLeafHits = 0, enterP2Hits = 0, searchP2Hits = 0, d2MaskHit = 0, d2TwHit = 0;\nfunction runWorkItem('
  )
  .replace(
    '    localNodes++;\n    if (localNodes > nodeLimit) return false;',
    '    localNodes++; searchP2Hits++;\n    if (localNodes > nodeLimit) return false;'
  )
  .replace(
    '  function enterP2(cp: number, lastFace: number): void {',
    '  function enterP2(cp: number, lastFace: number): void {\n    enterP2Hits++;'
  )
  .replace(
    '    localNodes++;\n    if (localNodes > nodeLimit) return;',
    '    localNodes++; depthHits[depth]++;\n    if (localNodes > nodeLimit) return;'
  )
  .replace(
    '        localNodes++;\n        if (task.bestLen <= 14',
    '        localNodes++; shiftLeafHits++;\n        if (task.bestLen <= 14'
  )
  .replace(
    'for (const budget of [24_000_000, 28_000_000, 32_000_000, 36_000_000]) {',
    'for (const budget of [30_000_000]) {'
  )
  .replace(
    'for (let s = 1; s <= 5; s++) {',
    'console.log("HIST:", Array.from(depthHits.slice(0, 15)).map((v,i)=>v?`d${i}:${(v/1e6).toFixed(2)}M`:"").filter(Boolean).join(" "), `shiftLeaf:${(shiftLeafHits/1e6).toFixed(2)}M enterP2:${(enterP2Hits/1e6).toFixed(2)}M p2:${(searchP2Hits/1e6).toFixed(2)}M`);\nfor (let s = 1; s <= 0; s++) {'
  );

import { writeFileSync } from 'node:fs';
writeFileSync('scratch/prof_stage6_run.ts', profCode);
