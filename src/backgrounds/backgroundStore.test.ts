import { describe, expect, it, vi } from 'vitest';
import { createBackgroundStore } from './backgroundStore';
import { DEFAULT_BACKGROUND_SETTINGS, type BackgroundSnapshot } from './backgroundTypes';

const snapshot = (name = 'photo'): BackgroundSnapshot => ({
  settings: { ...DEFAULT_BACKGROUND_SETTINGS }, updatedAt: 123,
  asset: { kind: 'image', name, blob: new Blob(['image'], { type: 'image/png' }), poster: new Blob(['poster'], { type: 'image/jpeg' }), mime: 'image/png', width: 32, height: 24 },
});

/** Transaction fixture commits only after the completion event, matching IDB's atomic boundary. */
function fakeDatabase() {
  let current: unknown;
  let failNext = false;
  const close = vi.fn();
  const db = {
    close, onversionchange: null,
    objectStoreNames: { contains: () => true }, createObjectStore: vi.fn(),
    transaction: vi.fn((_store: string, mode: string) => {
      let request: any;
      let pending: unknown;
      const tx: any = {
        error: null,
        abort() { tx.error = new Error('abort'); tx.onabort?.(); },
        objectStore: () => ({
          get: () => { request = {}; queueMicrotask(() => { request.result = current; request.onsuccess?.(); tx.oncomplete?.(); }); return request; },
          put: (value: unknown, key: string) => {
            expect(key).toBe('current');
            pending = value;
            request = {};
            queueMicrotask(() => {
              if (failNext) { failNext = false; tx.error = new DOMException('full', 'QuotaExceededError'); request.error = tx.error; request.onerror?.(); tx.onabort?.(); }
              else { expect(mode).toBe('readwrite'); current = pending; tx.oncomplete?.(); }
            });
            return request;
          },
        }),
      };
      return tx;
    }),
  };
  const factory = { open: vi.fn(() => {
    const request: any = { result: db };
    queueMicrotask(() => request.onsuccess?.());
    return request;
  }) } as unknown as IDBFactory;
  return { factory, close, db, quotaNext: () => { failNext = true; }, corrupt: (value: unknown) => { current = value; } };
}

describe('atomic local background persistence', () => {
  it('loads defaults without creating a synthetic asset', async () => {
    const fixture = fakeDatabase();
    expect(await createBackgroundStore(fixture.factory).loadBackground()).toEqual({ settings: DEFAULT_BACKGROUND_SETTINGS, updatedAt: 0 });
    expect(fixture.close).toHaveBeenCalledOnce();
  });
  it('stores blobs + settings together and restores them on reload', async () => {
    const fixture = fakeDatabase();
    const store = createBackgroundStore(fixture.factory);
    await store.saveBackground(snapshot());
    const restored = await store.loadBackground();
    expect(restored).toEqual(snapshot());
    expect(await restored.asset!.blob.text()).toBe('image');
    expect(fixture.close).toHaveBeenCalledTimes(2);
  });
  it('a quota failure never replaces the previously committed background', async () => {
    const fixture = fakeDatabase();
    const store = createBackgroundStore(fixture.factory);
    await store.saveBackground(snapshot('old'));
    fixture.quotaNext();
    await expect(store.saveBackground(snapshot('new'))).rejects.toThrow('空间不足');
    expect((await store.loadBackground()).asset?.name).toBe('old');
  });
  it('removes only the asset while preserving normalized settings', async () => {
    const fixture = fakeDatabase();
    const store = createBackgroundStore(fixture.factory);
    await store.saveBackground(snapshot());
    await store.saveBackground({ settings: { dim: 1, blur: 2, motion: false, fit: 'contain', surfaceOpacity: .42 }, updatedAt: 456 });
    expect(await store.loadBackground()).toEqual({ asset: undefined, settings: { dim: .75, blur: 2, motion: false, fit: 'contain', surfaceOpacity: .42 }, updatedAt: 456 });
  });
  it('validates records before writing and does not silently erase corrupted data', async () => {
    const fixture = fakeDatabase();
    const store = createBackgroundStore(fixture.factory);
    const invalid = snapshot(); invalid.asset!.width = 0;
    await expect(store.saveBackground(invalid)).rejects.toThrow('已损坏');
    expect(fixture.factory.open).not.toHaveBeenCalled();
    fixture.corrupt({ asset: { kind: 'image', blob: 'https://external.example/image' } });
    await expect(store.loadBackground()).rejects.toThrow('已损坏');
  });
  it('reports absent storage clearly without falling back to localStorage', async () => {
    await expect(createBackgroundStore(undefined).loadBackground()).rejects.toThrow('无法使用');
  });
  it('reports blocked opens and closes a connection that succeeds after rejection', async () => {
    const close = vi.fn();
    let request: any;
    const factory = { open: () => {
      request = { result: { close } };
      queueMicrotask(() => request.onblocked());
      return request;
    } } as unknown as IDBFactory;
    await expect(createBackgroundStore(factory).loadBackground()).rejects.toThrow('占用');
    request.onsuccess();
    expect(close).toHaveBeenCalledOnce();
  });
});
