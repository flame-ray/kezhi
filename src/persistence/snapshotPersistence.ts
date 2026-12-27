export const SCHEDULE_STORAGE_KEY = 'kezhi.schedule.prototype.v2';
const META = '__kezhiPersistence';
type StoragePort = Pick<Storage, 'getItem' | 'setItem'>;
type Revisioned = { persistenceRevision?: number };
function revisionOf(value: Revisioned): number {
  const revision = value.persistenceRevision;
  return typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}
export type SnapshotUpdate<T> = T | ((current: T) => T);
export interface PersistenceState<T> {
  snapshot: T;
  backend: 'loading' | 'sqlite' | 'local';
  issue: string;
  saving: boolean;
  editable: boolean;
  canRecoverFromNative: boolean;
}

/** One writer, with a synchronous recovery record before any visible edit. */
export class SnapshotPersistence<T extends Revisioned> {
  private state: PersistenceState<T>;
  private listeners = new Set<() => void>();
  private pending = false;
  private revision = 0;
  private journal: string | null = null;
  private started?: Promise<void>;
  private running?: Promise<void>;
  private nativeReady = false;
  private cacheReadFailed = false;

  constructor(private readonly options: {
    initial: () => T;
    normalize: (value: T) => T;
    storage: () => StoragePort;
    native?: { load: () => Promise<T | null>; save: (value: T) => Promise<void> };
  }) {
    let snapshot = options.initial();
    let issue = '';
    try {
      const text = options.storage().getItem(SCHEDULE_STORAGE_KEY);
      if (text !== null) snapshot = this.readJournal(text);
    } catch { this.cacheReadFailed = true; issue = options.native ? '本地恢复副本暂时无法读取，正在检查数据库。' : '本地课表无法读取，未覆盖原数据，请重试。'; }
    this.state = { snapshot, backend: options.native ? 'loading' : 'local', issue, saving: false, editable: !options.native && !issue, canRecoverFromNative: !!options.native && this.cacheReadFailed };
  }

