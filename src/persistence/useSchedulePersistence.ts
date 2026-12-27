import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ScheduleSnapshot } from '../domain/schedule';
import { isTauriRuntime, loadScheduleSnapshot, saveScheduleSnapshot } from '../platform/tauriBridge';
import { SnapshotPersistence } from './snapshotPersistence';

export function useSchedulePersistence(initial: () => ScheduleSnapshot, normalize: (value: ScheduleSnapshot) => ScheduleSnapshot) {
  const [store] = useState(() => new SnapshotPersistence({ initial, normalize, storage: () => localStorage,
    native: isTauriRuntime() ? { load: loadScheduleSnapshot, save: saveScheduleSnapshot } : undefined }));
  const state = useSyncExternalStore(store.subscribe, store.getState);
  useEffect(() => {
    void store.start();
    const flush = () => { void store.flush(); };
    window.addEventListener('pagehide', flush);
    window.addEventListener('focus', flush);
    document.addEventListener('visibilitychange', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('focus', flush);
      document.removeEventListener('visibilitychange', flush);
      flush();
    };
  }, [store]);
  return { ...state, setSnapshot: store.update, retry: store.flush, recoverFromNative: store.recoverFromNative };
}
