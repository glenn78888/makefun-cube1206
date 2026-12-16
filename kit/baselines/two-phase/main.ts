// make.fun's own two-phase 1.0.0, rubiks-cube-solver-01's house baseline: Herbert Kociemba's two-phase algorithm as
// cubejs 1.3.2 implements it (twophase.mjs, ported from its src/solve.coffee; cube.mjs from its src/cube.coffee; MIT,
// NOTICE), at its first solution of at most 22 moves, as cubejs's solve() answers: no longer search, one view of
// the cube. Its search counts nodes, never the clock.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solve } from './twophase.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves } = solve(cube, { maxLength: 22, first: true });
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
