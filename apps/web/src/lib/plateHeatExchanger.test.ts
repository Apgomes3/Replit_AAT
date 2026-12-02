import { describe, expect, it } from 'vitest';
import { computePhe, DEFAULT_INPUTS, notePlain, PheInputs, PheResult, resolveInputs, applyPreset, swProps, plateDp, pressureLoss, PA_PER_M_H2O } from './plateHeatExchanger';
// Outputs of the original "Plate Heat Exchanger Sizer" artifact's own compute(), run on the same inputs.
import reference from './plateHeatExchanger.reference.json';
import { buildSheetModel } from './plateHeatExchangerSheet';

const base: PheInputs = { ...DEFAULT_INPUTS, pTin: 35, pTout: 30, passes: '1/1', beta: '45' };
const cases: Record<string, PheInputs> = {
  heatpump: base,
  boiler: { ...base, src: 'boiler', pOutMode: 'manual', pTin: 70, pTout: 50 },
  chiller: { ...base, src: 'chiller', pOutMode: 'manual', pFl: { kind: 'pg', c: 30 }, pTin: 7, pTout: 12, sTin: 27, sTout: 24, duty: 80, sFl: { kind: 'fresh' }, sRf: 0.03 },
  big: { ...base, duty: 600, conn: 'any', maxUnits: 3, passes: 'auto', beta: 'auto' },
  fixed: { ...base, pOutMode: 'manual', pTin: 40, pTout: 34, sFlowMode: 'fixed', sFlow: 40, frame: '2' },
  fatal: { ...base, pOutMode: 'manual', pTin: 20, pTout: 25 },
};

const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 9);

describe('plate heat exchanger sizing matches the artifact', () => {
  for (const [name, I] of Object.entries(cases)) {
    it(name, () => {
      const ref: any = (reference as any)[name];
      const r = computePhe(I);
      if (ref.fatal) { expect(r).toEqual({ fatal: ref.fatal }); return; }
      const res = r as PheResult;
      close(res.lmtd, ref.lmtd);
      close(res.approach, ref.approach);
      expect(res.FR.fr.name).toBe(ref.frame);
      expect(res.FR.nu).toBe(ref.nu);
      close(res.P.V * 3600, ref.pV);
      close(res.S.V * 3600, ref.sV);
      close(res.P.pr.rho, ref.pRho);
      close(res.S.pr.rho, ref.sRho);
      close(res.S.pr.cp, ref.sCp);
      close(res.P.pr.mu * 1e3, ref.pMu * 1e3);
      expect(res.R!.plates).toBe(ref.plates);
      expect([res.R!.pp, res.R!.ps, res.R!.beta]).toEqual([ref.pp, ref.ps, ref.beta]);
      close(res.R!.Us!, ref.Us);
      close(res.R!.Uc!, ref.Uc);
      close(res.R!.Areq!, ref.Areq);
      close(res.R!.Aact!, ref.Aact);
      close(res.R!.hp!.v, ref.vp);
      close(res.R!.hs!.v, ref.vs);
      close(res.R!.hp!.dP / 1000, ref.dPp / 1000);
      close(res.R!.hs!.dP / 1000, ref.dPs / 1000);
      expect(res.R!.gov).toBe(ref.gov);
      expect(res.matKey).toBe(ref.mat);
      expect(res.notes.map(n => `${n.lvl}: ${notePlain(n)}`)).toEqual(ref.notes);
    });
  }
});

describe('inputs', () => {
  it('sets the primary from approach and machine ΔT', () => {
    const I = resolveInputs({ ...DEFAULT_INPUTS, pOutMode: 'both', appK: 3, appRef: 'out', pDT: 5, sTin: 24, sTout: 27 });
    expect([I.pTin, I.pTout]).toEqual([35, 30]);
  });

  it('sets only the primary outlet in approach mode, below the secondary for a chiller', () => {
    const I = resolveInputs({ ...DEFAULT_INPUTS, pOutMode: 'approach', appK: 3, appRef: 'out', pTin: 7, sTin: 27, sTout: 24 });
    expect([I.pTin, I.pTout]).toEqual([7, 21]);
  });

  it('loads source presets', () => {
    const I = applyPreset(DEFAULT_INPUTS, 'chiller');
    expect(I.pFl.kind).toBe('pg');
    expect([I.pTin, I.pTout, I.sTin, I.sTout]).toEqual([7, 12, 27, 24]);
  });

  it('seawater properties follow Sharqawy et al. at 25 °C, 35 g/kg', () => {
    const p = swProps(25, 35);
    expect(p.rho).toBeCloseTo(1023.3, 0);
    expect(p.cp).toBeCloseTo(4001, -1);
  });
});

