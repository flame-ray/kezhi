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
}

/** One writer, with a synchronous recovery record before any visible edit. */
export class SnapshotPersistence<T extends Revisioned> {
  private state: PersistenceState<T>;
  private listeners = new Set<() => void>();
  private pending = false;
  private revision = 0;
  private journal = '';
  private started?: Promise<void>;
  private running?: Promise<void>;
  private nativeReady = false;
  private hasCache = false;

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
      if (text) {
        const { [META]: metadata, ...value } = JSON.parse(text);
        snapshot = options.normalize(value as T);
        this.pending = metadata?.version === 1 && metadata.pending === true;
        this.hasCache = true;
        this.journal = text;
      }
    } catch { issue = '本地恢复副本暂时无法读取，正在检查数据库。'; }
    this.state = { snapshot, backend: options.native ? 'loading' : 'local', issue, saving: false, editable: !options.native };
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
  private writeJournal(snapshot: T, pending: boolean): boolean {
    try {
      const text = JSON.stringify({ ...snapshot, [META]: { version: 1, pending } });
      this.options.storage().setItem(SCHEDULE_STORAGE_KEY, text);
      this.journal = text;
      this.hasCache = true;
      return true;
    } catch { return false; }
  }

  private nativeIsNewer(stored: T): boolean {
    const nativeRevision = revisionOf(stored);
    const localRevision = revisionOf(this.state.snapshot);
    // Every edit increments its revision, so a nonzero tie is already committed
    // (or a collision from another renderer). SQLite wins that tie even if its
    // acknowledgment was lost. Unversioned legacy pending edits still win at 0.
    return nativeRevision === localRevision ? nativeRevision > 0 || !this.pending : nativeRevision > localRevision;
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
      if (stored && this.nativeIsNewer(stored)) {
        const snapshot = this.options.normalize(stored);
        this.nativeReady = true;
        this.pending = false;
        this.writeJournal(snapshot, false);
        this.publish({ snapshot, backend: 'sqlite', issue: '', editable: true });
      } else {
        this.nativeReady = true;
        this.pending = true;
        this.writeJournal(this.state.snapshot, true);
        this.publish({ backend: 'sqlite', issue: '', editable: true });
        await this.flush();
      }
    } catch (error) {
      this.publish({ backend: 'local', editable: this.hasCache, issue: `数据库读取失败，未覆盖原数据：${String(error)}` });
    }
  }

  update = (update: SnapshotUpdate<T>): void => {
    if (this.state.backend === 'loading' || (this.options.native && !this.nativeReady && !this.hasCache)) {
      this.publish({ issue: '本地数据尚未读取成功，请先重试读取，避免覆盖原课表。' });
      return;
    }
    const value = typeof update === 'function' ? (update as (current: T) => T)(this.state.snapshot) : update;
    if (value === this.state.snapshot) return;
    const next = { ...value, persistenceRevision: Math.min(Number.MAX_SAFE_INTEGER, Math.max(Date.now(), revisionOf(this.state.snapshot) + 1)) };
    this.revision += 1;
    this.pending = true;
    const saved = this.writeJournal(next, true);
    this.publish({ snapshot: next, issue: saved ? '' : '恢复副本写入失败，正在尝试数据库保存，请暂勿关闭应用。' });
    if (this.options.native) void this.flush();
    else if (!saved) this.publish({ issue: '本地保存失败，请立即导出备份，关闭应用会丢失本次修改。' });
  };

  flush = (): Promise<void> => {
    if (this.running) return this.running;
    if (!this.options.native || this.state.backend === 'loading') return Promise.resolve();
    this.running = this.drain().finally(() => {
      this.running = undefined;
      // A subscriber can edit between the final publish and this completion microtask.
      if (this.pending && this.nativeReady && !this.state.issue) void this.flush();
    });
    return this.running;
  };
  private async drain() {
    const native = this.options.native!;
    this.publish({ saving: true });
    try {
      if (!this.nativeReady) {
        const stored = await native.load();
        if (stored && this.nativeIsNewer(stored)) {
          const snapshot = this.options.normalize(stored);
          this.pending = false;
          this.writeJournal(snapshot, false);
          this.publish({ snapshot });
        } else if (this.hasCache) {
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
        // Never let an older completion acknowledge a newer edit or another window's record.
        try {
          if (this.options.storage().getItem(SCHEDULE_STORAGE_KEY) === this.journal) this.writeJournal(snapshot, false);
        } catch { /* The committed SQLite snapshot is authoritative. */ }
      }
      this.publish({ backend: 'sqlite', issue: '', editable: true });
    } catch (error) {
      // Another app instance may have committed a later snapshot. On retry, read
      // that revision before attempting another write; never force the old one.
      if (String(error).includes('SCHEDULE_REVISION_CONFLICT')) {
        this.nativeReady = false;
      }
      // A failed initial read must never create a pending empty snapshot over an unknown database.
      if (!this.nativeReady && !this.pending) {
        this.publish({ backend: 'local', issue: `数据库读取失败，未覆盖原数据：${String(error)}` });
        return;
      }
      const saved = this.writeJournal(this.state.snapshot, true);
      this.publish({ backend: 'local', issue: saved
        ? `数据库保存未完成，最新修改已保存在本机恢复副本，将自动重试：${String(error)}`
        : `本地保存失败，请立即导出备份并暂勿关闭应用：${String(error)}` });
    } finally { this.publish({ saving: false }); }
  }
}
