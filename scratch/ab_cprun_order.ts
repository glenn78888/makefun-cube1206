// Back-to-back A/B hardware-counter test of cPrun ordering in searchP1 (S8a vs S8b vs S8c)
import { readFileSync, writeFileSync } from 'node:fs';

const base = readFileSync('main.ts', 'utf8');

const oldBlock = `    const fsm1 = fm[c1_18 + symM1[i]];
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
    if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;`;

const cpFirstBlock = `    const nCp = cpm[cp18 + m];
    if (cPrun[csc[nCp] * N_TWIST + tc[nt0 * 16 + csi[nCp]]] > remTotal) continue;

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
    if (minExPrun > 0 && ((prun[idx2 >>> 1] >>> ((idx2 & 1) << 2)) & 15) < minExPrun) continue;`;

if (!base.includes(oldBlock)) throw new Error('oldBlock not found');
writeFileSync('scratch/s8b_cpfirst.ts', base.replace(oldBlock, cpFirstBlock));