describe('selection sheet model', () => {
  it('numbers the rows 1–32 across the three sections and carries the header', () => {
    const r = computePhe(base) as PheResult;
    const m = buildSheetModel(r, { tag: 'HX-01', rev: 'A' }, new Date('2026-11-24T00:00:00Z'));
    const rows = m.sections.flatMap(s => s.rows);
    expect(m.sections.map(s => s.title)).toEqual(['PERFORMANCE PER UNIT', 'THERMAL DESIGN', 'CONSTRUCTION']);
    expect(rows.map(x => x.n)).toEqual(Array.from({ length: 32 }, (_, i) => i + 1));
    expect(rows.find(x => x.desc === 'Model')!.a).toBe('PHEWORLD BR015M-1.0-3.8');
    expect(m.header.tag).toBe('HX-01');
    expect(m.chart.points).toHaveLength(41);
  });

  it('carries the pressure loss per side in kPa and m H₂O, with the port velocity and its basis', () => {
    const r = computePhe(base) as PheResult;
    const pl = pressureLoss(r)!;
    const m = buildSheetModel(r, { tag: 'HX-01' });
    const rows = m.sections[0].rows, row = (d: string, u: string) => rows.find(x => x.desc === d && x.unit === u)!;
    expect(row('Pressure loss, total calculated / allowable', 'kPa')).toMatchObject({
      a: `${(pl.P.dP / 1000).toFixed(1)} / 50`, b: `${(pl.S.dP / 1000).toFixed(1)} / 50`,
    });
    expect(row('Pressure loss, total calculated', 'm H₂O')).toMatchObject({ a: pl.P.mH2O.toFixed(2), b: pl.S.mH2O.toFixed(2) });
    expect(row('Channel velocity / port velocity', 'm/s').a).toBe(`${pl.P.hyd.v.toFixed(2)} / ${pl.P.hyd.vp.toFixed(2)}`);
    expect(row('Pressure loss, plate channels / ports', 'kPa').b).toBe(`${(pl.S.dPc / 1000).toFixed(1)} / ${(pl.S.dPp / 1000).toFixed(1)}`);
    expect(rows.find(x => x.desc.startsWith('Pressure loss basis'))!.a).toMatch(/^Kumar \(1984\)/);
    expect(m.notes.length).toBeLessThanOrEqual(10); // the API rejects sheets with more
  });

  it('says on the sheet when the pressure loss is an estimate, and carries its warnings', () => {
    const r = computePhe({ ...base, duty: 20, frame: '3' }) as PheResult;
    const m = buildSheetModel(r, {});
    expect(m.sections[0].rows.find(x => x.desc.startsWith('Pressure loss basis'))!.a).toMatch(/^Estimate ±30 %/);
    expect(m.notes.some(t => /^Primary pressure loss: Total .* below about 10 kPa/.test(t))).toBe(true);
  });

  it('keeps at most three warnings on the sheet so it stays on one page', () => {
    const r = computePhe({ ...base, mat: 'ss316', vTarget: 0.9, appK: 0.8, duty: 20, frame: '3' }) as PheResult;
    const m = buildSheetModel(r, {});
    expect(m.notes).toHaveLength(4);
    expect(m.notes[3]).toMatch(/^Preliminary selection/);
  });
});

