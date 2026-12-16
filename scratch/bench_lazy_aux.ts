// Benchmark Lazy Aux (c1, c2, cp) + 5-arg searchP1Fast for remTotal > 9 + lazy hasAux in shiftDfs!
// Built on top of scratch/bench_fast_engine.ts (which already has 1.08s initTables + isLe6 + fsMaskD1).

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/bench_fast_engine.ts', 'utf8');

// Add path arrays for lazy aux (c1, s1, t1, c2, s2, t2, cp) right after ssPath
src = src.replace(
  'const ssPath = new Int32Array(22);',
  `const ssPath = new Int32Array(22);
const c1Path = new Int32Array(22), s1Path = new Int32Array(22), t1Path = new Int32Array(22);
const c2Path = new Int32Array(22), s2Path = new Int32Array(22), t2Path = new Int32Array(22);
const cpPath = new Int32Array(22);`
);

// Add hasAux, auxValid, curHasConj state inside runWorkItem
src = src.replace(
  '  let hasSs = false;\n  let hasU4D4 = false;\n  let ssValid = 0;',
  '  let hasSs = false;\n  let hasU4D4 = false;\n  let hasAux = false;\n  let ssValid = 0;\n  let auxValid = 0;\n  let curHasConj = false;'
);

// Add ensureAuxRoot + syncAux + searchP1Fast right before searchP1
const sp1Marker = '  function searchP1(';
const lazyAuxCode = `  function ensureAuxRoot(): void {
    if (hasAux) return;
    const v = curView, cCur = curCCur;
    const cCp = cCur.cp, cCo = cCur.co, cEp = cCur.ep, cEo = cCur.eo;
    const vc = viewCubies[v];
    const vCp = vc.cp;
    for (let i = 0; i < 8; i++) tmpX.cp[i] = cCp[vCp[i]];
    cpPath[0] = getPerm8(tmpX.cp);
    if (!curHasConj) {
      if (cLen === 0) {
        cCur1.cp.set(cCp); cCur1.co.set(cCo); cCur1.ep.set(cEp); cCur1.eo.set(cEo);
        cCur2.cp.set(cCp); cCur2.co.set(cCo); cCur2.ep.set(cEp); cCur2.eo.set(cEo);
      } else {
        conjugateAxisInto(cCur, 1, cCur1);
        conjugateAxisInto(cCur, 2, cCur2);
      }
      curHasConj = true;
    }
    const ax = v >> 1, invBit = v & 1;
    const vc1 = viewCubies[((ax + 1) % 3) * 2 + invBit];
    const v1Ep = vc1.ep, v1Eo = vc1.eo, v1Cp = vc1.cp, v1Co = vc1.co;
    const c1Ep = cCur1.ep, c1Eo = cCur1.eo, c1Co = cCur1.co;
    let comb1 = 0, k1 = 0, fl1 = 0;
    for (let i = 0; i < 11; i++) {
      const e = v1Ep[i];
      if (c1Ep[e] >= 8) { k1++; comb1 += C_NK[i * 13 + k1]; }
      fl1 = (fl1 << 1) | (c1Eo[e] ^ v1Eo[i]);
    }
    if (c1Ep[v1Ep[11]] >= 8) { k1++; comb1 += C_NK[11 * 13 + k1]; }
    const fsm1 = fsRawToSym[fl1 * N_SLICE + (494 - comb1)];
    c1Path[0] = fsm1 >>> 4; s1Path[0] = fsm1 & 15;
    let tw1 = 0;
    for (let i = 0; i < 7; i++) { const s = c1Co[v1Cp[i]] + v1Co[i]; tw1 = tw1 * 3 + (s >= 3 ? s - 3 : s); }
    t1Path[0] = tw1;

    const vc2 = viewCubies[((ax + 2) % 3) * 2 + invBit];
    const v2Ep = vc2.ep, v2Eo = vc2.eo, v2Cp = vc2.cp, v2Co = vc2.co;
    const c2Ep = cCur2.ep, c2Eo = cCur2.eo, c2Co = cCur2.co;
    let comb2 = 0, k2 = 0, fl2 = 0;
    for (let i = 0; i < 11; i++) {
      const e = v2Ep[i];
      if (c2Ep[e] >= 8) { k2++; comb2 += C_NK[i * 13 + k2]; }
      fl2 = (fl2 << 1) | (c2Eo[e] ^ v2Eo[i]);
    }
    if (c2Ep[v2Ep[11]] >= 8) { k2++; comb2 += C_NK[11 * 13 + k2]; }
    const fsm2 = fsRawToSym[fl2 * N_SLICE + (494 - comb2)];
    c2Path[0] = fsm2 >>> 4; s2Path[0] = fsm2 & 15;
    let tw2 = 0;
    for (let i = 0; i < 7; i++) { const s = c2Co[v2Cp[i]] + v2Co[i]; tw2 = tw2 * 3 + (s >= 3 ? s - 3 : s); }
    t2Path[0] = tw2;

    auxValid = 0;
    hasAux = true;
  }

  function syncAux(targetPos: number): void {
    if (!hasAux) ensureAuxRoot();
    let cc1 = c1Path[auxValid], cs1 = s1Path[auxValid], ct1 = t1Path[auxValid];
    let cc2 = c2Path[auxValid], cs2 = s2Path[auxValid], ct2 = t2Path[auxValid];
    let ccp = cpPath[auxValid];
    for (let i = auxValid; i < targetPos; i++) {
      const m = p1Moves[i];
      const fsm1 = fm[cc1 * 18 + sm1[cs1 * 18 + m]];
      cc1 = fsm1 >>> 4; cs1 = smult[cs1 * 16 + (fsm1 & 15)]; ct1 = tm[ct1 * 18 + mA1[m]];
      const fsm2 = fm[cc2 * 18 + sm2[cs2 * 18 + m]];
      cc2 = fsm2 >>> 4; cs2 = smult[cs2 * 16 + (fsm2 & 15)]; ct2 = tm[ct2 * 18 + mA2[m]];
      ccp = cpm[ccp * 18 + m];
      const ni = i + 1;
      c1Path[ni] = cc1; s1Path[ni] = cs1; t1Path[ni] = ct1;
      c2Path[ni] = cc2; s2Path[ni] = cs2; t2Path[ni] = ct2;
      cpPath[ni] = ccp;
    }
    auxValid = targetPos;
  }

  function searchP1Fast(c0: number, s0: number, t0: number, depth: number, lastFace: number): void {
    const rem = depth - 1;
    const effBest = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;
    const remTotal = rem + (effBest - 1 - curS);
    if (remTotal <= 9 || depth <= 1) {
      const pos = curD1 - depth;
      syncAux(pos);
      searchP1(c0, s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], depth, lastFace);
      return;
    }
    localNodes++;
    if (localNodes > nodeLimit) return;
    const moves = P1_NEXT_MOVES[lastFace];
    const mLen = moves.length;
    const symM0 = P1_SYM_M0[lastFace * 16 + s0];
    const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
    const pos = curD1 - depth;
    const nextPos = pos + 1;

    if (rem <= 9) {
      const checkFmd0 = rem < maxFmd;
      const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
      const minUdPrun = rem < 6 ? 6 - rem : 0;
      const nextNeedsAux = remTotal === 10; // next call has remTotal === 9!
      for (let i = 0; i < mLen; i++) {
        const fsm0 = fm[c0_18 + symM0[i]];
        const nc0 = fsm0 >>> 4;
        if (checkFmd0 && fmd[nc0] > rem) continue;
        const m = moves[i];
        const ns0 = smult[s0_16 + (fsm0 & 15)];
        const nt0 = tm[t0_18 + m];
        const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
        if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;

        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        if (pos < auxValid) auxValid = pos;
        if (nextNeedsAux) {
          syncAux(nextPos);
          searchP1(nc0, ns0, nt0, c1Path[nextPos], s1Path[nextPos], t1Path[nextPos], c2Path[nextPos], s2Path[nextPos], t2Path[nextPos], cpPath[nextPos], rem, mFace[m]);
        } else {
          searchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
        }
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    } else {
      for (let i = 0; i < mLen; i++) {
        const m = moves[i];
        const fsm0 = fm[c0_18 + symM0[i]];
        p1Moves[pos] = m;
        if (pos < ssValid) ssValid = pos;
        if (pos < auxValid) auxValid = pos;
        searchP1Fast(fsm0 >>> 4, smult[s0_16 + (fsm0 & 15)], tm[t0_18 + m], rem, mFace[m]);
        if (localNodes > nodeLimit || curS >= task.bestLen) return;
      }
    }
  }

  function searchP1(`;

