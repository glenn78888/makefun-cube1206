// Benchmark 2 pure engine speedups on top of clean Mode B (9747ms / 3.39M nps):
// 1) Representative-frame twist (ct0, ct1, ct2): eliminates moves[i], smult, mA1[m], mA2[m] on ALL pruned children!
// 2) Compare 35.2MB single 2-bit table (fs2Bit: <=7, 8, 9, >=10) vs 70.4MB (le6/le7/le8/le9)!

import { readFileSync, writeFileSync } from 'node:fs';

let src = readFileSync('scratch/clean_modeB_run.ts', 'utf8');

// Add fs2Bit declaration & build right after expandLayer(le8, le7, le9)
src = src.replace(
  'let isLe9: Uint32Array;',
  'let isLe9: Uint32Array;\nlet fs2Bit: Uint32Array;'
);

// Build fs2Bit from le7, le8, le9 (takes ~15ms, 35.2MB: 2 bits per state: 0=<=7, 1=8, 2=9, 3=>=10)
src = src.replace(
  '    expandLayer(le8, le7, le9);\n  }',
  `    expandLayer(le8, le7, le9);
    // Pack le7/le8/le9 into single 35.2MB 2-bit table (16 states per uint32): 0=<=7, 1=8, 2=9, 3=>=10
    const w2Len = (TOTAL + 15) >>> 4;
    fs2Bit = new Uint32Array(w2Len);
    // For each 32-bit word wi of le7/le8/le9 -> produces 2 words (wi*2, wi*2+1) of fs2Bit
    for (let wi = 0; wi < wLen; wi++) {
      const a7 = le7[wi], a8 = le8[wi], a9 = le9[wi];
      let lo = 0, hi = 0;
      for (let b = 0; b < 16; b++) {
        const bit = 1 << b;
        const v = (a7 & bit) ? 0 : (a8 & bit) ? 1 : (a9 & bit) ? 2 : 3;
        lo |= v << (b << 1);
      }
      for (let b = 0; b < 16; b++) {
        const bit = 1 << (b + 16);
        const v = (a7 & bit) ? 0 : (a8 & bit) ? 1 : (a9 & bit) ? 2 : 3;
        hi |= v << (b << 1);
      }
      fs2Bit[wi * 2] = lo;
      if (wi * 2 + 1 < w2Len) fs2Bit[wi * 2 + 1] = hi;
    }
  }`
);

// Replace tlEnsureAuxRoot, tlSyncAux, tlFinishDepth1, tlSearchP1FullD2, tlSearchP1, tlSearchP1Fast, tlShiftDfs
// to use representative-frame twist ct0, ct1, ct2 AND support gUse2Bit flag (false = le6/7/8/9, true = fs2Bit)!
const engStart = src.indexOf('function tlEnsureAuxRoot(');
const engEnd = src.indexOf('function runWorkItem(');
if (engStart < 0 || engEnd < 0) throw new Error('eng bounds not found');