describe('pressure loss through the plates', () => {
  // Worked example, checkable by hand: water, 1 kg/s through 10 channels of 3 mm × 200 mm, 0.5 m long, DN50 ports,
  // mixed (45) chevron, wall viscosity = bulk viscosity so the viscosity correction is 1.
  //   Gc = 1 / (10 × 0.003 × 0.2)        = 166.67 kg/m²s  → v = 0.1667 m/s
  //   De = 2 × 0.003 / 1.17              = 5.128 mm
  //   Re = 166.67 × 0.005128 / 0.001     = 854.7          → Kumar 45, Re > 300: Kp = 1.441, m = 0.206
  //   f  = 1.441 / 854.7^0.206           = 1.441 / 4.0175 = 0.3587
  //   ΔPc = 4 × 0.3587 × 0.5 / 0.005128 × 166.67² / 2000 = 139.88 × 13.889 = 1942.9 Pa
  //   Gp = 1 / (π × 0.05² / 4)           = 509.3 kg/m²s  → vp = 0.509 m/s
  //   ΔPp = 1.4 × 509.3² / 2000          = 181.6 Pa
  //   ΔP  = 2124.4 Pa = 2.12 kPa = 2124.4 / 9806.65 = 0.2166 m H₂O
  const ex = { m: 1, rho: 1000, mu: 0.001, muw: 0.001, n: 10, passes: 1, b: 0.003, w: 0.2, L: 0.5, Dp: 0.05, beta: 45 };

  it('matches the hand calculation', () => {
    const d = plateDp(ex);
    expect(d.v).toBeCloseTo(0.16667, 4);
    expect(d.De * 1000).toBeCloseTo(5.128, 3);
    expect(d.Re).toBeCloseTo(854.7, 1);
    expect(d.f).toBeCloseTo(0.3587, 4);
    expect(d.dPc).toBeCloseTo(1942.9, 0);
    expect(d.vp).toBeCloseTo(0.5093, 4);
    expect(d.dPp).toBeCloseTo(181.6, 1);
    expect(d.dP).toBeCloseTo(2124.4, 0);
    expect(d.dP / PA_PER_M_H2O).toBeCloseTo(0.2166, 4);
  });

  it('doubles with two passes at the same channels per pass', () => {
    const one = plateDp(ex), two = plateDp({ ...ex, passes: 2 });
    expect(two.dP).toBeCloseTo(2 * one.dP, 6);
    expect(two.v).toBe(one.v);
  });

  it('applies the viscosity correction to the channel loss only', () => {
    const d = plateDp({ ...ex, muw: 0.002 }); // wall more viscous than bulk: (0.5)^-0.17 = 1.125 × channel loss
    expect(d.dPc).toBeCloseTo(1942.86 * Math.pow(0.5, -0.17), 1);
    expect(d.dPp).toBeCloseTo(181.57, 1);
  });

  it('uses the laminar friction branch at low Reynolds number', () => {
    const d = plateDp({ ...ex, m: 0.01 }); // Re = 8.5 → Kumar 45, Re ≤ 15: f = 47 / Re
    expect(d.Re).toBeCloseTo(8.547, 3);
    expect(d.f).toBeCloseTo(47 / 8.547, 3);
  });

  it('reports each side of a sizing in kPa and m H₂O with its basis', () => {
    const r = computePhe(base) as PheResult;
    const pl = pressureLoss(r)!;
    for (const [sl, hyd] of [[pl.P, r.R!.hp!], [pl.S, r.R!.hs!]] as const) {
      expect(sl.dP).toBe(hyd.dP);
      expect(sl.dPc + sl.dPp).toBeCloseTo(sl.dP, 9);
      expect(sl.mH2O).toBeCloseTo(sl.dP / 9806.65, 9);
      expect(sl.dP).toBeLessThanOrEqual(sl.allowable);
    }
    expect(pl.basis).toMatch(/Kumar \(1984\)/);
    expect(pl.basis).toMatch(/Shah & Focke/);
    expect(pl.geometry).toMatch(/BR015M/);
  });

  it('has no warnings for the default design and states the data-sheet geometry', () => {
    const pl = pressureLoss(computePhe(base) as PheResult)!;
    expect([...pl.P.warnings, ...pl.S.warnings]).toEqual([]);
    expect(pl.P.estimate).toBe(false);
    expect(pl.geometry).toMatch(/data sheets/);
  });

  it('warns on a low total and flags geometry scaled from the drawing as an estimate', () => {
    const pl = pressureLoss(computePhe({ ...base, duty: 20, frame: '3' }) as PheResult)!; // BR03M, 20 kW
    expect(pl.P.estimate).toBe(true);
    expect(pl.geometry).toMatch(/estimate/);
    expect(pl.P.dP).toBeLessThan(10_000);
    expect(pl.P.warnings.join(' ')).toMatch(/below about 10 kPa/);
  });

  it('warns on high port velocity and a large port share', () => {
    const pl = pressureLoss(computePhe({ ...base, pOutMode: 'manual', pTin: 40, pTout: 34, frame: '2', sFlowMode: 'fixed', sFlow: 40, portDp: 30, sDp: 150 }) as PheResult)!;
    expect(pl.S.hyd.vp).toBeGreaterThan(5);
    expect(pl.S.warnings.join(' ')).toMatch(/Port velocity .* above about 5 m\/s/);
    expect(pl.S.warnings.join(' ')).toMatch(/Port loss is \d+ % of the total/);
  });

  it('returns null when there is no valid arrangement', () => {
    const r = computePhe({ ...base, pDp: 1, sDp: 1, frame: '0' }) as PheResult;
    expect(r.R).toBeNull();
    expect(pressureLoss(r)).toBeNull();
  });
});
