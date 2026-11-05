import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from './backgroundMedia';
import { normalizeBackgroundSettings, type BackgroundAsset, type BackgroundSnapshot } from './backgroundTypes';

const DATABASE = 'kezhi-backgrounds';
const STORE = 'background';
const KEY = 'current';
const TIMEOUT = 10_000;

function storageError(error: unknown): Error {
  if (error instanceof Error && error.name === 'QuotaExceededError') return new Error('本机存储空间不足，背景未保存，原背景仍然保留');
  if (error instanceof Error && /空间不足|已损坏|无法使用|占用|超时/.test(error.message)) return error;
  return new Error('无法保存或读取本机背景，请确认应用存储可用后重试');
}

function validatedSnapshot(value: unknown): BackgroundSnapshot {
  if (!value || typeof value !== 'object') throw new Error('本机背景记录已损坏，请重新选择背景');
  const data = value as BackgroundSnapshot;
  let asset: BackgroundAsset | undefined;
  if (data.asset !== undefined) {
    const a = data.asset;
    const image = a?.kind === 'image';
    const kindValid = image || a?.kind === 'video' || a?.kind === 'motion-photo';
    const mimeValid = image ? ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(a.mime)
      : ['video/mp4', 'video/quicktime', 'video/webm'].includes(a?.mime);
    if (!kindValid || !mimeValid || !(a.blob instanceof Blob) || !(a.poster instanceof Blob)
      || a.blob.size <= 0 || a.blob.size > (image ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES)
      || a.poster.size <= 0 || a.poster.size > MAX_IMAGE_BYTES || a.poster.type !== 'image/jpeg'
      || a.blob.type !== a.mime || typeof a.name !== 'string'
      || !Number.isInteger(a.width) || !Number.isInteger(a.height) || a.width <= 0 || a.height <= 0
      || a.width > 16_384 || a.height > 16_384 || a.width * a.height > 48_000_000
      || (!image && (typeof a.duration !== 'number' || !Number.isFinite(a.duration) || a.duration <= 0))) {
      throw new Error('本机背景记录已损坏，请重新选择背景');
    }
    asset = { kind: a.kind, name: a.name.slice(0, 200), blob: a.blob, poster: a.poster, mime: a.mime, width: a.width, height: a.height, ...(!image ? { duration: a.duration } : {}) };
  }
  return {
    asset,
    settings: normalizeBackgroundSettings(data.settings),
    updatedAt: typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) && data.updatedAt >= 0 ? data.updatedAt : 0,
  };
}

/** A single record and a single read/write transaction keep media + preferences atomic. */
export function createBackgroundStore(factory: IDBFactory | undefined) {
  async function open(): Promise<IDBDatabase> {
    if (!factory) throw new Error('此环境无法使用本地背景存储，请使用正式应用或启用浏览器存储');
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown) => { settled = true; clearTimeout(timer); reject(storageError(error)); };
      const timer = setTimeout(() => fail(new Error('本地背景存储打开超时，请重启应用后重试')), TIMEOUT);
      let request: IDBOpenDBRequest;
      try { request = factory.open(DATABASE, 1); } catch (error) { fail(error); return; }
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE);
      };
      request.onblocked = () => fail(new Error('本地背景存储被其他窗口占用，请关闭其他课织窗口后重试'));
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (settled) { db.close(); return; }
        settled = true;
        clearTimeout(timer);
        db.onversionchange = () => db.close();
        resolve(db);
      };
    });
  }

  async function transact(write?: BackgroundSnapshot): Promise<BackgroundSnapshot | undefined> {
    const db = await open();
    return new Promise((resolve, reject) => {
      let finished = false;
      let transaction: IDBTransaction | undefined;
      let result: unknown;
      const finish = (error?: unknown) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        db.close();
        if (error) reject(storageError(error));
        else {
          try { resolve(result === undefined ? undefined : validatedSnapshot(result)); }
          catch (invalid) { reject(invalid); }
        }
      };
      const timer = setTimeout(() => { try { transaction?.abort(); } catch { /* Already inactive. */ } finish(new Error('本地背景存储操作超时，请重试')); }, TIMEOUT);
      try {
        transaction = db.transaction(STORE, write ? 'readwrite' : 'readonly');
        transaction.oncomplete = () => finish();
        transaction.onabort = () => finish(transaction?.error ?? new Error('背景存储事务已取消'));
        transaction.onerror = () => finish(transaction?.error ?? new Error('背景存储事务失败'));
        const store = transaction.objectStore(STORE);
        const request = write ? store.put(write, KEY) : store.get(KEY);
        if (!write) request.onsuccess = () => { result = request.result; };
        request.onerror = () => finish(request.error ?? new Error('背景存储请求失败'));
      } catch (error) { try { transaction?.abort(); } catch { /* Already inactive. */ } finish(error); }
    });
  }

  return {
    async loadBackground(): Promise<BackgroundSnapshot> {
      return await transact() ?? { settings: normalizeBackgroundSettings(null), updatedAt: 0 };
    },
    async saveBackground(snapshot: BackgroundSnapshot): Promise<void> {
      await transact(validatedSnapshot(snapshot));
    },
  };
}

export function loadBackground(): Promise<BackgroundSnapshot> {
  return createBackgroundStore(globalThis.indexedDB).loadBackground();
}

export function saveBackground(snapshot: BackgroundSnapshot): Promise<void> {
  return createBackgroundStore(globalThis.indexedDB).saveBackground(snapshot);
}
