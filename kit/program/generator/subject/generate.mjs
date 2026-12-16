// rubiks-cube-solver-01's generator (scripts/releases/new-solver-home.ts's contract): instance k of a set is one
// scrambled cube. The scramble is a random face-turn sequence of drawn length L, 16 to 18 moves, with no cancelling
// neighbours: never the same face twice running, and two opposite faces only in the order U D, R L, F B (so no U D U
// either), each move one of the 18 (cube.mjs). cube.txt holds the scrambled cube's facelet string and a newline; the
// scramble itself is never in the input. The key is {L, par}: the scramble's inverse solves the cube in L moves, so L is
// an upper bound on the cube's optimal distance, known by construction (no optimal solver runs at draw time); par, L
// less PAR_MARGIN moves, is the length a solution is scored against (the checker), a bar under that bound, since a
// strong two-phase search finds solutions near L itself.

import { Cube } from './cube.mjs';

export const MIN_LENGTH = 16;
export const MAX_LENGTH = 18;
/** Moves under the scramble's length that par sits. */
export const PAR_MARGIN = 2;

export function generate(rng) {
  for (;;) {
    const L = rng.int(MIN_LENGTH, MAX_LENGTH);
    const moves = [];
    let last = -1;
    while (moves.length < L) {
      const m = rng.int(0, 17);
      const face = (m / 3) | 0;
      if (last !== -1 && (face === last || face === last - 3)) continue;
      moves.push(m);
      last = face;
    }
    const cube = new Cube().apply(moves);
    // A sequence that happens to restore the cube is drawn again (no sequence this short can, but the key promises it).
    if (cube.isSolved()) continue;
    return { files: { 'cube.txt': cube.toFacelets() + '\n' }, key: { L, par: L - PAR_MARGIN } };
  }
}
