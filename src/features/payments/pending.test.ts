import { describe, expect, it } from 'vitest';
import { claimProviderCheck, pendingExpired } from './lightning/pending';
import { CONFIRM_POLL_MAX, parsePollCount } from './pollBound';
import { fakePendingDb } from './testDb';

describe('claimProviderCheck (settle-on-load throttle)', () => {
  const row = () => ({ payment_hash: 'h', status: 'pending', last_checked_at: null as string | null });

  it('lets the first load through, then blocks the 4 s poll until the interval has passed', async () => {
    const { db, rows } = fakePendingDb();
    rows.push(row());
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    expect(await claimProviderCheck(db, 'h', 12_000, t0)).toBe(true);
    expect(await claimProviderCheck(db, 'h', 12_000, t0 + 4_000)).toBe(false);
    expect(await claimProviderCheck(db, 'h', 12_000, t0 + 8_000)).toBe(false);
    expect(await claimProviderCheck(db, 'h', 12_000, t0 + 12_000)).toBe(true);
    expect(await claimProviderCheck(db, 'h', 12_000, t0 + 16_000)).toBe(false);
  });

  it('never claims a settled or unknown row', async () => {
    const { db, rows } = fakePendingDb();
    rows.push({ ...row(), status: 'settled' });
    expect(await claimProviderCheck(db, 'h', 12_000)).toBe(false);
    expect(await claimProviderCheck(db, 'nope', 12_000)).toBe(false);
  });
});

describe('pendingExpired', () => {
  const now = Date.parse('2026-01-01T01:00:00Z');
  it('is expired when marked, or past expires_at', () => {
    expect(pendingExpired({ status: 'expired', expires_at: null }, now)).toBe(true);
    expect(pendingExpired({ status: 'pending', expires_at: '2026-01-01T00:59:59Z' }, now)).toBe(true);
    expect(pendingExpired({ status: 'pending', expires_at: '2026-01-01T01:00:00Z' }, now)).toBe(true);
    expect(pendingExpired({ status: 'pending', expires_at: '2026-01-01T01:00:01Z' }, now)).toBe(false);
    expect(pendingExpired({ status: 'pending', expires_at: null }, now)).toBe(false);
  });
});

describe('order page poll bound', () => {
  it('parses a small non-negative integer and treats anything else as 0', () => {
    expect(parsePollCount('7')).toBe(7);
    expect(parsePollCount(null)).toBe(0);
    expect(parsePollCount('-1')).toBe(0);
    expect(parsePollCount('1e9')).toBe(0);
    expect(parsePollCount('abc')).toBe(0);
    expect(parsePollCount('99999')).toBe(0);
  });
  it('caps at the maximum so the page stops refreshing', () => {
    expect(parsePollCount('9999')).toBe(CONFIRM_POLL_MAX);
    expect(parsePollCount(String(CONFIRM_POLL_MAX))).toBe(CONFIRM_POLL_MAX);
  });
});