const repTwistEngine = `let gUse2Bit = false;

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
  const sym1 = fsm1 & 15;
  c1Path[0] = fsm1 >>> 4; s1Path[0] = sym1;
  let tw1 = 0;
  for (let i = 0; i < 7; i++) { const s = c1Co[v1Cp[i]] + v1Co[i]; tw1 = tw1 * 3 + (s >= 3 ? s - 3 : s); }
  t1Path[0] = twistConj[tw1 * 16 + sym1]; // representative-frame twist!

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
  const sym2 = fsm2 & 15;
  c2Path[0] = fsm2 >>> 4; s2Path[0] = sym2;
  let tw2 = 0;
  for (let i = 0; i < 7; i++) { const s = c2Co[v2Cp[i]] + v2Co[i]; tw2 = tw2 * 3 + (s >= 3 ? s - 3 : s); }
  t2Path[0] = twistConj[tw2 * 16 + sym2]; // representative-frame twist!

  gAuxValid = 0;
  gHasAux = true;
}

function tlSyncAux(targetPos: number): void {
  if (!gHasAux) tlEnsureAuxRoot();
  const fm = fsMove, sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2, smult = SYM_MULT, tm = twistMove, tc = twistConj, cpm = cpermMove;
  let cc1 = c1Path[gAuxValid], cs1 = s1Path[gAuxValid], ct1 = t1Path[gAuxValid];
  let cc2 = c2Path[gAuxValid], cs2 = s2Path[gAuxValid], ct2 = t2Path[gAuxValid];
  let ccp = cpPath[gAuxValid];
  for (let i = gAuxValid; i < targetPos; i++) {
    const m = p1Moves[i];
    const rm1 = sm1[cs1 * 18 + m];
    const fsm1 = fm[cc1 * 18 + rm1];
    const rs1 = fsm1 & 15;
    cc1 = (fsm1 >>> 4) & 0xffff; cs1 = smult[cs1 * 16 + rs1]; ct1 = tc[tm[ct1 * 18 + rm1] * 16 + rs1];

    const rm2 = sm2[cs2 * 18 + m];
    const fsm2 = fm[cc2 * 18 + rm2];
    const rs2 = fsm2 & 15;
    cc2 = (fsm2 >>> 4) & 0xffff; cs2 = smult[cs2 * 16 + rs2]; ct2 = tc[tm[ct2 * 18 + rm2] * 16 + rs2];

    ccp = cpm[ccp * 18 + m];
    const ni = i + 1;
    c1Path[ni] = cc1; s1Path[ni] = cs1; t1Path[ni] = ct1;
    c2Path[ni] = cc2; s2Path[ni] = cs2; t2Path[ni] = ct2;
    cpPath[ni] = ccp;
  }
  gAuxValid = targetPos;
}

function tlFinishDepth1(
  s0: number, ct0: number,
  c1: number, s1: number, ct1: number,
  c2: number, s2: number, ct2: number,
  cp: number, lastFace: number
): void {
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, cPrun = cornerPrun;
  const sm0 = SYM_MOVE, sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2;
  const mFace = MOVE_FACE;

  const lf18 = lastFace * 18, ct0_18 = ct0 * 18, cp18 = cp * 18;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const maxD2 = effBest - 1 - gCurS;
  if (maxD2 < 0) return;
  const exBit = maxD2 <= 6 ? le6 : maxD2 === 7 ? le7 : maxD2 === 8 ? le8 : le9;
  const minExPrun = maxD2 < 6 ? 6 - maxD2 : 0;
  const exFmdLim = maxD2 < MAX_FMD ? ((maxD2 + 1) << 20) - 1 : 0x7fffffff;

  for (let k = 0; k < 2; k++) {
    const m = DEPTH1_FINISH[s0 * 2 + k];
    if (!MOVE_ALLOWED[lf18 + m]) continue;
    const rm0 = sm0[s0 * 18 + m];
    if (tm[ct0_18 + rm0] !== 0) continue; // twist=0 is invariant under all D4h symmetries!
    const nCp = cpm[cp18 + m];
    if (maxD2 <= 9) {
      const rm1 = sm1[s1 * 18 + m];
      const fsm1 = fm[c1 * 18 + rm1];
      if (fsm1 > exFmdLim) continue;
      const idx1 = ((fsm1 >>> 4) & 0xffff) * N_TWIST + tc[tm[ct1 * 18 + rm1] * 16 + (fsm1 & 15)];
      if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

      const rm2 = sm2[s2 * 18 + m];
      const fsm2 = fm[c2 * 18 + rm2];
      if (fsm2 > exFmdLim) continue;
      const idx2 = ((fsm2 >>> 4) & 0xffff) * N_TWIST + tc[tm[ct2 * 18 + rm2] * 16 + (fsm2 & 15)];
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

function tlSearchP1FullD2(
  c0: number, s0: number, ct0: number,
  c1: number, s1: number, ct1: number,
  c2: number, s2: number, ct2: number,
  cp: number, lastFace: number, remTotal: number
): void {
  let mask = fsMaskD1[c0];
  if (mask === 0) return;
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const sm1 = SYM_MOVE_A1, sm2 = SYM_MOVE_A2, smult = SYM_MULT, smInv = SYM_MOVE_INV, sInv = SYM_INV;
  const mFace = MOVE_FACE;

  const pos = gCurD1 - 2;
  const c0_18 = c0 * 18, ct0_18 = ct0 * 18, s0_16 = s0 * 16, s0_18 = s0 * 18, lf18 = lastFace * 18;
  const c1_18 = c1 * 18, ct1_18 = ct1 * 18, s1_16 = s1 * 16, s1_18 = s1 * 18;
  const c2_18 = c2 * 18, ct2_18 = ct2 * 18, s2_16 = s2 * 16, s2_18 = s2 * 18;
  const cp18 = cp * 18;
  if (remTotal <= 9) {
    const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
    const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
    const exFmdLim = remTotal < MAX_FMD ? ((remTotal + 1) << 20) - 1 : 0x7fffffff;
    while (mask !== 0) {
      const lsb = mask & -mask;
      mask ^= lsb;
      const rm0 = 31 - Math.clz32(lsb);
      const fsm0 = fm[c0_18 + rm0];
      const rs0 = fsm0 & 15;
      const nct0 = tc[tm[ct0_18 + rm0] * 16 + rs0];
      if (nct0 !== DEPTH1_TWIST) continue;
      const m = smInv[s0_18 + rm0];
      if (!MOVE_ALLOWED[lf18 + m]) continue;

      const rm1 = sm1[s1_18 + m];
      const fsm1 = fm[c1_18 + rm1];
      if (fsm1 > exFmdLim) continue;
      const nc1 = (fsm1 >>> 4) & 0xffff, rs1 = fsm1 & 15;
      const nct1 = tc[tm[ct1_18 + rm1] * 16 + rs1];
      const idx1 = nc1 * N_TWIST + nct1;
      if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

      const rm2 = sm2[s2_18 + m];
      const fsm2 = fm[c2_18 + rm2];
      if (fsm2 > exFmdLim) continue;
      const nc2 = (fsm2 >>> 4) & 0xffff, rs2 = fsm2 & 15;
      const nct2 = tc[tm[ct2_18 + rm2] * 16 + rs2];
      const idx2 = nc2 * N_TWIST + nct2;
      if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
      if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

      const ns0 = smult[s0_16 + rs0];
      const nCp = cpm[cp18 + m];
      const cpSym = smult[sInv[ns0] * 16 + csi[nCp]];
      if (cPrun[csc[nCp] * N_TWIST + tc[nct0 * 16 + cpSym]] > remTotal) continue;

      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      tlFinishDepth1(ns0, nct0, nc1, smult[s1_16 + rs1], nct1, nc2, smult[s2_16 + rs2], nct2, nCp, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  } else {
    while (mask !== 0) {
      const lsb = mask & -mask;
      mask ^= lsb;
      const rm0 = 31 - Math.clz32(lsb);
      const fsm0 = fm[c0_18 + rm0];
      const rs0 = fsm0 & 15;
      const nct0 = tc[tm[ct0_18 + rm0] * 16 + rs0];
      if (nct0 !== DEPTH1_TWIST) continue;
      const m = smInv[s0_18 + rm0];
      if (!MOVE_ALLOWED[lf18 + m]) continue;
      const nCp = cpm[cp18 + m];
      const rm1 = sm1[s1_18 + m], fsm1 = fm[c1_18 + rm1], rs1 = fsm1 & 15;
      const rm2 = sm2[s2_18 + m], fsm2 = fm[c2_18 + rm2], rs2 = fsm2 & 15;
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      tlFinishDepth1(
        smult[s0_16 + rs0], nct0,
        (fsm1 >>> 4) & 0xffff, smult[s1_16 + rs1], tc[tm[ct1_18 + rm1] * 16 + rs1],
        (fsm2 >>> 4) & 0xffff, smult[s2_16 + rs2], tc[tm[ct2_18 + rm2] * 16 + rs2],
        nCp, mFace[m]
      );
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  }
}

function tlSearchP1(
  c0: number, s0: number, ct0: number,
  c1: number, s1: number, ct1: number,
  c2: number, s2: number, ct2: number,
  cp: number, depth: number, lastFace: number
): void {
  if (depth === 0) {
    if (c0 === 0 && ct0 === 0) tlEnterP2(cp, lastFace);
    return;
  }
  if (depth === 1) {
    if (c0 === DEPTH1_CLS && ct0 === DEPTH1_TWIST) {
      tlFinishDepth1(s0, ct0, c1, s1, ct1, c2, s2, ct2, cp, lastFace);
    }
    return;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return;
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  if (rem === 1) {
    tlSearchP1FullD2(c0, s0, ct0, c1, s1, ct1, c2, s2, ct2, cp, lastFace, remTotal);
    return;
  }

  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const cpm = cpermMove, csc = cpermSymClass, csi = cpermSymIdx, cPrun = cornerPrun;
  const smult = SYM_MULT, sInv = SYM_INV, mFace = MOVE_FACE;

  const moves = P1_NEXT_MOVES[lastFace];
  const mLen = moves.length;
  const lf16 = lastFace * 16;
  const symM0 = P1_SYM_M0[lf16 + s0];
  const symM1 = P1_SYM_M1[lf16 + s1];
  const symM2 = P1_SYM_M2[lf16 + s2];
  const c0_18 = c0 * 18, ct0_18 = ct0 * 18, s0_16 = s0 * 16;
  const c1_18 = c1 * 18, ct1_18 = ct1 * 18, s1_16 = s1 * 16;
  const c2_18 = c2 * 18, ct2_18 = ct2 * 18, s2_16 = s2 * 16;
  const cp18 = cp * 18;
  const pos = gCurD1 - depth;
  const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;
  const exFmdLim = remTotal < MAX_FMD ? ((remTotal + 1) << 20) - 1 : 0x7fffffff;

  if (gUse2Bit) {
    const f2 = fs2Bit;
    const udLim2 = rem <= 7 ? 0 : rem === 8 ? 1 : 2;
    const minUdPrun = rem < 6 ? 6 - rem : 0;
    const exLim2 = remTotal <= 7 ? 0 : remTotal === 8 ? 1 : 2;
    const minExPrun = remTotal < 6 ? 6 - remTotal : 0;
    const le6 = isLe6;
    for (let i = 0; i < mLen; i++) {
      const rm0 = symM0[i];
      const fsm0 = fm[c0_18 + rm0];
      if (fsm0 > udFmdLim) continue;
      const nc0 = (fsm0 >>> 4) & 0xffff, rs0 = fsm0 & 15;
      const nct0 = tc[tm[ct0_18 + rm0] * 16 + rs0];
      if (rem <= 9) {
        const idx0 = nc0 * N_TWIST + nct0;
        if (((f2[idx0 >>> 4] >>> ((idx0 & 15) << 1)) & 3) > udLim2) continue;
        if (rem <= 6) {
          if ((le6[idx0 >>> 5] & (1 << idx0)) === 0) continue;
          if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
        }
      }

      const rm1 = symM1[i];
      const fsm1 = fm[c1_18 + rm1];
      if (fsm1 > exFmdLim) continue;
      const nc1 = (fsm1 >>> 4) & 0xffff, rs1 = fsm1 & 15;
      const nct1 = tc[tm[ct1_18 + rm1] * 16 + rs1];
      const idx1 = nc1 * N_TWIST + nct1;
      if (((f2[idx1 >>> 4] >>> ((idx1 & 15) << 1)) & 3) > exLim2) continue;
      if (remTotal <= 6) {
        if ((le6[idx1 >>> 5] & (1 << idx1)) === 0) continue;
        if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;
      }

      const rm2 = symM2[i];
      const fsm2 = fm[c2_18 + rm2];
      if (fsm2 > exFmdLim) continue;
      const nc2 = (fsm2 >>> 4) & 0xffff, rs2 = fsm2 & 15;
      const nct2 = tc[tm[ct2_18 + rm2] * 16 + rs2];
      const idx2 = nc2 * N_TWIST + nct2;
      if (((f2[idx2 >>> 4] >>> ((idx2 & 15) << 1)) & 3) > exLim2) continue;
      if (remTotal <= 6) {
        if ((le6[idx2 >>> 5] & (1 << idx2)) === 0) continue;
        if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;
      }

      const m = moves[i];
      const ns0 = smult[s0_16 + rs0];
      const nCp = cpm[cp18 + m];
      const cpSym = smult[sInv[ns0] * 16 + csi[nCp]];
      if (cPrun[csc[nCp] * N_TWIST + tc[nct0 * 16 + cpSym]] > remTotal) continue;

      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      tlSearchP1(nc0, ns0, nct0, nc1, smult[s1_16 + rs1], nct1, nc2, smult[s2_16 + rs2], nct2, nCp, rem, mFace[m]);
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
    return;
  }

  const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
  const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
  const minUdPrun = rem < 6 ? 6 - rem : 0;
  const exBit = remTotal <= 6 ? le6 : remTotal === 7 ? le7 : remTotal === 8 ? le8 : le9;
  const minExPrun = remTotal < 6 ? 6 - remTotal : 0;

  for (let i = 0; i < mLen; i++) {
    const rm0 = symM0[i];
    const fsm0 = fm[c0_18 + rm0];
    if (fsm0 > udFmdLim) continue;
    const nc0 = (fsm0 >>> 4) & 0xffff, rs0 = fsm0 & 15;
    const nct0 = tc[tm[ct0_18 + rm0] * 16 + rs0];
    if (rem <= 9) {
      const idx0 = nc0 * N_TWIST + nct0;
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
    }

    const rm1 = symM1[i];
    const fsm1 = fm[c1_18 + rm1];
    if (fsm1 > exFmdLim) continue;
    const nc1 = (fsm1 >>> 4) & 0xffff, rs1 = fsm1 & 15;
    const nct1 = tc[tm[ct1_18 + rm1] * 16 + rs1];
    const idx1 = nc1 * N_TWIST + nct1;
    if ((exBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minExPrun) continue;

    const rm2 = symM2[i];
    const fsm2 = fm[c2_18 + rm2];
    if (fsm2 > exFmdLim) continue;
    const nc2 = (fsm2 >>> 4) & 0xffff, rs2 = fsm2 & 15;
    const nct2 = tc[tm[ct2_18 + rm2] * 16 + rs2];
    const idx2 = nc2 * N_TWIST + nct2;
    if ((exBit[idx2 >>> 5] & (1 << idx2)) === 0) continue;
    if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;

    const m = moves[i];
    const ns0 = smult[s0_16 + rs0];
    const nCp = cpm[cp18 + m];
    const cpSym = smult[sInv[ns0] * 16 + csi[nCp]];
    if (cPrun[csc[nCp] * N_TWIST + tc[nct0 * 16 + cpSym]] > remTotal) continue;

    p1Moves[pos] = m;
    if (pos < gSsValid) gSsValid = pos;
    tlSearchP1(nc0, ns0, nct0, nc1, smult[s1_16 + rs1], nct1, nc2, smult[s2_16 + rs2], nct2, nCp, rem, mFace[m]);
    if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
  }
}

function tlSearchP1Fast(c0: number, s0: number, ct0: number, depth: number, lastFace: number): void {
  const rem = depth - 1;
  const effBest = gHasSol && gCurS >= 13 && gBestLen > 19 ? 19 : gBestLen;
  const remTotal = rem + (effBest - 1 - gCurS);
  if (remTotal <= 9 || depth <= 1) {
    const pos = gCurD1 - depth;
    tlSyncAux(pos);
    tlSearchP1(c0, s0, ct0, c1Path[pos], s1Path[pos], t1Path[pos], c2Path[pos], s2Path[pos], t2Path[pos], cpPath[pos], depth, lastFace);
    return;
  }
  gLocalNodes++;
  if (gLocalNodes > gNodeLimit) return;
  const fm = fsMove, prun = fsTwistPrun, tm = twistMove, tc = twistConj;
  const smult = SYM_MULT, mFace = MOVE_FACE;

  const moves = P1_NEXT_MOVES[lastFace];
  const mLen = moves.length;
  const symM0 = P1_SYM_M0[lastFace * 16 + s0];
  const c0_18 = c0 * 18, ct0_18 = ct0 * 18, s0_16 = s0 * 16;
  const pos = gCurD1 - depth;
  const nextPos = pos + 1;

  if (rem <= 9) {
    const udFmdLim = rem < MAX_FMD ? ((rem + 1) << 20) - 1 : 0x7fffffff;
    const nextIsBorder = remTotal === 10;
    if (gUse2Bit) {
      const f2 = fs2Bit, le6 = isLe6;
      const udLim2 = rem <= 7 ? 0 : rem === 8 ? 1 : 2;
      const minUdPrun = rem < 6 ? 6 - rem : 0;
      for (let i = 0; i < mLen; i++) {
        const rm0 = symM0[i];
        const fsm0 = fm[c0_18 + rm0];
        if (fsm0 > udFmdLim) continue;
        const nc0 = (fsm0 >>> 4) & 0xffff, rs0 = fsm0 & 15;
        const nct0 = tc[tm[ct0_18 + rm0] * 16 + rs0];
        const idx0 = nc0 * N_TWIST + nct0;
        if (((f2[idx0 >>> 4] >>> ((idx0 & 15) << 1)) & 3) > udLim2) continue;
        if (rem <= 6) {
          if ((le6[idx0 >>> 5] & (1 << idx0)) === 0) continue;
          if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;
        }
        const m = moves[i];
        const ns0 = smult[s0_16 + rs0];
        p1Moves[pos] = m;
        if (pos < gSsValid) gSsValid = pos;
        if (pos < gAuxValid) gAuxValid = pos;
        if (nextIsBorder) {
          tlSyncAux(nextPos);
          tlSearchP1(nc0, ns0, nct0, c1Path[nextPos], s1Path[nextPos], t1Path[nextPos], c2Path[nextPos], s2Path[nextPos], t2Path[nextPos], cpPath[nextPos], rem, mFace[m]);
        } else {
          tlSearchP1Fast(nc0, ns0, nct0, rem, mFace[m]);
        }
        if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
      }
      return;
    }

    const le6 = isLe6, le7 = isLe7, le8 = isLe8, le9 = isLe9;
    const udBit = rem <= 6 ? le6 : rem === 7 ? le7 : rem === 8 ? le8 : le9;
    const minUdPrun = rem < 6 ? 6 - rem : 0;
    for (let i = 0; i < mLen; i++) {
      const rm0 = symM0[i];
      const fsm0 = fm[c0_18 + rm0];
      if (fsm0 > udFmdLim) continue;
      const nc0 = (fsm0 >>> 4) & 0xffff, rs0 = fsm0 & 15;
      const nct0 = tc[tm[ct0_18 + rm0] * 16 + rs0];
      const idx0 = nc0 * N_TWIST + nct0;
      if ((udBit[idx0 >>> 5] & (1 << idx0)) === 0) continue;
      if (minUdPrun > 0 && ((prun[idx0 >>> 1] >>> ((idx0 & 1) << 2)) & 15) < minUdPrun) continue;

      const m = moves[i];
      const ns0 = smult[s0_16 + rs0];
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      if (pos < gAuxValid) gAuxValid = pos;
      if (nextIsBorder) {
        tlSyncAux(nextPos);
        tlSearchP1(nc0, ns0, nct0, c1Path[nextPos], s1Path[nextPos], t1Path[nextPos], c2Path[nextPos], s2Path[nextPos], t2Path[nextPos], cpPath[nextPos], rem, mFace[m]);
      } else {
        tlSearchP1Fast(nc0, ns0, nct0, rem, mFace[m]);
      }
      if (gLocalNodes > gNodeLimit || gCurS >= gBestLen) return;
    }
  } else {
    for (let i = 0; i < mLen; i++) {
      const rm0 = symM0[i];
      const fsm0 = fm[c0_18 + rm0];
      const rs0 = fsm0 & 15;
      const m = moves[i];
      p1Moves[pos] = m;
      if (pos < gSsValid) gSsValid = pos;
      if (pos < gAuxValid) gAuxValid = pos;
      tlSearchP1Fast((fsm0 >>> 4) & 0xffff, smult[s0_16 + rs0], tc[tm[ct0_18 + rm0] * 16 + rs0], rem, mFace[m]);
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
      const ct0 = tc[tw0 * 16 + sym0];
      const idx0 = cls0 * N_TWIST + ct0;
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
      gAuxValid = 0;
      const rootMaxTotal = gBestLen - 1 - gCLen;
      if (rootMaxTotal <= 9) {
        tlEnsureAuxRoot();
        if (cornerPrun[cpermSymClass[cpPath[0]] * N_TWIST + tc[tw0 * 16 + cpermSymIdx[cpPath[0]]]] > rootMaxTotal) continue;
        const rBit = rootMaxTotal <= 6 ? le6 : rootMaxTotal === 7 ? le7 : rootMaxTotal === 8 ? le8 : le9;
        const minRPrun = rootMaxTotal < 6 ? 6 - rootMaxTotal : 0;
        if (fmd[c1Path[0]] > rootMaxTotal) continue;
        const idx1 = c1Path[0] * N_TWIST + t1Path[0];
        if ((rBit[idx1 >>> 5] & (1 << idx1)) === 0) continue;
        if (minRPrun > 0 && ((prun[idx1 >>> 1] >>> ((idx1 & 1) << 2)) & 15) < minRPrun) continue;
        if (fmd[c2Path[0]] > rootMaxTotal) continue;
        const idx2 = c2Path[0] * N_TWIST + t2Path[0];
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
        tlSearchP1Fast(cls0, sym0, ct0, d1, 6);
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

`;

