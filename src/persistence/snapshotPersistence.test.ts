import { describe, expect, it, vi } from 'vitest';
import { defaultPresets, demoCourses } from '../data/demo';
import type { ScheduleSnapshot } from '../domain/schedule';
import { SCHEDULE_STORAGE_KEY, SnapshotPersistence } from './snapshotPersistence';

const fixture = (): ScheduleSnapshot => ({ courses: [structuredClone(demoCourses[0])], presets: structuredClone(defaultPresets), activePresetId: 'summer' });
function deferred<T = void>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((a,b) => { resolve=a; reject=b; }); return { promise, resolve, reject }; }
function setup(initial = fixture()) {
  const data = new Map<string, string>();
  const storage = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
  let disk = structuredClone(initial);
  const native = { load: vi.fn(async () => structuredClone(disk)), save: vi.fn(async (value: ScheduleSnapshot) => { disk = structuredClone(value); }) };
  const create = () => new SnapshotPersistence({ initial: fixture, normalize: (v: ScheduleSnapshot) => v, storage: () => storage, native });
  return { data, storage, native, create, disk: () => disk };
}

describe('durable schedule edits', () => {
  it('recovers a newer acknowledged local record instead of loading an older database', async () => {
    const app = setup();
    app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...fixture(), courses: [], activePresetId: 'winter', persistenceRevision: 20, __kezhiPersistence: { version: 1, pending: false } }));
    const store = app.create(); await store.start();
    expect(store.getState().snapshot.activePresetId).toBe('winter');
    expect(app.disk().courses).toEqual([]);
    expect(app.disk().activePresetId).toBe('winter');
  });
  it('does not replay an old pending record over a more recent database', async () => {
    const app = setup({ ...fixture(), activePresetId: 'winter', persistenceRevision: 30 });
    app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...fixture(), persistenceRevision: 20, __kezhiPersistence: { version: 1, pending: true } }));
    const store = app.create(); await store.start();
    expect(store.getState().snapshot.activePresetId).toBe('winter');
    expect(app.native.save).not.toHaveBeenCalled();
  });
  it('uses the committed snapshot immediately when a pending journal has the same nonzero revision', async () => {
    const app = setup({ ...fixture(), activePresetId: 'winter', courses: [], persistenceRevision: 30 });
    app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...fixture(), persistenceRevision: 30, __kezhiPersistence: { version: 1, pending: true } }));
    const store = app.create(); await store.start();
    expect(store.getState().snapshot).toMatchObject({ activePresetId: 'winter', courses: [] });
    expect(app.native.save).not.toHaveBeenCalled();
    expect(store.getState().issue).toBe('');
  });
  it('recovers a winter switch after termination before the native write completes', async () => {
    const app = setup(), store = app.create(); await store.start();
    app.native.save.mockImplementationOnce(() => new Promise(() => {}));
    store.update(s => ({ ...s, activePresetId: 'winter' }));
    // No timer, cleanup, pagehide, or native acknowledgment has run.
    expect(JSON.parse(app.data.get(SCHEDULE_STORAGE_KEY)!).activePresetId).toBe('winter');
    const reopened = app.create(); await reopened.start();
    expect(reopened.getState().snapshot.activePresetId).toBe('winter');
    expect(app.disk().activePresetId).toBe('winter');
  });
  it('recovers all-course deletion instead of treating empty courses as missing data', async () => {
    const app = setup(), store = app.create(); await store.start();
    app.native.save.mockRejectedValueOnce(new Error('database locked'));
    store.update(s => ({ ...s, courses: [], courseExceptions: [] })); await store.flush();
    expect(store.getState().issue).toContain('恢复副本');
    const reopened = app.create(); await reopened.start();
    expect(reopened.getState().snapshot.courses).toEqual([]);
    expect(app.disk().courses).toEqual([]);
  });
  it('serializes writes and never acknowledges a newer change with an older completion', async () => {
    const app = setup(), store = app.create(); await store.start();
    const first = deferred();
    app.native.save.mockImplementationOnce(() => first.promise);
    store.update(s => ({ ...s, activePresetId: 'winter' }));
    store.update(s => ({ ...s, courses: [] }));
    expect(app.native.save).toHaveBeenCalledTimes(1);
    first.resolve(); await store.flush();
    expect(app.native.save).toHaveBeenCalledTimes(2);
    expect(app.disk().activePresetId).toBe('winter'); expect(app.disk().courses).toEqual([]);
    expect(JSON.parse(app.data.get(SCHEDULE_STORAGE_KEY)!).__kezhiPersistence.pending).toBe(false);
  });
  it('an older failed write preserves the most recent course and settings edits', async () => {
    const app = setup(), store = app.create(); await store.start(); const first = deferred();
    app.native.save.mockImplementationOnce(() => first.promise);
    store.update(s => ({ ...s, activePresetId: 'winter' }));
    store.update(s => ({ ...s, courses: [], teachingStartsOn: '2026-09-17' }));
    first.reject(new Error('disk busy')); await store.flush();
    const reopened = app.create(); await reopened.start();
    expect(app.disk()).toMatchObject({ activePresetId: 'winter', courses: [], teachingStartsOn: '2026-09-17' });
  });
  it('retains calendar, custom periods, reminders, grades, exams, exceptions and assignments together', async () => {
    const app = setup(), store = app.create(); await store.start();
    app.native.save.mockRejectedValueOnce(new Error('busy'));
    const changed: ScheduleSnapshot = { ...fixture(), activePresetId: 'winter', studentGrade: 2, termStartsOn: '2026-09-07', teachingStartsOn: '2026-09-08', reminderSettings: { enabled: true, defaultMinutes: 30 }, grades: [], exams: [], courseExceptions: [{ courseId: demoCourses[0].id, originalDate: '2026-09-08', kind: 'cancel' }], studentLife: { assignments: [{ id: 'task', title: '习题', courseTitle: '数学', dueAt: '2026-11-09T20:00', note: '', reminderMinutes: 60 }] } };
    changed.presets[1].periods[0].start = '08:00';
    store.update(changed); await store.flush();
    const reopened = app.create(); await reopened.start(); expect(reopened.getState().snapshot).toMatchObject(changed);
  });
  it('does not overwrite native data with an unmarked legacy browser cache', async () => {
    const app = setup(); app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...fixture(), courses: [] }));
    const store = app.create(); await store.start(); expect(store.getState().snapshot.courses).toHaveLength(1); expect(app.native.save).not.toHaveBeenCalled();
  });
  it('guards edits during hydration so a late read cannot erase a visible edit', async () => {
    const app = setup(), gate = deferred<ScheduleSnapshot>(); app.native.load.mockImplementationOnce(() => gate.promise);
    const store = app.create(), started = store.start(); store.update(s => ({ ...s, courses: [] }));
    expect(store.getState().backend).toBe('loading'); expect(app.native.save).not.toHaveBeenCalled();
    gate.resolve(fixture()); await started; expect(store.getState().snapshot.courses).toHaveLength(1);
  });
  it('never writes empty defaults over a database that could not be read', async () => {
    const app = setup(); app.native.load.mockRejectedValue(new Error('unavailable'));
    const store = app.create(); await store.start(); await store.flush();
    expect(app.native.save).not.toHaveBeenCalled(); expect(app.data.has(SCHEDULE_STORAGE_KEY)).toBe(false);
    app.native.load.mockResolvedValue(fixture()); await store.flush(); expect(store.getState().backend).toBe('sqlite');
  });
  it('retries after a temporary native failure without requiring a new edit', async () => {
    const app = setup(), store = app.create(); await store.start(); app.native.save.mockRejectedValueOnce(new Error('busy'));
    store.update(s => ({ ...s, activePresetId: 'winter' })); await store.flush();
    await store.flush(); expect(store.getState().issue).toBe(''); expect(app.disk().activePresetId).toBe('winter');
  });
  it('persists browser-only edits synchronously, including deletions', async () => {
    const app = setup(); const create = () => new SnapshotPersistence({ initial: fixture, normalize: (v: ScheduleSnapshot) => v, storage: () => app.storage });
    const store = create(); store.update(s => ({ ...s, courses: [], activePresetId: 'winter' }));
    expect(create().getState().snapshot).toMatchObject({ courses: [], activePresetId: 'winter' });
  });
  it('does not report a successful save when both stores fail', async () => {
    const app = setup(), store = app.create(); await store.start();
    app.storage.setItem = () => { throw new Error('quota'); }; app.native.save.mockRejectedValueOnce(new Error('disk full'));
    store.update(s => ({ ...s, courses: [] })); await store.flush();
    expect(store.getState().issue).toContain('暂勿关闭'); expect(app.disk().courses).toHaveLength(1);
  });
  it('starts only one hydration/write under repeated effect setup', async () => {
    const app = setup(), store = app.create(); await Promise.all([store.start(),store.start()]);
    expect(app.native.load).toHaveBeenCalledTimes(1);
  });
  it('orders rapid edits and clock changes, including restoring an older backup', async () => {
    const app = setup(), store = app.create(); await store.start();
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      store.update(s => ({ ...s, activePresetId: 'winter' }));
      store.update(s => ({ ...s, courses: [] }));
      now.mockReturnValue(50);
      store.update(fixture());
      await store.flush();
      expect(app.disk().persistenceRevision).toBe(102);
    } finally { now.mockRestore(); }
  });
  it('drains edits made by a subscriber during completion', async () => {
    const app = setup(), store = app.create(); await store.start();
    let edited = false;
    store.subscribe(() => {
      if (!edited && store.getState().saving === false && store.getState().snapshot.activePresetId === 'winter') {
        edited = true; store.update(s => ({ ...s, courses: [] }));
      }
    });
    store.update(s => ({ ...s, activePresetId: 'winter' }));
    await store.flush(); await store.flush();
    expect(app.disk().courses).toEqual([]);
  });
  it('reloads the newer native revision on retry after a stale-write conflict', async () => {
    const app = setup(), store = app.create(); await store.start();
    app.native.save.mockRejectedValueOnce(new Error('SCHEDULE_REVISION_CONFLICT'));
    store.update(s => ({ ...s, activePresetId: 'winter' })); await store.flush();
    const newer = { ...fixture(), activePresetId: 'winter', courses: [], persistenceRevision: store.getState().snapshot.persistenceRevision! + 1 };
    app.native.load.mockResolvedValue(newer);
    await store.flush();
    expect(store.getState().snapshot).toEqual(newer);
    expect(store.getState().issue).toBe('');
    expect(app.native.save).toHaveBeenCalledTimes(1);
  });
  it('resolves a same-revision collision without repeatedly replaying the rejected snapshot', async () => {
    const app = setup(), store = app.create(); await store.start();
    app.native.save.mockRejectedValueOnce(new Error('SCHEDULE_REVISION_CONFLICT'));
    store.update(s => ({ ...s, activePresetId: 'winter' })); await store.flush();
    const committed = { ...fixture(), activePresetId: 'winter', courses: [], persistenceRevision: store.getState().snapshot.persistenceRevision! };
    app.native.load.mockResolvedValue(committed);
    await store.flush();
    expect(store.getState().snapshot).toEqual(committed);
    expect(store.getState().issue).toBe('');
    expect(app.native.save).toHaveBeenCalledTimes(1);
  });
});
