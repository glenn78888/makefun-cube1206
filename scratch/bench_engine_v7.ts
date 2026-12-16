// Stage 7 Engine Speedup Benchmark (pure throughput & pruning efficiency, ZERO scheduling change):
// A) Baseline: current Stage 6 (main.ts)
// B) De-closured top-level engine + scalar curBestLen + packed fmd in fsMove (bits 20..23)
// C) B + truly lazy syncAux INSIDE remTotal===9 (only syncs if a child actually survives axis 0!)
// D) C + split lazy sync (ax1 synced first -> ax2 synced only if ax1 passes -> cp synced only if ax2 passes!)
// E) C with remTotal <= 8 instead of <= 9 (test if skipping weak remTotal=9 checks is faster in WALL TIME!)

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Let's build a clean standalone benchmark by importing/embedding Stage 6's tables and testing variants B, C, D, E!
// First, let's generate scratch/bench_v7_run.ts from main.ts with top-level hoisted engine + packed fmd + configurable modes.

let src = readFileSync('main.ts', 'utf8');

// 1. Pack fmd into bits 20..23 of fsMove right after fsMinDist is computed!
const fmdEnd = `    const rFsm = fsMove[3];
    DEPTH1_CLS = rFsm >>> 4;`;
const fmdPack = `    // Pack fsMinDist[ncls] into bits 20..23 of fsMove: (fmd << 20) | (ncls << 4) | sym
    for (let i = 0; i < fsMove.length; i++) {
      const v = fsMove[i];
      fsMove[i] = (fsMinDist[v >>> 4] << 20) | v;
    }
    const rFsm = fsMove[3];
    DEPTH1_CLS = (rFsm >>> 4) & 0xffff;`;
if (!src.includes(fmdEnd)) throw new Error('fmdEnd not found');
src = src.replace(fmdEnd, fmdPack);

// Fix all other `fsMove[...] >>> 4` in initTables (DEPTH1_FINISH, fsMaskD1, fs0..6, expandLayer) to mask `& 0xffff`!
src = src.replace(
  'for (let m = 0; m < 18; m++) if (!IS_P2_MOVE[m] && (fsMove[DEPTH1_CLS * 18 + m] >>> 4) === 0) repFin.push(m);',
  'for (let m = 0; m < 18; m++) if (!IS_P2_MOVE[m] && ((fsMove[DEPTH1_CLS * 18 + m] >>> 4) & 0xffff) === 0) repFin.push(m);'
);
src = src.replace(
  'for (let m = 0; m < 18; m++) if ((fsMove[base + m] >>> 4) === DEPTH1_CLS) mask |= 1 << m;',
  'for (let m = 0; m < 18; m++) if (((fsMove[base + m] >>> 4) & 0xffff) === DEPTH1_CLS) mask |= 1 << m;'
);
src = src.replace(
  'const fsm = fm[cls18 + m], ncls = fsm >>> 4;',
  'const fsm = fm[cls18 + m], ncls = (fsm >>> 4) & 0xffff;'
);
src = src.replace(
  'const fsm = fm[cls18 + m], nc = fsm >>> 4, sym = fsm & 15;',
  'const fsm = fm[cls18 + m], nc = (fsm >>> 4) & 0xffff, sym = fsm & 15;'
);

// Replace runWorkItem + solveSet + entry point with top-level hoisted engine supporting modes B, C, D, E!
const rwiIdx = src.indexOf('function runWorkItem(');
if (rwiIdx < 0) throw new Error('runWorkItem not found');