src = src.slice(0, engStart) + repTwistEngine + src.slice(engEnd);

// Benchmark both gUse2Bit=false and gUse2Bit=true on Practice 33M!
const tailIdx = src.indexOf('const tasks = cubes.map');
if (tailIdx < 0) throw new Error('tailIdx not found');
const tail = `
for (const use2Bit of [false, true]) {
  gUse2Bit = use2Bit;
  const tasks = cubes.map((c: any) => makeCubeTask(c.id, c.cube));
  const ta = performance.now();
  solveSet(tasks, 33_000_000);
  const dt = performance.now() - ta;
  let pts = 0;
  for (let i = 0; i < tasks.length; i++) {
    const len = tasks[i].bestSol!.length;
    if (!isSolvedCubie(applyMovesCubie(tasks[i].cube, tasks[i].bestSol!))) throw new Error('BAD SOL ' + tasks[i].id);
    pts += 200 + 800 * Math.min(1, cubes[i].par / len) ** 2;
  }
  console.log(\`REP-TWIST (use2Bit=\${use2Bit}) 33M: score=\${Math.round(pts*100)} solve=\${dt.toFixed(0)}ms nps=\${Math.round(33e6/(dt/1000))}\`);
}
`;
writeFileSync('scratch/bench_rep_twist_run.ts', src.slice(0, tailIdx) + tail);
