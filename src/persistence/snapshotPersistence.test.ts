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
  it('checks for edits made in another window while the database was loading', async () => {
    const app = setup(), gate = deferred<ScheduleSnapshot>();
    app.native.load.mockImplementationOnce(() => gate.promise);
    const store = app.create(), started = store.start();
    const latest = { ...fixture(), activePresetId: 'winter', courses: [], persistenceRevision: 42 };
    app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...latest, __kezhiPersistence: { version: 1, pending: true } }));
    gate.resolve(fixture()); await started;
    expect(store.getState().snapshot).toEqual(latest);
    expect(app.disk()).toEqual(latest);
  });
  it('never replaces a newer recovery record when an older database write fails', async () => {
    const app = setup(), store = app.create(), gate = deferred();
    await store.start();
    app.native.save.mockImplementationOnce(() => gate.promise);
    store.update(s => ({ ...s, activePresetId: 'winter' }));
    const latest = { ...fixture(), courses: [], persistenceRevision: store.getState().snapshot.persistenceRevision! + 1 };
    const other = JSON.stringify({ ...latest, __kezhiPersistence: { version: 1, pending: true } });
    app.data.set(SCHEDULE_STORAGE_KEY, other);
    gate.reject(new Error('disk busy')); await store.flush();
    expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe(other);
    await store.flush();
    expect(app.disk()).toEqual(latest);
  });
  it('requires reloading a changed journal before a stale window can assign a newer revision', async () => {
    const app = setup(), first = app.create(), other = app.create();
    await first.start(); await other.start();
    first.update(s => ({ ...s, courses: [] })); await first.flush();
    other.update(s => ({ ...s, activePresetId: 'winter' }));
    expect(other.getState().editable).toBe(false);
    expect(app.native.save).toHaveBeenCalledTimes(1);
    await other.flush();
    expect(other.getState().snapshot.courses).toEqual([]);
    other.update(s => ({ ...s, activePresetId: 'winter' })); await other.flush();
    expect(app.disk()).toMatchObject({ activePresetId: 'winter', courses: [] });
  });
  it('never writes empty defaults over a database that could not be read', async () => {
    const app = setup(); app.native.load.mockRejectedValue(new Error('unavailable'));
    const store = app.create(); await store.start(); await store.flush();
    expect(app.native.save).not.toHaveBeenCalled(); expect(app.data.has(SCHEDULE_STORAGE_KEY)).toBe(false);
    app.native.load.mockResolvedValue(fixture()); await store.flush(); expect(store.getState().backend).toBe('sqlite');
  });
  it('blocks edits to a potentially stale cache until the native database has been read', async () => {
    const app = setup({ ...fixture(), activePresetId: 'winter', persistenceRevision: 20 });
    app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...fixture(), persistenceRevision: 10, __kezhiPersistence: { version: 1, pending: false } }));
    app.native.load.mockRejectedValueOnce(new Error('database busy'));
    const store = app.create(); await store.start();
    expect(store.getState().editable).toBe(false);
    store.update(s => ({ ...s, courses: [] }));
    expect(app.native.save).not.toHaveBeenCalled();
    expect(JSON.parse(app.data.get(SCHEDULE_STORAGE_KEY)!).courses).toHaveLength(1);
    await store.flush();
    expect(store.getState().snapshot.activePresetId).toBe('winter');
    expect(store.getState().snapshot.courses).toHaveLength(1);
    expect(store.getState().editable).toBe(true);
  });
  it('does not replace a corrupted browser-only record with default data', async () => {
    const app = setup(); app.data.set(SCHEDULE_STORAGE_KEY, '{broken');
    const create = () => new SnapshotPersistence({ initial: fixture, normalize: (v: ScheduleSnapshot) => v, storage: () => app.storage });
    const store = create();
    expect(store.getState().editable).toBe(false);
    store.update(s => ({ ...s, courses: [] }));
    expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe('{broken');
    await store.flush(); expect(store.getState().editable).toBe(false);
    app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...fixture(), activePresetId: 'winter' }));
    await store.flush(); expect(store.getState().snapshot.activePresetId).toBe('winter');
    expect(store.getState().editable).toBe(true);
  });
  it('never overwrites an unreadable recovery record when the database is empty or populated', async () => {
    for (const stored of [null, fixture()]) {
      const app = setup(); app.data.set(SCHEDULE_STORAGE_KEY, '{broken');
      app.native.load.mockResolvedValue(stored as ScheduleSnapshot);
      const store = app.create(); await store.start();
      expect(store.getState().editable).toBe(false);
      expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe('{broken');
      expect(app.native.save).not.toHaveBeenCalled();
      await store.flush();
      expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe('{broken');
      expect(app.native.save).not.toHaveBeenCalled();
      app.data.set(SCHEDULE_STORAGE_KEY, JSON.stringify({ ...fixture(), activePresetId: 'winter', persistenceRevision: 42, __kezhiPersistence: { version: 1, pending: true } }));
      await store.flush();
      expect(store.getState().editable).toBe(true);
      expect(store.getState().snapshot.activePresetId).toBe('winter');
      expect(app.disk().activePresetId).toBe('winter');
    }
  });
  it('does not treat a failed storage read as confirmation that there is no cache', async () => {
    const app = setup(); app.native.load.mockResolvedValue(null as unknown as ScheduleSnapshot);
    const getItem = app.storage.getItem;
    app.storage.getItem = () => { throw new Error('storage denied'); };
    const store = app.create(); await store.start();
    expect(store.getState().editable).toBe(false);
    expect(app.native.save).not.toHaveBeenCalled();
    await store.flush(); expect(app.native.save).not.toHaveBeenCalled();
    app.storage.getItem = getItem;
    await store.flush();
    expect(store.getState().editable).toBe(true);
    expect(app.native.save).not.toHaveBeenCalled();
    store.update(s => ({ ...s, activePresetId: 'winter' })); await store.flush();
    expect(app.native.save).toHaveBeenCalledTimes(1);
  });
  it('backs up a corrupt record without overwriting an older backup before explicitly restoring SQLite', async () => {
    const app = setup({ ...fixture(), activePresetId: 'winter', persistenceRevision: 30 });
    const now = vi.spyOn(Date, 'now').mockReturnValue(12345);
    try {
      app.data.set(SCHEDULE_STORAGE_KEY, '{broken');
      const oldBackup = `${SCHEDULE_STORAGE_KEY}.corrupt-backup.12345.0`;
      app.data.set(oldBackup, 'older backup');
      const store = app.create(); await store.start();
      expect(store.getState().canRecoverFromNative).toBe(true);
      await store.recoverFromNative();
      expect(app.data.get(oldBackup)).toBe('older backup');
      expect(app.data.get(`${SCHEDULE_STORAGE_KEY}.corrupt-backup.12345.1`)).toBe('{broken');
      expect(store.getState()).toMatchObject({ editable: true, canRecoverFromNative: false, snapshot: { activePresetId: 'winter' } });
      expect(app.native.save).not.toHaveBeenCalled();
      const reopened = app.create(); await reopened.start();
      expect(reopened.getState().snapshot.activePresetId).toBe('winter');
      expect(app.data.get(`${SCHEDULE_STORAGE_KEY}.corrupt-backup.12345.1`)).toBe('{broken');
    } finally { now.mockRestore(); }
  });
  it('refuses to recover when backup writing or verification fails', async () => {
    for (const mode of ['write', 'verify'] as const) {
      const app = setup(); app.data.set(SCHEDULE_STORAGE_KEY, '{broken');
      const originalSet = app.storage.setItem, originalGet = app.storage.getItem;
      if (mode === 'write') app.storage.setItem = (key, value) => { if (key.includes('.corrupt-backup.')) throw new Error('quota'); originalSet(key,value); };
      else app.storage.getItem = key => key.includes('.corrupt-backup.') && app.data.has(key) ? 'mismatch' : originalGet(key);
      const store = app.create(); await store.start(); await store.recoverFromNative();
      expect(store.getState().editable).toBe(false);
      expect(store.getState().issue).toContain('无法从数据库恢复');
      expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe('{broken');
      expect(app.native.save).not.toHaveBeenCalled();
    }
  });
  it('drains an edit made when explicit recovery first re-enables editing', async () => {
    const app = setup();
    app.data.set(SCHEDULE_STORAGE_KEY, '');
    const store = app.create(); await store.start();
    expect(store.getState().canRecoverFromNative).toBe(true);
    const unsubscribe = store.subscribe(() => {
      if (store.getState().editable) {
        unsubscribe();
        store.update(s => ({ ...s, courses: [] }));
      }
    });
    await store.recoverFromNative();
    expect(app.disk().courses).toEqual([]);
    expect(app.native.save).toHaveBeenCalledTimes(1);
    expect([...app.data.entries()].some(([key, value]) => key.includes('.corrupt-backup.') && value === '')).toBe(true);
  });
  it('refuses recovery when SQLite has no snapshot', async () => {
    const app = setup(); app.data.set(SCHEDULE_STORAGE_KEY, '{broken');
    app.native.load.mockResolvedValue(null as unknown as ScheduleSnapshot);
    const store = app.create(); await store.start(); await store.recoverFromNative();
    expect(store.getState().editable).toBe(false);
    expect(store.getState().issue).toContain('数据库中没有可恢复的课表');
    expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe('{broken');
    expect([...app.data.keys()].filter(key => key.includes('.corrupt-backup.'))).toHaveLength(0);
    expect(app.native.save).not.toHaveBeenCalled();
  });
  it('does not overwrite a recovery record changed while SQLite was being read', async () => {
    const app = setup(); app.data.set(SCHEDULE_STORAGE_KEY, '{broken');
    const store = app.create(); await store.start();
    const gate = deferred<ScheduleSnapshot>(); app.native.load.mockImplementationOnce(() => gate.promise);
    const recovery = store.recoverFromNative();
    const updated = JSON.stringify({ ...fixture(), activePresetId: 'winter' });
    app.data.set(SCHEDULE_STORAGE_KEY, updated);
    gate.resolve(fixture()); await recovery;
    expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe(updated);
    expect(store.getState().editable).toBe(false);
    expect(store.getState().issue).toContain('已变化');
  });
  it('refuses recovery if SQLite changes after the backup has been created', async () => {
    const app = setup(); app.data.set(SCHEDULE_STORAGE_KEY, '{broken');
    const store = app.create(); await store.start();
    app.native.load.mockResolvedValueOnce({ ...fixture(), persistenceRevision: 10 });
    app.native.load.mockResolvedValueOnce({ ...fixture(), activePresetId: 'winter', persistenceRevision: 11 });
    await store.recoverFromNative();
    expect(store.getState().editable).toBe(false);
    expect(store.getState().issue).toContain('数据库课表已变化');
    expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe('{broken');
    expect([...app.data.entries()].filter(([key]) => key.includes('.corrupt-backup.')).map(([,value]) => value)).toEqual(['{broken']);
    expect(app.native.save).not.toHaveBeenCalled();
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
  it('retries the latest unsaved browser edits and stops writing once saved', async () => {
    const app = setup();
    const create = () => new SnapshotPersistence({ initial: fixture, normalize: (v: ScheduleSnapshot) => v, storage: () => app.storage });
    const store = create();
    const write = app.storage.setItem;
    app.storage.setItem = () => { throw new Error('quota'); };
    store.update(s => ({ ...s, activePresetId: 'winter' }));
    store.update(s => ({ ...s, courses: [] }));
    const latest = store.getState().snapshot;
    await store.flush();
    expect(store.getState().issue).toContain('本地保存失败');
    expect(app.data.has(SCHEDULE_STORAGE_KEY)).toBe(false);
    app.storage.setItem = vi.fn(write);
    await store.flush();
    expect(store.getState().issue).toBe('');
    const reopened = create();
    expect(reopened.getState().snapshot).toEqual(latest);
    await store.flush(); await reopened.flush();
    expect(app.storage.setItem).toHaveBeenCalledTimes(1);
  });
  it('does not overwrite another browser tab on retry after a failed write', async () => {
    const app = setup();
    const store = new SnapshotPersistence({ initial: fixture, normalize: (v: ScheduleSnapshot) => v, storage: () => app.storage });
    vi.spyOn(app.storage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    store.update(s => ({ ...s, activePresetId: 'winter' }));
    const other = JSON.stringify({ ...fixture(), courses: [], persistenceRevision: store.getState().snapshot.persistenceRevision! + 1 });
    app.data.set(SCHEDULE_STORAGE_KEY, other);
    await store.flush();
    expect(app.data.get(SCHEDULE_STORAGE_KEY)).toBe(other);
    expect(store.getState().issue).toContain('导出备份');
    expect(store.getState().snapshot.activePresetId).toBe('winter');
  });
  it('does not report a successful save when both stores fail', async () => {
    const app = setup(), store = app.create(); await store.start();
    app.storage.setItem = () => { throw new Error('quota'); }; app.native.save.mockRejectedValueOnce(new Error('disk full'));
    store.update(s => ({ ...s, courses: [] })); await store.flush();
    expect(store.getState().issue).toContain('暂勿关闭'); expect(app.disk().courses).toHaveLength(1);
    expect(store.getState().editable).toBe(true); // Keep export available.
    await store.flush();
    expect(app.disk().courses).toEqual([]);
    expect(store.getState().issue).toBe('');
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
