import { useEffect, useRef, useState } from 'react';
import { currentDialog } from '../navigation/backNavigation';
import { hasAndroidReleaseAsset } from './releases';
import { useReleaseCheck } from './useReleaseCheck';

export function useUpdateDialog(ready: boolean) {
  const [updateOpen, setUpdateOpen] = useState<'prompt' | 'details' | 'install'>();
  const releaseCheck = useReleaseCheck(() => setUpdateOpen('details'));
  const { enabled, newRelease } = releaseCheck;
  const shown = useRef(new Set<string>());

  useEffect(() => {
    if (!ready || !enabled || !newRelease || !hasAndroidReleaseAsset(newRelease)) {
      if (updateOpen === 'prompt') setUpdateOpen(undefined);
      return;
    }
    const version = newRelease.version;
    // Opening the update screen manually or from a system notification counts as seeing it.
    if (updateOpen) shown.current.add(version);
    if (shown.current.has(version)) return;
    const present = () => {
      if (document.visibilityState !== 'visible' || currentDialog() || shown.current.has(version)) return;
      shown.current.add(version);
      setUpdateOpen('prompt');
    };
    present();
    document.addEventListener('visibilitychange', present);
    return () => document.removeEventListener('visibilitychange', present);
  }, [ready, enabled, newRelease, updateOpen]);

  return { releaseCheck, updateOpen, setUpdateOpen };
}