const topLevelEngine = `
// Top-level engine state (ZERO closures, ZERO heap context slots!)
let gTask!: CubeTask;
let gViewCubies!: Cubie[];
let gViewAxes!: number[];
let gViewInvs!: boolean[];
let gCube!: Cubie;
let gBestLen = 30;
let gHasSol = false;
let gCLen = 0;
let gD1Min = 0;
let gD1Max = 0;
let gFirstCIdx = -1;
let gOnlyView = -1;
let gNodeLimit = 0;
let gLocalNodes = 0;
let gCurD1 = 0;
let gCurS = 0;
let gCurView = 0;
let gCurCCur: Cubie = cStack[0];
let gHasSs = false;
let gHasU4D4 = false;
let gHasAux = false;
let gHasConj = false;
let gSsValid = 0;
let gAuxValid = 0;
let gAx1Valid = 0;
let gAx2Valid = 0;
let gCpValid = 0;
let gCurXU4 = 0;
let gCurXD4 = 0;
let gP2TargetDepth = 0;
let gMaxD2Cap = 12;
let gAuxThresh = 9; // 9 for modes B/C/D, 8 for mode E
let gEngineMode = 0; // 0=B (hoisted+packed), 1=C (lazy inside remTotal===9), 2=D (split lazy ax1/ax2/cp), 3=E (remTotal<=8)

// Flat move tables for zero double-indirection
const P1_NEXT_FLAT = new Uint8Array(7 * 18);
const P1_NEXT_LEN = new Uint8Array(7);
for (let lf = 0; lf <= 6; lf++) {
  const u = P1_NEXT_MOVES[lf];
  P1_NEXT_LEN[lf] = u.length;
  for (let i = 0; i < u.length; i++) P1_NEXT_FLAT[lf * 18 + i] = u[i];
}

function tlSearchP2(cp: number, ep: number, sp: number, depth: number, lastFace: number): boolean {
  if (depth === 0) {
    if (cp === 0 && ep === 0 && sp === 0) {
      const raw: number[] = new Array(gCurD1 + gP2TargetDepth + gCLen);
      for (let i = 0; i < gCurD1; i++) raw[i] = p1Moves[i];
      for (let i = 0; i < gP2TargetDepth; i++) raw[gCurD1 + i] = P2_TO_P1[p2Moves[i]];
      for (let i = 0; i < gCLen; i++) raw[gCurD1 + gP2TargetDepth + i] = cMoves[i];
      const cand = unmapSolution(raw, gViewAxes[gCurView], gViewInvs[gCurView]);
      if (cand.length < gBestLen && isSolvedCubie(applyMovesCubie(gCube, cand))) {
        gTask.bestSol = cand;
        gTask.bestLen = cand.length;
        gBestLen = cand.length;
        gHasSol = true;
        return true;
      }
    }
    return false;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return false;
  const moves = depth === gP2TargetDepth ? P2_FIRST_MOVES[lastFace] : P2_NEXT_MOVES[lastFace];
  const cpM = cp * 18, epM = ep * 10, spM = sp * 10, rem = depth - 1;
  for (let i = 0; i < moves.length; i++) {
    const m2 = moves[i];
    const ncp = cpermMove[cpM + P2_TO_P1[m2]];
    const nsp = spermMoveP2[spM + m2];
    if (cpermSlicePrun[ncp * 24 + nsp] > rem) continue;
    const nep = epermMoveP2[epM + m2];
    if (epermSlicePrun[nep * 24 + nsp] > rem) continue;
    if (rem > 0) {
      const h3 = cpermEcombPrun[cpermSymClass[ncp] * N_COMB + ecombSymConj[epermToEcomb[nep] * 16 + cpermSymIdx[ncp]]];
      if (h3 > rem) continue;
    }
    p2Moves[gP2TargetDepth - depth] = m2;
    if (tlSearchP2(ncp, nep, nsp, rem, P2_FACE[m2])) return true;
    if (gLocalNodes > gNodeLimit) return false;
  }
  return false;
}

function tlEnterP2(cp: number, lastFace: number): void {
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const maxD2 = effBest - 1 - gCurS;
  if (maxD2 < 0) return;

  if (!gHasSs) {
    const vc = gViewCubies[gCurView];
    const cEp = gCurCCur.ep, vEp = vc.ep;
    for (let i = 0; i < 12; i++) tmpX.ep[i] = cEp[vEp[i]];
    ssPath[0] = getSliceSorted(tmpX.ep);
    gSsValid = 0;
    gHasSs = true;
  }
  for (let i = gSsValid; i < gCurD1; i++) {
    ssPath[i + 1] = sliceSortedMove[ssPath[i] * 18 + p1Moves[i]];
  }
  gSsValid = gCurD1;
  const ss = ssPath[gCurD1];
  const h1 = cpermSlicePrun[cp * 24 + ss];
  if (h1 > maxD2) return;

  if (!gHasU4D4) {
    gCurXU4 = getU4E(tmpX.ep);
    gCurXD4 = getD4E(tmpX.ep);
    gHasU4D4 = true;
  }
  let u4 = gCurXU4, d4 = gCurXD4;
  for (let i = 0; i < gCurD1; i++) {
    const m = p1Moves[i];
    u4 = u4eMove[u4 * 18 + m];
    d4 = d4eMove[d4 * 18 + m];
  }
  const ep = mergeUD[u4 * 24 + (d4 % 24)];
  const h2 = epermSlicePrun[ep * 24 + ss];
  if (h2 > maxD2) return;
  const h3 = cpermEcombPrun[cpermSymClass[cp] * N_COMB + ecombSymConj[epermToEcomb[ep] * 16 + cpermSymIdx[cp]]];
  if (h3 > maxD2) return;

  const h = h1 > h2 ? (h1 > h3 ? h1 : h3) : (h2 > h3 ? h2 : h3);
  if (h === 0) {
    gP2TargetDepth = 0;
    tlSearchP2(0, 0, 0, 0, lastFace);
    return;
  }
  const cap = maxD2 < gMaxD2Cap ? maxD2 : gMaxD2Cap;
  for (let d2 = h; d2 <= cap; d2++) {
    if (gCurS + d2 >= gBestLen) break;
    gP2TargetDepth = d2;
    if (tlSearchP2(cp, ep, ss, d2, lastFace)) return;
    if (gLocalNodes > gNodeLimit) return;
  }
}

function tlEnsureAuxRoot(): void {
  if (gHasAux) return;
  const v = gCurView, cCur = gCurCCur;
  const cCp = cCur.cp, cCo = cCur.co, cEp = cCur.ep, cEo = cCur.eo;
  const vc = gViewCubies[v];
  const vCp = vc.cp;
  for (let i = 0; i < 8; i++) tmpX.cp[i] = cCp[vCp[i]];
  cpPath[0] = getPerm8(tmpX.cp);
  if (!gHasConj) {
    if (gCLen === 0) {
      cCur1.cp.set(cCp); cCur1.co.set(cCo); cCur1.ep.set(cEp); cCur1.eo.set(cEo);
      cCur2.cp.set(cCp); cCur2.co.set(cCo); cCur2.ep.set(cEp); cCur2.eo.set(cEo);
    } else {
      conjugateAxisInto(cCur, 1, cCur1);
      conjugateAxisInto(cCur, 2, cCur2);
    }
    gHasConj = true;
  }
  const ax = v >> 1, invBit = v & 1;
  const vc1 = gViewCubies[((ax + 1) % 3) * 2 + invBit];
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

  const vc2 = gViewCubies[((ax + 2) % 3) * 2 + invBit];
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

  gAuxValid = 0;
  gAx1Valid = 0;
  gAx2Valid = 0;
  gCpValid = 0;
  gHasAux = true;
}

function tlSyncAux(targetPos: number): void {
  if (!gHasAux) tlEnsureAuxRoot();
  const fm = fsMove, sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2, smult = SYM_MULT, tm = twistMove, mA1 = moveURF3, mA2 = moveURF3Inv, cpm = cpermMove;
  let cc1 = c1Path[gAuxValid], cs1 = s1Path[gAuxValid], ct1 = t1Path[gAuxValid];
  let cc2 = c2Path[gAuxValid], cs2 = s2Path[gAuxValid], ct2 = t2Path[gAuxValid];
  let ccp = cpPath[gAuxValid];
  for (let i = gAuxValid; i < targetPos; i++) {
    const m = p1Moves[i];
    const fsm1 = fm[cc1 * 18 + sm1[cs1 * 18 + m]];
    cc1 = (fsm1 >>> 4) & 0xffff; cs1 = smult[cs1 * 16 + (fsm1 & 15)]; ct1 = tm[ct1 * 18 + mA1[m]];
    const fsm2 = fm[cc2 * 18 + sm2[cs2 * 18 + m]];
    cc2 = (fsm2 >>> 4) & 0xffff; cs2 = smult[cs2 * 16 + (fsm2 & 15)]; ct2 = tm[ct2 * 18 + mA2[m]];
    ccp = cpm[ccp * 18 + m];
    const ni = i + 1;
    c1Path[ni] = cc1; s1Path[ni] = cs1; t1Path[ni] = ct1;
    c2Path[ni] = cc2; s2Path[ni] = cs2; t2Path[ni] = ct2;
    cpPath[ni] = ccp;
  }
  gAuxValid = targetPos;
}

function tlSyncAx1(targetPos: number): void {
  if (!gHasAux) tlEnsureAuxRoot();
  const fm = fsMove, sm1 = SYM_MOVE_A1, smult = SYM_MULT, tm = twistMove, mA1 = moveURF3;
  let cc1 = c1Path[gAx1Valid], cs1 = s1Path[gAx1Valid], ct1 = t1Path[gAx1Valid];
  for (let i = gAx1Valid; i < targetPos; i++) {
    const m = p1Moves[i];
    const fsm1 = fm[cc1 * 18 + sm1[cs1 * 18 + m]];
    cc1 = (fsm1 >>> 4) & 0xffff; cs1 = smult[cs1 * 16 + (fsm1 & 15)]; ct1 = tm[ct1 * 18 + mA1[m]];
    const ni = i + 1;
    c1Path[ni] = cc1; s1Path[ni] = cs1; t1Path[ni] = ct1;
  }
  gAx1Valid = targetPos;
}

function tlSyncAx2(targetPos: number): void {
  const fm = fsMove, sm2 = SYM_MOVE_A2, smult = SYM_MULT, tm = twistMove, mA2 = moveURF3Inv;
  let cc2 = c2Path[gAx2Valid], cs2 = s2Path[gAx2Valid], ct2 = t2Path[gAx2Valid];
  for (let i = gAx2Valid; i < targetPos; i++) {
    const m = p1Moves[i];
    const fsm2 = fm[cc2 * 18 + sm2[cs2 * 18 + m]];
    cc2 = (fsm2 >>> 4) & 0xffff; cs2 = smult[cs2 * 16 + (fsm2 & 15)]; ct2 = tm[ct2 * 18 + mA2[m]];
    const ni = i + 1;
    c2Path[ni] = cc2; s2Path[ni] = cs2; t2Path[ni] = ct2;
  }
  gAx2Valid = targetPos;
}

function tlSyncCp(targetPos: number): void {
  const cpm = cpermMove;
  let ccp = cpPath[gCpValid];
  for (let i = gCpValid; i < targetPos; i++) {
    ccp = cpm[ccp * 18 + p1Moves[i]];
    cpPath[i + 1] = ccp;
  }
  gCpValid = targetPos;
}

function tlFinishDepth1(
  s0: number, t0: number,
  c1: number, s1: number, t1: number,
  c2: number, s2: number, t2: number,
  cp: number, lastFace: number
): void {
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, cPrun = cornerPrun;
  const sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2, smult = SYM_MULT;
  const mA1 = moveURF3, mA2 = moveURF3Inv, mFace = MOVE_FACE;

  const lf18 = lastFace * 18, t0_18 = t0 * 18, cp18 = cp * 18;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const maxD2 = effBest - 1 - gCurS;
  if (maxD2 < 0) return;
  const exBit = maxD2 <= 6 ? le6 : maxD2 === 7 ? le7 : maxD2 === 8 ? le8 : le9;
  const minExPrun = maxD2 < 6 ? 6 - maxD2 : 0;
  const exFmdLim = maxD2 < MAX_FMD ? ((maxD2 + 1) << 20) - 1 : 0x7fffffff;

  for (let k = 0; k < 2; k++) {
    const m = DEPTH1_FINISH[s0 * 2 + k];
    if (!MOVE_ALLOWED[lf18 + m] || tm[t0_18 + m] !== 0) continue;
    const nCp = cpm[cp18 + m];
    if (maxD2 <= gAuxThresh) {
      const fsm1 = fm[c1 * 18 + sm1[s1 * 18 + m]];
      if (fsm1 > exFmdLim) continue;
      const nc1 = (fsm1 >>> 4) & 0xffff;
      const ns1 = smult[s1 * 16 + (fsm1 & 15)];
      const nt1 = tm[t1 * 18 + mA1[m]];
      const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
      if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

      const fsm2 = fm[c2 * 18 + sm2[s2 * 18 + m]];
      if (fsm2 > exFmdLim) continue;
      const nc2 = (fsm2 >>> 4) & 0xffff;
      const ns2 = smult[s2 * 16 + (fsm2 & 15)];
      const nt2 = tm[t2 * 18 + mA2[m]];
      const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
      if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

      if (cPrun[csc[nCp] * N_TWIST] > maxD2) continue;
    }
    p1Moves[gCurD1 - 1] = m;
    if (gCurD1 - 1 < gSsValid) gSsValid = gCurD1 - 1;
    tlEnterP2(nCp, mFace[m]);
    if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
  }
}

// Mode 1/2/3 boundary node: enters at remTotal === gAuxThresh WITHOUT syncing aux first!
// Only syncs aux on the FIRST child that passes axis 0!
function tlSearchP1Border(c0: number, s0: number, t0: number, depth: number, lastFace: number): void {
  if (depth === 0) {
    if (c0 === 0 && t0 === 0) { tlSyncAux(gCurD1); tlEnterP2(cpPath[gCurD1], lastFace); }
    return;
  }
  if (depth === 1) {
    if (c0 === DEPTH1_CLS && twistConj[t0 * 16 + s0] === DEPTH1_TWIST) {
      const pos = gCurD1 - 1;
      tlSyncAux(pos);
      tlFinishDepth1(s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], lastFace);
    }
    return;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return;
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  const pos = gCurD1 - depth;

  if (rem === 1) {
    tlSyncAux(pos);
    tlSearchP1FullD2(c0, s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], lastFace, remTotal);
    return;
  }

  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const smult = SYM_MULT, mA1 = moveURF3, mA2 = moveURF3Inv, mFace = MOVE_FACE;

  const moves = P1_NEXT_MOVES[lastFace];
  const mLen = moves.length;
  const lf16 = lastFace * 16;
  const symM0 = P1_SYM_M0[lf16 + s0];
  const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
  const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
  const minUdPrun = rem < 6 ? 6 - rem : 0;
  const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;

  const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
  const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
  const exFmdLim = remTotal < MAX_FMD ? ((remTotal + 1) << 20) - 1 : 0x7fffffff;

  if (gEngineMode === 2) {
    // Mode D: Split lazy sync (sync ax1 only on first ax0 hit; sync ax2 only on first ax1 hit; sync cp only on first ax2 hit!)
    let have1 = false, have2 = false, haveCp = false;
    let c1_18 = 0, t1_18 = 0, s1_16 = 0, symM1!: Uint8Array;
    let c2_18 = 0, t2_18 = 0, s2_16 = 0, symM2!: Uint8Array;
    let cp18 = 0;

    for (let i = 0; i < mLen; i++) {
      const fsm0 = fm[c0_18 + symM0[i]];
      if (fsm0 > udFmdLim) continue;
      const nc0 = (fsm0 >>> 4) & 0xffff;
      const m = moves[i];
      const ns0 = smult[s0_16 + (fsm0 & 15)];
      const nt0 = tm[t0_18 + m];
      if (rem <= 9) {
        const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
        if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
        if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
      }

      if (!have1) {
        tlSyncAx1(pos);
        c1_18 = c1Path[pos] * 18; t1_18 = t1Path[pos] * 18; s1_16 = s1Path[pos] * 16;
        symM1 = P1_SYM_M1[lf16 + s1Path[pos]];
        have1 = true;
      }
      const fsm1 = fm[c1_18 + symM1[i]];
      if (fsm1 > exFmdLim) continue;
      const nc1 = (fsm1 >>> 4) & 0xffff;
      const ns1 = smult[s1_16 + (fsm1 & 15)];
      const nt1 = tm[t1_18 + mA1[m]];
      const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
      if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

      if (!have2) {
        tlSyncAx2(pos);
        c2_18 = c2Path[pos] * 18; t2_18 = t2Path[pos] * 18; s2_16 = s2Path[pos] * 16;
        symM2 = P1_SYM_M2[lf16 + s2Path[pos]];
        have2 = true;
      }
      const fsm2 = fm[c2_18 + symM2[i]];
      if (fsm2 > exFmdLim) continue;
      const nc2 = (fsm2 >>> 4) & 0xffff;
      const ns2 = smult[s2_16 + (fsm2 & 15)];
      const nt2 = tm[t2_18 + mA2[m]];
      const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
      if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

      if (!haveCp) {
        tlSyncCp(pos);
        cp18 = cpPath[pos] * 18;
        haveCp = true;
      }
      const nCp = cpm[cp18 + m];
      if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      tlSearchP1(nc0, ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, nCp, rem, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
    return;
  }

  // Mode C / E: Sync all aux once on first axis-0 hit!
  let haveAuxHere = false;
  let c1_18 = 0, t1_18 = 0, s1_16 = 0, symM1!: Uint8Array;
  let c2_18 = 0, t2_18 = 0, s2_16 = 0, symM2!: Uint8Array;
  let cp18 = 0;

  for (let i = 0; i < mLen; i++) {
    const fsm0 = fm[c0_18 + symM0[i]];
    if (fsm0 > udFmdLim) continue;
    const nc0 = (fsm0 >>> 4) & 0xffff;
    const m = moves[i];
    const ns0 = smult[s0_16 + (fsm0 & 15)];
    const nt0 = tm[t0_18 + m];
    if (rem <= 9) {
      const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
    }

    if (!haveAuxHere) {
      tlSyncAux(pos);
      c1_18 = c1Path[pos] * 18; t1_18 = t1Path[pos] * 18; s1_16 = s1Path[pos] * 16; symM1 = P1_SYM_M1[lf16 + s1Path[pos]];
      c2_18 = c2Path[pos] * 18; t2_18 = t2Path[pos] * 18; s2_16 = s2Path[pos] * 16; symM2 = P1_SYM_M2[lf16 + s2Path[pos]];
      cp18 = cpPath[pos] * 18;
      haveAuxHere = true;
    }

    const fsm1 = fm[c1_18 + symM1[i]];
    if (fsm1 > exFmdLim) continue;
    const nc1 = (fsm1 >>> 4) & 0xffff;
    const ns1 = smult[s1_16 + (fsm1 & 15)];
    const nt1 = tm[t1_18 + mA1[m]];
    const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
    if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

    const fsm2 = fm[c2_18 + symM2[i]];
    if (fsm2 > exFmdLim) continue;
    const nc2 = (fsm2 >>> 4) & 0xffff;
    const ns2 = smult[s2_16 + (fsm2 & 15)];
    const nt2 = tm[t2_18 + mA2[m]];
    const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
    if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

    const nCp = cpm[cp18 + m];
    if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

    p1Moves[pos] = m;
    if (pos < gSsValid) gSsValid = pos;
    tlSearchP1(nc0, ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, nCp, rem, mFace[m]);
    if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
  }
}

function tlSearchP1FullD2(
  c0: number, s0: number, t0: number,
  c1: number, s1: number, t1: number,
  c2: number, s2: number, t2: number,
  cp: number, lastFace: number, remTotal: number
): void {
  let mask = fsMaskD1[c0];
  if (mask === 0) return;
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2, smult = SYM_MULT, smInv = SYM_MOVE_INV;
  const mA1 = moveURF3, mA2 = moveURF3Inv, mFace = MOVE_FACE;

  const pos = gCurD1 - 2;
  const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16, s0_18 = s0 * 18, lf18 = lastFace * 18;
  const c1_18 = c1 * 18, t1_18 = t1 * 18, s1_16 = s1 * 16, s1_18 = s1 * 18;
  const c2_18 = c2 * 18, t2_18 = t2 * 18, s2_16 = s2 * 16, s2_18 = s2 * 18;
  const cp18 = cp * 18;
  if (remTotal <= gAuxThresh) {
    const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
    const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
    const exFmdLim = remTotal < MAX_FMD ? ((remTotal + 1) << 20) - 1 : 0x7fffffff;
    while (mask !== 0) {
      const lsb = mask & -mask;
      mask ^= lsb;
      const rm = 31 - Math.clz32(lsb);
      const m = smInv[s0_18 + rm];
      if (!MOVE_ALLOWED[lf18 + m]) continue;
      const fsm0 = fm[c0_18 + rm];
      const ns0 = smult[s0_16 + (fsm0 & 15)];
      const nt0 = tm[t0_18 + m];
      if (tc[nt0 * 16 + ns0] !== DEPTH1_TWIST) continue;

      const fsm1 = fm[c1_18 + sm1[s1_18 + m]];
      if (fsm1 > exFmdLim) continue;
      const nc1 = (fsm1 >>> 4) & 0xffff;
      const ns1 = smult[s1_16 + (fsm1 & 15)];
      const nt1 = tm[t1_18 + mA1[m]];
      const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
      if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

      const fsm2 = fm[c2_18 + sm2[s2_18 + m]];
      if (fsm2 > exFmdLim) continue;
      const nc2 = (fsm2 >>> 4) & 0xffff;
      const ns2 = smult[s2_16 + (fsm2 & 15)];
      const nt2 = tm[t2_18 + mA2[m]];
      const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
      if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

      const nCp = cpm[cp18 + m];
      if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      tlFinishDepth1(ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, nCp, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  } else {
    while (mask !== 0) {
      const lsb = mask & -mask;
      mask ^= lsb;
      const rm = 31 - Math.clz32(lsb);
      const m = smInv[s0_18 + rm];
      if (!MOVE_ALLOWED[lf18 + m]) continue;
      const fsm0 = fm[c0_18 + rm];
      const ns0 = smult[s0_16 + (fsm0 & 15)];
      const nt0 = tm[t0_18 + m];
      if (tc[nt0 * 16 + ns0] !== DEPTH1_TWIST) continue;
      const nCp = cpm[cp18 + m];
      const fsm1 = fm[c1_18 + sm1[s1_18 + m]];
      const fsm2 = fm[c2_18 + sm2[s2_18 + m]];
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      tlFinishDepth1(
        ns0, nt0,
        (fsm1 >>> 4) & 0xffff, smult[s1_16 + (fsm1 & 15)], tm[t1_18 + mA1[m]],
        (fsm2 >>> 4) & 0xffff, smult[s2_16 + (fsm2 & 15)], tm[t2_18 + mA2[m]],
        nCp, mFace[m]
      );
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  }
}

function tlSearchP1(
  c0: number, s0: number, t0: number,
  c1: number, s1: number, t1: number,
  c2: number, s2: number, t2: number,
  cp: number, depth: number, lastFace: number
): void {
  if (depth === 0) {
    if (c0 === 0 && t0 === 0) tlEnterP2(cp, lastFace);
    return;
  }
  if (depth === 1) {
    if (c0 === DEPTH1_CLS && twistConj[t0 * 16 + s0] === DEPTH1_TWIST) {
      tlFinishDepth1(s0, t0, c1, s1, t1, c2, s2, t2, cp, lastFace);
    }
    return;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return;
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  if (rem === 1) {
    tlSearchP1FullD2(c0, s0, t0, c1, s1, t1, c2, s2, t2, cp, lastFace, remTotal);
    return;
  }

  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const smult = SYM_MULT, mA1 = moveURF3, mA2 = moveURF3Inv, mFace = MOVE_FACE;

  const moves = P1_NEXT_MOVES[lastFace];
  const mLen = moves.length;
  const lf16 = lastFace * 16;
  const symM0 = P1_SYM_M0[lf16 + s0];
  const symM1 = P1_SYM_M1[lf16 + s1];
  const symM2 = P1_SYM_M2[lf16 + s2];
  const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
  const c1_18 = c1 * 18, t1_18 = t1 * 18, s1_16 = s1 * 16;
  const c2_18 = c2 * 18, t2_18 = t2 * 18, s2_16 = s2 * 16;
  const cp18 = cp * 18;
  const pos = gCurD1 - depth;
  const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
  const minUdPrun = rem < 6 ? 6 - rem : 0;
  const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;
  const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
  const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
  const exFmdLim = remTotal < MAX_FMD ? ((remTotal + 1) << 20) - 1 : 0x7fffffff;

  for (let i = 0; i < mLen; i++) {
    const fsm0 = fm[c0_18 + symM0[i]];
    if (fsm0 > udFmdLim) continue;
    const nc0 = (fsm0 >>> 4) & 0xffff;
    const m = moves[i];
    const ns0 = smult[s0_16 + (fsm0 & 15)];
    const nt0 = tm[t0_18 + m];
    if (rem <= 9) {
      const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
    }

    const fsm1 = fm[c1_18 + symM1[i]];
    if (fsm1 > exFmdLim) continue;
    const nc1 = (fsm1 >>> 4) & 0xffff;
    const ns1 = smult[s1_16 + (fsm1 & 15)];
    const nt1 = tm[t1_18 + mA1[m]];
    const idx1 = nc1 * N_TWIST + tc[nt1 * 16 + ns1];
    if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

    const fsm2 = fm[c2_18 + symM2[i]];
    if (fsm2 > exFmdLim) continue;
    const nc2 = (fsm2 >>> 4) & 0xffff;
    const ns2 = smult[s2_16 + (fsm2 & 15)];
    const nt2 = tm[t2_18 + mA2[m]];
    const idx2 = nc2 * N_TWIST + tc[nt2 * 16 + ns2];
    if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

    const nCp = cpm[cp18 + m];
    if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

    p1Moves[pos] = m;
    if (pos < gSsValid) gSsValid = pos;
    tlSearchP1(nc0, ns0, nt0, nc1, ns1, nt1, nc2, ns2, nt2, nCp, rem, mFace[m]);
    if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
  }
}

function tlSearchP1Fast(c0: number, s0: number, t0: number, depth: number, lastFace: number): void {
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  if (remTotal <= gAuxThresh || depth <= 1) {
    if (gEngineMode === 0) {
      const pos = gCurD1 - depth;
      tlSyncAux(pos);
      tlSearchP1(c0, s0, t0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], depth, lastFace);
    } else {
      tlSearchP1Border(c0, s0, t0, depth, lastFace);
    }
    return;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return;
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const smult = SYM_MULT, mFace = MOVE_FACE;

  const moves = P1_NEXT_MOVES[lastFace];
  const mLen = moves.length;
  const symM0 = P1_SYM_M0[lastFace * 16 + s0];
  const c0_18 = c0 * 18, t0_18 = t0 * 18, s0_16 = s0 * 16;
  const pos = gCurD1 - depth;
  const nextPos = pos + 1;

  if (rem <= 9) {
    const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;
    const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
    const minUdPrun = rem < 6 ? 6 - rem : 0;
    const nextIsBorder = remTotal === gAuxThresh + 1;
    for (let i = 0; i < mLen; i++) {
      const fsm0 = fm[c0_18 + symM0[i]];
      if (fsm0 > udFmdLim) continue;
      const nc0 = (fsm0 >>> 4) & 0xffff;
      const m = moves[i];
      const ns0 = smult[s0_16 + (fsm0 & 15)];
      const nt0 = tm[t0_18 + m];
      const idx0 = nc0 * N_TWIST + tc[nt0 * 16 + ns0];
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;

      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      if (pos < gAuxValid) gAuxValid = pos;
      if (pos < gAx1Valid) gAx1Valid = pos;
      if (pos < gAx2Valid) gAx2Valid = pos;
      if (pos < gCpValid) gCpValid = pos;
      if (nextIsBorder) {
        if (gEngineMode === 0) {
          tlSyncAux(nextPos);
          tlSearchP1(nc0, ns0, nt0, c1Path[nextPos], s1Path[nextPos], t1Path[nextPos], c2Path[nextPos], s2Path[nextPos], t2Path[nextPos], cpPath[nextPos], rem, mFace[m]);
        } else {
          tlSearchP1Border(nc0, ns0, nt0, rem, mFace[m]);
        }
      } else {
        tlSearchP1Fast(nc0, ns0, nt0, rem, mFace[m]);
      }
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  } else {
    for (let i = 0; i < mLen; i++) {
      const m = moves[i];
      const fsm0 = fm[c0_18 + symM0[i]];
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      if (pos < gAuxValid) gAuxValid = pos;
      if (pos < gAx1Valid) gAx1Valid = pos;
      if (pos < gAx2Valid) gAx2Valid = pos;
      if (pos < gCpValid) gCpValid = pos;
      tlSearchP1Fast((fsm0 >>> 4) & 0xffff, smult[s0_16 + (fsm0 & 15)], tm[t0_18 + m], rem, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  }
}

function tlShiftDfs(cCur: Cubie, depthLeft: number, lastFace: number): void {
  if (depthLeft === 0) {
    const cCo = cCur.co, cEp = cCur.ep, cEo = cCur.eo;
    gHasConj = false;
    const vStart = gOnlyView >= 0 ? gOnlyView : 0;
    const vEnd = gOnlyView >= 0 ? gOnlyView + 1 : 6;
    const rootBit = gD1Max <= 6 ? isLe6 : gD1Max === 7 ? isLe7 : gD1Max === 8 ? isLe8 : isLe9;
    const fmd = fsMinDist, tc = twistConj, prun = fsTwistPrun;
    const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
    for (let v = vStart; v < vEnd; v++) {
      gLocalNodes++;
      if (gBestLen <= 14 || gCLen + gD1Min >= gBestLen || gLocalNodes > gNodeLimit) return;
      const vc = gViewCubies[v];
      const vCp = vc.cp, vCo = vc.co, vEp = vc.ep, vEo = vc.eo;
      let comb = 0, k = 0, fl0 = 0;
      for (let i = 0; i < 11; i++) {
        const e = vEp[i];
        if (cEp[e] >= 8) { k++; comb += C_NK[i * 13 + k]; }
        fl0 = (fl0 << 1) | (cEo[e] ^ vEo[i]);
      }
      if (cEp[vEp[11]] >= 8) { k++; comb += C_NK[11 * 13 + k]; }
      const sl0 = 494 - comb;
      const fsm0 = fsRawToSym[fl0 * N_SLICE + sl0];
      const cls0 = fsm0 >>> 4;
      if (fmd[cls0] > gD1Max) continue;
      const sym0 = fsm0 & 15;
      let tw0 = 0;
      for (let i = 0; i < 7; i++) { const s = cCo[vCp[i]] + vCo[i]; tw0 = tw0 * 3 + (s >= 3 ? s - 3 : s); }
      const idx0 = cls0 * N_TWIST + tc[tw0 * 16 + sym0];
      if (gD1Max <= 9 && (rootBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      let h1: number;
      if (gD1Min === gD1Max && gD1Max >= 8) {
        h1 = gD1Max;
      } else if ((le6[idx0 >>> 5] & (1 << idx0)) !== 0) {
        const pv = (prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15;
        h1 = pv > 0 ? 6 - pv : 6;
      } else if ((le7[idx0 >>> 5] & (1 << idx0)) !== 0) {
        h1 = 7;
      } else if ((le8[idx0 >>> 5] & (1 << idx0)) !== 0) {
        h1 = 8;
      } else if ((le9[idx0 >>> 5] & (1 << idx0)) !== 0) {
        h1 = 9;
      } else {
        h1 = 10;
      }
      if (h1 > gD1Max) continue;

      gCurView = v;
      gCurCCur = cCur;
      gHasSs = false;
      gHasU4D4 = false;
      gHasAux = false;
      gAuxValid = 0; gAx1Valid = 0; gAx2Valid = 0; gCpValid = 0;
      const rootMaxTotal = gBestLen - 1 - gCLen;
      if (rootMaxTotal <= 9) {
        tlEnsureAuxRoot();
        if (cornerPrun[cpermSymClass[cpPath[0]] * N_TWIST + tc[tw0 * 16 + cpermSymIdx[cpPath[0]]]] > rootMaxTotal) continue;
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

      const startD1 = h1 > gD1Min ? h1 : gD1Min;
      for (let d1 = startD1; d1 <= gD1Max; d1++) {
        gCurD1 = d1;
        gCurS = gCLen + d1;
        if (gCurS >= gBestLen || gBestLen <= 14 || gLocalNodes > gNodeLimit) break;
        const effBestRoot = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
        gMaxD2Cap = !gHasSol ? 13 : Math.min(gCurS <= 5 ? 13 : 12, effBestRoot - 1 - gCurS);
        gSsValid = 0;
        tlSearchP1Fast(cls0, sym0, tw0, d1, 6);
      }
    }
    return;
  }
  const pos = gCLen - depthLeft;
  const nextC = cStack[pos + 1];
  if (pos === 0 && gFirstCIdx >= 0) {
    const m = NON_P2_MOVES[gFirstCIdx];
    mulCubieInto(cCur, MOVE_CUBIES[m], nextC);
    cMoves[0] = m;
    tlShiftDfs(nextC, depthLeft - 1, MOVE_FACE[m]);
    return;
  }
  const moves = pos === 0 ? NON_P2_MOVES : P1_NEXT_MOVES[lastFace];
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    mulCubieInto(cCur, MOVE_CUBIES[m], nextC);
    cMoves[pos] = m;
    tlShiftDfs(nextC, depthLeft - 1, MOVE_FACE[m]);
    if (gLocalNodes > gNodeLimit || gBestLen <= 14 || gCLen + gD1Min >= gBestLen) return;
  }
}

function runWorkItem(task: CubeTask, item: WorkItem, nodeLimit: number): number {
  if (task.bestLen <= 14 || item.cLen + item.d1Min >= task.bestLen) return 0;
  gTask = task;
  gViewCubies = task.viewCubies; gViewAxes = task.viewAxes; gViewInvs = task.viewInvs; gCube = task.cube;
  gBestLen = task.bestLen; gHasSol = task.bestSol !== null;
  gCLen = item.cLen; gD1Min = item.d1Min; gD1Max = item.d1Max;
  gFirstCIdx = item.firstCIdx; gOnlyView = item.viewIdx;
  gNodeLimit = nodeLimit; gLocalNodes = 0;
  gCurD1 = item.d1Min; gCurS = item.cLen + item.d1Min;
  tlShiftDfs(cStack[0], gCLen, 6);
  task.nodesUsed += gLocalNodes;
  return gLocalNodes;
}

function solveSet(tasks: CubeTask[], totalSetBudget: number): void {
  let setNodes = 0;
  for (const task of tasks) {
    while (!task.done && task.workIdx < task.workQueue.length && task.workQueue[task.workIdx].S <= 12) {
      const item = task.workQueue[task.workIdx++];
      if (task.bestLen <= 14) { task.done = true; break; }
      setNodes += runWorkItem(task, item, 4_000_000);
    }
    if (task.bestSol === null) {
      while (task.bestSol === null && task.workIdx < task.workQueue.length) {
        const item = task.workQueue[task.workIdx++];
        setNodes += runWorkItem(task, item, 4_000_000);
      }
    }
  }
  while (setNodes < totalSetBudget) {
    let bestIdx = -1, bestKey = -1e9, bestNodes = Infinity;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i];
      if (t.done || t.bestLen <= 14 || t.workIdx >= t.workQueue.length) continue;
      let item = t.workQueue[t.workIdx];
      if (t.bestLen <= 16 && item.S === 13 && item.cLen === 5) {
        while (t.workIdx < t.workQueue.length && t.workQueue[t.workIdx].S === 13 && t.workQueue[t.workIdx].cLen === 5) t.workIdx++;
        if (t.workIdx >= t.workQueue.length) continue;
        item = t.workQueue[t.workIdx];
      }
      const nextS = item.S;
      const lenWeight = t.bestLen >= 19 ? 2250 : t.bestLen === 18 ? 1980 : t.bestLen === 17 ? 1820 : t.bestLen === 16 ? 1680 : 1500;
      const key = lenWeight - (nextS - 13) * 150 - (item.cLen === 5 ? 40 : 0) - Math.floor(t.nodesUsed / 1_000_000) * 12;
      if (key > bestKey || (key === bestKey && t.nodesUsed < bestNodes)) { bestKey = key; bestNodes = t.nodesUsed; bestIdx = i; }
    }
    if (bestIdx < 0) break;
    const t = tasks[bestIdx];
    const item = t.workQueue[t.workIdx++];
    const rem = totalSetBudget - setNodes;
    const itemCap = item.cLen === 0 ? 10_000_000 : 4_000_000;
    setNodes += runWorkItem(t, item, Math.min(rem, itemCap));
  }
}

const t0 = performance.now();
initTables();
console.log(\`initTables: \${(performance.now() - t0).toFixed(0)}ms rss=\${(process.memoryUsage().rss / 1048576).toFixed(0)}MB\`);

const manifest = JSON.parse(readFileSync('kit/practice/reference/manifest.json', 'utf8'));
const cubes = manifest.instances.map((inst: any) => ({
  id: inst.id,
  cube: fromFacelets(readFileSync(join('kit/practice/input', inst.id, 'cube.txt'), 'utf8').trim()),
  par: inst.key.par,
  L: inst.key.L,
}));

const configs = [
  { name: 'B: top-level + packed fmd', mode: 0, thresh: 9 },
  { name: 'C: B + lazy syncAux inside remTotal=9', mode: 1, thresh: 9 },
  { name: 'D: B + split lazy (ax1->ax2->cp) inside remTotal=9', mode: 2, thresh: 9 },
  { name: 'E: B + lazy syncAux at remTotal<=8 (skip remTotal=9!)', mode: 1, thresh: 8 },
];

for (const cfg of configs) {
  gEngineMode = cfg.mode;
  gAuxThresh = cfg.thresh;
  // Test 1: Practice 33M
  const tasks = cubes.map((c: any) => makeCubeTask(c.id, c.cube));
  const ta = performance.now();
  solveSet(tasks, 33_000_000);
  const dt = performance.now() - ta;
  let pts = 0;
  for (let i = 0; i < tasks.length; i++) {
    const len = tasks[i].bestSol!.length;
    if (!isSolvedCubie(applyMovesCubie(tasks[i].cube, tasks[i].bestSol!))) throw new Error('BAD SOL');
    pts += 200 + 800 * Math.min(1, cubes[i].par / len) ** 2;
  }
  // Test 2: Exact wall time & nodes to solve i003 -> 17 (S<=14c0)
  const t3 = makeCubeTask('i003', cubes[2].cube);
  const tb = performance.now();
  for (const it of t3.workQueue) {
    if (it.S > 14 || (it.S === 14 && it.cLen > 0)) break;
    runWorkItem(t3, it, 10_000_000);
    if (t3.bestLen <= 17) break;
  }
  const dt3 = performance.now() - tb;
  console.log(\`[\${cfg.name}]\`);
  console.log(\`  PR 33M: score=\${Math.round(pts*100)} solve=\${dt.toFixed(0)}ms nps=\${Math.round(33e6/(dt/1000))}\`);
  console.log(\`  i003->17: len=\${t3.bestLen} nodes=\${(t3.nodesUsed/1e6).toFixed(2)}M dt=\${dt3.toFixed(0)}ms nps=\${Math.round(t3.nodesUsed/(dt3/1000))}\`);
}
`;

import { writeFileSync } from 'node:fs';
writeFileSync('scratch/bench_v7_run.ts', src.slice(0, rwiIdx) + topLevelEngine);
