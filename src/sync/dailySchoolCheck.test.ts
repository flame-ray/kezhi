import { describe, expect, it } from 'vitest';
import { DAILY_SCHOOL_CHECK_KEY_PREFIX, DailySchoolCheck } from './dailySchoolCheck';

const morning = () => new Date(2026, 10, 9, 8, 0);
const evening = () => new Date(2026, 10, 9, 23, 59);
const tomorrow = () => new Date(2026, 10, 10, 0, 0);
const scope = JSON.stringify(['school', 'account', 2026, 1]);
const key = DAILY_SCHOOL_CHECK_KEY_PREFIX + encodeURIComponent(scope);
function fixture() {
  const values = new Map<string, string>();
  const storage = { getItem: (name: string) => values.get(name) ?? null, setItem: (name: string, value: string) => { values.set(name, value); } };
  return { values, storage, open: () => new DailySchoolCheck(() => storage) };
}

describe('once-a-day school checks', () => {
  it('persists the attempt before login and suppresses same-day retries after either success or failure', () => {
    const app = fixture(), gate = app.open();
    expect(gate.begin(scope, { now: morning() })).toBe(true);
    expect(JSON.parse(app.values.get(key)!)).toEqual({ version: 1, day: '2026-11-09', attemptedAt: morning().toISOString() });
    // Completion is deliberately not needed: failed or killed requests consume the day too.
    expect(gate.begin(scope, { now: evening() })).toBe(false);
    expect(app.open().begin(scope, { now: evening() })).toBe(false);
  });

  it('allows the next local calendar day, including after restart', () => {
    const app = fixture();
    expect(app.open().begin(scope, { now: evening() })).toBe(true);
    expect(app.open().begin(scope, { now: tomorrow() })).toBe(true);
    expect(app.open().begin(scope, { now: tomorrow() })).toBe(false);
  });

  it('manual checks remain unlimited and also suppress automatic checking for that day', () => {
    const app = fixture(), gate = app.open();
    expect(gate.begin(scope, { manual: true, now: morning() })).toBe(true);
    expect(gate.begin(scope, { manual: true, now: evening() })).toBe(true);
    expect(app.open().begin(scope, { now: evening() })).toBe(false);
    expect(app.open().begin(scope, { manual: true, now: evening() })).toBe(true);
  });

  it('keeps schools, accounts, academic years and semesters independent', () => {
    const app = fixture(), gate = app.open();
    const scopes = [scope, JSON.stringify(['other-school', 'account', 2026, 1]), JSON.stringify(['school', 'friend', 2026, 1]), JSON.stringify(['school', 'account', 2027, 1]), JSON.stringify(['school', 'account', 2026, 2])];
    for (const context of scopes) expect(gate.begin(context, { now: morning() })).toBe(true);
    for (const context of scopes) expect(app.open().begin(context, { now: evening() })).toBe(false);
  });

  it('migrates a successful check from today without logging in again', () => {
    const app = fixture(), gate = app.open();
    expect(gate.begin(scope, { lastSyncAt: morning().toISOString(), now: evening() })).toBe(false);
    expect(JSON.parse(app.values.get(key)!).day).toBe('2026-11-09');
    expect(app.open().begin(scope, { now: evening() })).toBe(false);
  });

  it('does not apply the old account success time to a newly selected account', () => {
    const app = fixture(), gate = app.open(), lastSyncAt = morning().toISOString();
    expect(gate.begin(scope, { lastSyncAt, now: evening() })).toBe(false);
    expect(gate.begin('different-account', { lastSyncAt, now: evening() })).toBe(true);
  });

  it('ignores yesterday or invalid legacy success timestamps', () => {
    for (const lastSyncAt of [new Date(2026, 10, 8, 23, 59).toISOString(), 'invalid']) {
      expect(fixture().open().begin(scope, { lastSyncAt, now: morning() })).toBe(true);
    }
  });

  it('does not automatically log in when durable history cannot be read', () => {
    const app = fixture();
    app.storage.getItem = () => { throw new Error('denied'); };
    expect(app.open().begin(scope, { now: morning() })).toBe(false);
    expect(app.open().begin(scope, { now: evening() })).toBe(false);
    expect(app.open().begin(scope, { manual: true, now: evening() })).toBe(true);
  });

  it('does not automatically log in when the attempt cannot be persisted', () => {
    const app = fixture();
    app.storage.setItem = () => { throw new Error('full'); };
    const gate = app.open();
    expect(gate.begin(scope, { now: morning() })).toBe(false);
    expect(gate.begin(scope, { now: evening() })).toBe(false);
    expect(app.open().begin(scope, { now: evening() })).toBe(false);
    expect(gate.begin(scope, { manual: true, now: evening() })).toBe(true);
  });

  it('fails closed on corrupt history and lets an explicit manual check repair it', () => {
    const app = fixture();
    app.values.set(key, '{broken');
    expect(app.open().begin(scope, { now: morning() })).toBe(false);
    expect(app.open().begin(scope, { manual: true, now: morning() })).toBe(true);
    expect(app.open().begin(scope, { now: evening() })).toBe(false);
  });

  it('reads shared storage every time to respect another active app instance', () => {
    const app = fixture(), first = app.open(), second = app.open();
    expect(first.begin(scope, { now: morning() })).toBe(true);
    expect(second.begin(scope, { now: morning() })).toBe(false);
  });
});