if (!src.includes(sp1Marker)) throw new Error('sp1Marker not found');
src = src.replace(sp1Marker, lazyAuxCode);

// Update shiftDfs to make aux (cCur1, cCur2, cp0, axis1, axis2) LAZY when rootMaxTotal > 9!
const shiftBlockStart = src.indexOf('        for (let i = 0; i < 8; i++) tmpX.cp[i] = cCp[vCp[i]];');
const shiftBlockEnd = src.indexOf('      return;\n    }\n    const pos = cLen - depthLeft;');
if (shiftBlockStart < 0 || shiftBlockEnd < 0) throw new Error('shiftBlock bounds not found');

const newShiftBody = `        curView = v;
        curCCur = cCur;
        hasSs = false;
        hasU4D4 = false;
        hasAux = false;
        auxValid = 0;
        const rootMaxTotal = task.bestLen - 1 - cLen;
        if (rootMaxTotal <= 9) {
          ensureAuxRoot();
          if (cPrun[csc[cpPath[0]] * N_TWIST + tc[tw0 * 16 + csi[cpPath[0]]]] > rootMaxTotal) continue;
          const rBit = rootMaxTotal <= 6 ? le6 : rootMaxTotal === 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
          const minRPrun = rootMaxTotal < 6 ? 6 - rootMaxTotal : 0;
          if (fmd[c1Path[0]] > rootMaxTotal) continue;
          const idx1 = c1Path[0] * N_TWIST + tc[t1Path[0] * 16 + s1Path[0]];
          if ((rBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
          if (minRPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minRPrun) continue;
          if (fmd[c2Path[0]] > rootMaxTotal) continue;
          const idx2 = c2Path[0] * N_TWIST + tc[t2Path[0] * 16 + s2Path[0]];
          if ((rBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
          if (minRPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minRPrun) continue;
        }

        const startD1 = h1 > d1Min ? h1 : d1Min;
        for (let d1 = startD1; d1 <= d1Max; d1++) {
          curD1 = d1;
          curS = cLen + d1;
          if (curS >= task.bestLen || task.bestLen <= 14 || localNodes > nodeLimit) break;
          const effBestRoot = task.bestSol !== null && curS >= 13 && task.bestLen > 19 ? 19 : task.bestLen;
          maxD2Cap = task.bestSol === null ? 13 : Math.min(curS <= 5 ? 13 : 12, effBestRoot - 1 - curS);
          ssValid = 0;
          searchP1Fast(cls0, sym0, tw0, d1, 6);
        }
      }
`;

// Also replace `let hasConj = false;` with `curHasConj = false;` in shiftDfs
src = src.replace('      let hasConj = false;', '      curHasConj = false;');
src = src.slice(0, shiftBlockStart) + newShiftBody + src.slice(shiftBlockEnd);

writeFileSync('scratch/bench_lazy_aux_run.ts', src);
