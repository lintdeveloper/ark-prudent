import { PrudentApiError } from '@ark-prudent/api-client';
import type { AuditEntry, MarketExposure, MarketSeries } from '@ark-prudent/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { Viewer } from '../types.js';
import { auditEntryView, auditVerificationView, fieldText, marketExposureView, seriesView } from './map.js';
import { apiData } from './source.js';

const exposure: MarketExposure = {
  currency: 'NGN',
  commodities: [
    {
      commodity: 'Sesame',
      unit: 'tonne',
      transactions: 2,
      verifiedVolume: '120.500000',
      markToMarket: '9000000000',
      outstandingPrincipal: '10000000000',
      coverRatioBps: 9049,
      origins: ['market', 'simulated'],
      anyStale: true,
      sensitivity: [
        { fallBps: 1000, loss: '900000000' },
        { fallBps: 2000, loss: '1800000000' },
      ],
    },
  ],
  totals: {
    markToMarket: '9000000000',
    outstandingPrincipal: '10000000000',
    coverRatioBps: null,
    includesSimulated: true,
    sensitivity: [{ fallBps: 2000, loss: '1800000000' }],
  },
  notValued: [
    {
      transactionId: '0193a000-0000-7000-8000-000000000001',
      reference: 'TX-1',
      reason: 'no published verification',
    },
  ],
};

const series: MarketSeries = {
  code: 'SESAME_USD',
  kind: 'commodity',
  commodity: 'Sesame',
  description: 'Sesame seed, FOB',
  origin: 'market',
  currency: 'USD',
  unit: 'tonne',
  cadence: 'monthly',
  source: { name: 'World Bank', url: 'https://example.org', licenceNote: 'CC BY 4.0' },
  latest: {
    period: '2027-03-01',
    periodEnd: '2027-03-31',
    retrievedAt: '2027-04-02T08:00:00Z',
    retrievedFrom: 'live',
    revision: 2,
    value: '1450.250000',
    freshness: { status: 'stale', ageDays: 40, staleAfterDays: 35 },
  },
  fetch: {
    lastAttemptAt: null,
    lastSuccessAt: '2027-04-02T08:00:00Z',
    lastError: 'timeout',
    consecutiveFailures: 3,
  },
};

const entry: AuditEntry = {
  seq: '42',
  id: '0193a000-0000-7000-8000-000000000042',
  type: 'transaction.closed',
  at: '2027-04-02T08:00:01.123Z',
  payload: { reference: 'TX-1', amount: 5, ok: true, by: { name: 'Ada' }, note: null },
  prevHash: 'aa',
  hash: 'bb',
};

describe('marketExposureView', () => {
  it('reads cover in whole percent, falls in percent, and keeps a missing cover missing', () => {
    const v = marketExposureView(exposure);
    expect(v.commodities[0]).toMatchObject({
      verifiedVolume: 120.5,
      coverPct: 90,
      outstanding: '10000000000',
      origins: ['market', 'simulated'],
      anyStale: true,
      sensitivity: [
        { fallPct: 10, loss: '900000000' },
        { fallPct: 20, loss: '1800000000' },
      ],
    });
    expect(v.totals).toMatchObject({ coverPct: null, includesSimulated: true, outstanding: '10000000000' });
    expect(v.notValued).toEqual(exposure.notValued);
  });
});

describe('seriesView', () => {
  it('keeps the latest value with its freshness and exact retrieval timestamp', () => {
    expect(seriesView(series)).toMatchObject({
      latest: { value: 1450.25, period: '2027-03-01', retrievedAt: '2027-04-02T08:00:00Z', freshness: 'stale', ageDays: 40 },
      fetch: { lastSuccessOn: '2027-04-02', lastError: 'timeout', failures: 3 },
      source: { licence: 'CC BY 4.0' },
    });
    expect(seriesView({ ...series, latest: null }).latest).toBeNull();
  });

  it('preserves the full retrieval timestamp for each observation', () => {
    const observation: SeriesObservation = {
      period: '2027-03-01',
      periodEnd: '2027-03-31',
      retrievedAt: '2027-04-02T08:00:01.123Z',
      retrievedFrom: 'live',
      revision: 2,
      value: '1450.250000',
    };
    expect(observationView(observation)).toEqual({
      period: '2027-03-01',
      periodEnd: '2027-03-31',
      value: 1450.25,
      revision: 2,
      retrievedAt: '2027-04-02T08:00:01.123Z',
    });
  });
});

describe('audit entries', () => {
  it('shows every payload field as text, nested values as JSON, nothing dropped', () => {
    expect(auditEntryView(entry).fields).toEqual([
      { key: 'reference', value: 'TX-1' },
      { key: 'amount', value: '5' },
      { key: 'ok', value: 'true' },
      { key: 'by', value: '{"name":"Ada"}' },
      { key: 'note', value: '—' },
    ]);
    expect(fieldText(undefined)).toBe('—');
  });

  it('keeps a broken chain broken, with where and why', () => {
    const sealing = {
      configured: true,
      seals: 2,
      sealedThrough: '8',
      sealedAt: '2026-12-26T10:00:00.000Z',
      unsealed: 1,
    };
    expect(auditVerificationView({ intact: true, length: 9, sealing })).toEqual({
      intact: true,
      length: 9,
      sealing,
    });
    expect(auditVerificationView({ intact: false, brokenAt: '7', reason: 'hash mismatch' })).toEqual({
      intact: false,
      brokenAt: '7',
      reason: 'hash mismatch',
    });
  });
});

const admin: Viewer = {
  userId: 'u1',
  name: 'Ada',
  organizationId: 'org-p',
  type: 'prudent',
  role: 'prudent_admin',
};

describe('apiData market and audit reads', () => {
  it('asks for one page of the trail with the type and cursor given, and none it was not', async () => {
    const list = vi.fn().mockResolvedValue({ items: [entry], perPage: 100, nextCursor: '42' });
    const data = apiData({ audit: { list } } as never, admin);
    expect(await data.audit({ type: 'transaction.closed', cursor: '41' })).toEqual({
      items: [auditEntryView(entry)],
      nextCursor: '42',
    });
    expect(list).toHaveBeenLastCalledWith({ type: 'transaction.closed', cursor: '41', perPage: 100 });
    await data.audit();
    expect(list).toHaveBeenLastCalledWith({ perPage: 100 });
  });

  it('reads an unknown series as missing, and any other failure as a failure', async () => {
    const observations = vi
      .fn()
      .mockRejectedValueOnce(new PrudentApiError(404, { code: 'not_found', message: 'x' } as never, 'c'))
      .mockRejectedValueOnce(new PrudentApiError(500, undefined, 'c'));
    const data = apiData({ market: { observations } } as never, admin);
    expect(await data.observations('NOPE')).toBeUndefined();
    await expect(data.observations('NOPE')).rejects.toBeInstanceOf(PrudentApiError);
  });
});