  getState = (): PersistenceState<T> => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(patch: Partial<PersistenceState<T>>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private readJournal(text: string): T {
    const { [META]: metadata, ...value } = JSON.parse(text);
    const snapshot = this.options.normalize(value as T);
    // The marker asks SQLite to replay an edit. In a browser this record is already durable.
    this.pending = !!this.options.native && metadata?.version === 1 && metadata.pending === true;
    this.journal = text;
    this.cacheReadFailed = false;
    return snapshot;
  }
  private writeJournal(snapshot: T, pending: boolean, expected = this.journal): 'saved' | 'changed' | 'failed' {
    try {
      const storage = this.options.storage();
      const text = JSON.stringify({ ...snapshot, [META]: { version: 1, pending } });
      if (storage.getItem(SCHEDULE_STORAGE_KEY) !== expected) return 'changed';
      storage.setItem(SCHEDULE_STORAGE_KEY, text);
      this.journal = text;
      return 'saved';
    } catch { return 'failed'; }
  }
  private requireReload(): void {
    this.nativeReady = false;
    this.publish({ backend: 'local', editable: false, issue: '课表已在其他窗口更改，未覆盖原数据，请重新读取后再操作。' });
  }

  private nativeIsNewer(stored: T): boolean {
    const nativeRevision = revisionOf(stored);
    const localRevision = revisionOf(this.state.snapshot);
    // Every edit increments its revision, so a nonzero tie is already committed
    // (or a collision from another renderer). SQLite wins that tie even if its
    // acknowledgment was lost. Unversioned legacy pending edits still win at 0.
    return nativeRevision === localRevision ? nativeRevision > 0 || !this.pending : nativeRevision > localRevision;
  }

  /** Another window may have edited the schedule while SQLite was loading. */
  private refreshJournal(): void {
    try {
      const text = this.options.storage().getItem(SCHEDULE_STORAGE_KEY);
      if (!this.cacheReadFailed && text === this.journal) return;
      if (text !== null) {
        this.publish({ snapshot: this.readJournal(text), canRecoverFromNative: false });
      } else {
        this.pending = false;
        this.journal = null;
        this.cacheReadFailed = false;
        this.publish({ snapshot: this.options.initial(), canRecoverFromNative: false });
      }
    } catch (error) {
      this.cacheReadFailed = true;
      this.publish({ canRecoverFromNative: true });
      throw error;
    }
  }

  /** Explicit user recovery only. Preserve and verify the unreadable record first. */
  recoverFromNative = (): Promise<void> => {
    if (this.running) return this.running;
    if (!this.options.native || !this.cacheReadFailed) return Promise.resolve();
    this.running = this.restoreFromNative().finally(this.finish);
    return this.running;
  };
  private async restoreFromNative() {
    this.publish({ saving: true });
    try {
      const storage = this.options.storage();
      const original = storage.getItem(SCHEDULE_STORAGE_KEY);
      if (original === null) throw new Error('未找到需要备份的恢复副本，请使用重新读取');
      let isValid = false;
      try {
        const { [META]: _metadata, ...value } = JSON.parse(original);
        this.options.normalize(value as T); isValid = true;
      } catch { /* expected: an unreadable record must be preserved */ }
      if (isValid) throw new Error('恢复副本已可读取，请使用重新读取');
      const stored = await this.options.native!.load();
      if (!stored) throw new Error('数据库中没有可恢复的课表，未更改任何数据');
      const snapshot = this.options.normalize(stored);
      if (storage.getItem(SCHEDULE_STORAGE_KEY) !== original) throw new Error('恢复副本已变化，请重新读取');
      const base = `${SCHEDULE_STORAGE_KEY}.corrupt-backup.${Date.now()}`;
      let backup = '';
      for (let index = 0; index < 100; index++) {
        const key = `${base}.${index}`;
        if (storage.getItem(key) === null) { backup = key; break; }
      }
      if (!backup) throw new Error('无法创建独立备份');
      storage.setItem(backup, original);
      if (storage.getItem(backup) !== original) throw new Error('损坏副本备份校验失败');
      if (storage.getItem(SCHEDULE_STORAGE_KEY) !== original) throw new Error('恢复副本已变化，原始备份已保留，请重新读取');
      // Another app instance can save while the original is being backed up.
      const current = await this.options.native!.load();
      if (!current) throw new Error('数据库课表已不可读取，原始备份已保留，请重试');
      const verified = this.options.normalize(current);
      if (revisionOf(verified) !== revisionOf(snapshot) || JSON.stringify(verified) !== JSON.stringify(snapshot)) throw new Error('数据库课表已变化，原始备份已保留，请重新读取');
      if (storage.getItem(SCHEDULE_STORAGE_KEY) !== original) throw new Error('恢复副本已变化，原始备份已保留，请重新读取');
      if (this.writeJournal(snapshot, false, original) !== 'saved') throw new Error('数据库恢复副本写入失败，原始备份已保留');
      this.cacheReadFailed = false; this.nativeReady = true; this.pending = false;
      this.publish({ snapshot, backend: 'sqlite', issue: '', editable: true, canRecoverFromNative: false });
    } catch (error) {
      this.publish({ issue: `无法从数据库恢复，未覆盖原数据：${String(error)}`, editable: false });
    } finally { this.publish({ saving: false }); }
  }

  start = (): Promise<void> => {
    if (this.started) return this.started;
    this.started = this.initialize();
    return this.started;
  };
  private async initialize() {
    const native = this.options.native;
    if (!native) return;
    try {
      const stored = await native.load();
      if (this.cacheReadFailed) throw new Error('恢复副本无法读取，请检查本机存储后重试');
      this.refreshJournal();
      if (stored && this.nativeIsNewer(stored)) {
        const snapshot = this.options.normalize(stored);
        this.nativeReady = true;
        this.pending = false;
        if (this.writeJournal(snapshot, false) === 'changed') return this.requireReload();
        this.publish({ snapshot, backend: 'sqlite', issue: '', editable: true });
      } else {
        this.nativeReady = true;
        this.pending = true;
        if (this.writeJournal(this.state.snapshot, true) === 'changed') return this.requireReload();
        this.publish({ backend: 'sqlite', issue: '', editable: true });
        await this.flush();
      }
    } catch (error) {
      // Even a valid cache can be older than the database. Until a read succeeds,
      // editing it could assign a newer revision to an old full snapshot.
      this.publish({ backend: 'local', editable: false, issue: `本地课表或恢复副本读取失败，未覆盖原数据，请重新读取：${String(error)}` });
    }
  }

  update = (update: SnapshotUpdate<T>): void => {
    if (!this.state.editable || this.state.backend === 'loading') {
      this.publish({ issue: '本地数据尚未读取成功，请先重试读取，避免覆盖原课表。' });
      return;
    }
    const value = typeof update === 'function' ? (update as (current: T) => T)(this.state.snapshot) : update;
    if (value === this.state.snapshot) return;
    const next = { ...value, persistenceRevision: Math.min(Number.MAX_SAFE_INTEGER, Math.max(Date.now(), revisionOf(this.state.snapshot) + 1)) };
    const saved = this.writeJournal(next, true);
    if (saved === 'changed' && this.options.native) return this.requireReload();
    this.revision += 1;
    this.pending = !!this.options.native || saved !== 'saved';
    const failure = this.options.native
      ? '恢复副本写入失败，正在尝试数据库保存，请暂勿关闭应用。'
      : '本地保存失败，请立即导出备份，关闭应用会丢失本次修改。';
    this.publish({ snapshot: next, issue: saved === 'saved' ? '' : failure });
    if (this.options.native) void this.flush();
  };

  flush = (): Promise<void> => {
    if (this.running) return this.running;
    if (!this.options.native) {
      if (!this.state.editable) {
        try {
          const text = this.options.storage().getItem(SCHEDULE_STORAGE_KEY);
          if (text === null) throw new Error('未找到可恢复的课表');
          this.publish({ snapshot: this.readJournal(text), issue: '', editable: true });
        } catch { this.publish({ issue: '本地课表仍无法读取，未覆盖原数据，请检查本机存储后重试。' }); }
      } else if (this.pending && this.writeJournal(this.state.snapshot, true) === 'saved') {
        this.pending = false;
        this.publish({ issue: '' });
      }
      return Promise.resolve();
    }
    if (this.state.backend === 'loading') return Promise.resolve();
    this.running = this.drain().finally(this.finish);
    return this.running;
  };
  private finish = () => {
    this.running = undefined;
    // A subscriber can edit between the final publish and this completion microtask.
    if (this.pending && this.nativeReady && !this.state.issue) void this.flush();
  };
  private async drain() {
    const native = this.options.native!;
    this.publish({ saving: true });
    try {
      if (!this.nativeReady) {
        const stored = await native.load();
        this.refreshJournal();
        if (stored && this.nativeIsNewer(stored)) {
          const snapshot = this.options.normalize(stored);
          this.pending = false;
          if (this.writeJournal(snapshot, false) === 'changed') return this.requireReload();
          this.publish({ snapshot });
        } else if (this.journal !== null) {
          this.pending = true;
        }
        this.nativeReady = true;
      }
      while (this.pending) {
        const revision = this.revision;
        const snapshot = this.state.snapshot;
        await native.save(snapshot);
        if (revision !== this.revision) continue;
        this.pending = false;
        if (this.writeJournal(snapshot, false) === 'changed') return this.requireReload();
      }
      this.publish({ backend: 'sqlite', issue: '', editable: true });
    } catch (error) {
      // Another app instance may have committed a later snapshot. On retry, read
      // that revision before attempting another write; never force the old one.
      if (String(error).includes('SCHEDULE_REVISION_CONFLICT')) {
        this.nativeReady = false;
      }
      // A failed initial read must never create a pending empty snapshot over an unknown database.
      if (!this.nativeReady && (!this.pending || this.cacheReadFailed)) {
        this.publish({ backend: 'local', editable: false, issue: `数据库读取失败，未覆盖原数据：${String(error)}` });
        return;
      }
      const saved = this.writeJournal(this.state.snapshot, true);
      if (saved === 'changed') return this.requireReload();
      this.publish({ backend: 'local', editable: this.nativeReady, issue: saved === 'saved'
        ? `数据库保存未完成，最新修改已保存在本机恢复副本，将自动重试：${String(error)}`
        : `本地保存失败，请立即导出备份并暂勿关闭应用：${String(error)}` });
    } finally { this.publish({ saving: false }); }
  }
}
