import { describe, expect, it } from 'vitest';
import { evaluateShortfall, thousandths } from './shortfall';

const at = (expectedVolume: string, verifiedVolume: string, thresholdBps = 1000) =>
  evaluateShortfall({ expectedVolume, verifiedVolume, thresholdBps });

describe('evaluateShortfall', () => {
  it("raises Alpha's alert: 80 t of 100 t is a 20% shortfall, twice the 10% threshold, so high", () => {
    expect(at('100.000', '80.000')).toEqual({ shortfallBps: 2000, breached: true, severity: 'high' });
  });

  it('treats "exceeds" strictly: exactly at the threshold raises nothing', () => {
    expect(at('100', '90')).toEqual({ shortfallBps: 1000, breached: false, severity: null });
    expect(at('100', '89.999')).toMatchObject({ breached: true, severity: 'medium' });
  });

  it('is medium above the threshold and high from twice the threshold', () => {
    expect(at('100', '85')).toMatchObject({ shortfallBps: 1500, severity: 'medium' });
    expect(at('100', '80.001')).toMatchObject({ severity: 'medium' });
    expect(at('100', '80')).toMatchObject({ severity: 'high' });
  });

  it('decides on exact values, not on the rounded percentage', () => {
    // 1 of 3 t short is 3333.33 bps: rounds to 3333 but is still compared exactly.
    expect(at('3', '2', 3333)).toMatchObject({ shortfallBps: 3333, breached: true });
    expect(at('3', '2', 3334)).toMatchObject({ breached: false });
  });

  it('counts delivery at or above plan as no shortfall', () => {
    expect(at('100', '100')).toEqual({ shortfallBps: 0, breached: false, severity: null });
    expect(at('100', '130')).toEqual({ shortfallBps: 0, breached: false, severity: null });
  });

  it('grades high only 10 points beyond a small threshold, where doubling means little', () => {
    // Threshold 0: any shortfall breaches, but high starts at 10%.
    expect(at('100', '99.999', 0)).toMatchObject({ breached: true, severity: 'medium' });
    expect(at('100', '90.001', 0)).toMatchObject({ severity: 'medium' });
    expect(at('100', '90', 0)).toMatchObject({ severity: 'high' });
    expect(at('100', '100', 0)).toMatchObject({ breached: false });
    // Threshold 5%: high from 15%, not from 10%.
    expect(at('100', '88', 500)).toMatchObject({ severity: 'medium' });
    expect(at('100', '85', 500)).toMatchObject({ severity: 'high' });
    // Threshold 20%: doubling is the larger line, so high from 40%.
    expect(at('100', '65', 2000)).toMatchObject({ severity: 'medium' });
    expect(at('100', '60', 2000)).toMatchObject({ severity: 'high' });
  });

  it('refuses a zero expected volume, a bad threshold and a malformed volume', () => {
    expect(() => at('0', '0')).toThrow(/greater than zero/);
    expect(() => at('100', '80', -1)).toThrow(/threshold/);
    expect(() => at('100', '80', 10_001)).toThrow(/threshold/);
    expect(() => at('100', '8e1')).toThrow(/not a volume/);
  });
});

describe('thousandths', () => {
  it('reads up to three decimal places exactly', () => {
    expect([thousandths('80'), thousandths('80.5'), thousandths('80.125')]).toEqual([80000n, 80500n, 80125n]);
  });
});
