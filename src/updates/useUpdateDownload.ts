import { useLayoutEffect, useRef, useState } from 'react';
import {
  cancelUpdateDownload, installUpdate, openUpdateInstallSettings,
  readUpdateDownload, startUpdateDownload, type UpdateProgress,
} from '../platform/updateDownload';

type Command = 'start' | 'cancel' | 'install' | 'settings';
const idle: UpdateProgress = { state: 'idle', downloaded: 0, total: 0 };
const isDownloading = ({ state }: UpdateProgress) =>
  state === 'checking' || state === 'downloading' || state === 'verifying';
const message = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);

/** The native download outlives the dialog. Only its initiating dialog may open the installer automatically. */
export function useUpdateDownload(enabled: boolean) {
  const [progress, setProgress] = useState(idle);
  const [busy, setBusy] = useState(enabled);
  const [error, setError] = useState('');
  const [permissionRequired, setPermissionRequired] = useState(false);
  const session = useRef<{ run: (command: Command) => void; close: () => void } | null>(null);

  useLayoutEffect(() => {
    if (!enabled) return;
    let closed = false;
    let operating = false;
    let installWhenReady = false;
    let actionError = '';
    let timer: number | undefined;
    let revision = 0;
    const visible = () => !closed && document.visibilityState === 'visible';

    // IPC reads cannot be aborted. Invalidate their responses before any command or visibility change.
    function pause() {
      revision++;
      window.clearTimeout(timer);
    }

    async function refresh() {
      if (!visible() || operating) return;
      const request = revision;
      let next: UpdateProgress;
      try {
        next = await readUpdateDownload();
      } catch (cause) {
        if (request !== revision || !visible()) return;
        setError(message(cause));
        setBusy(false);
        timer = window.setTimeout(refresh, 1000);
        return;
      }
      if (request !== revision || !visible()) return;
      setProgress(next);
      setError(next.state === 'error' ? '' : actionError);
      if (next.state === 'ready' && installWhenReady) {
        void run('install');
        return;
      }
      setBusy(false);
      if (!isDownloading(next)) installWhenReady = false;
      // A ready APK may be evicted from the cache while the dialog is open.
      if (isDownloading(next) || next.state === 'ready') {
        timer = window.setTimeout(refresh, next.state === 'ready' ? 2000 : 500);
      }
    }

    async function run(command: Command) {
      if (!visible() || operating) return;
      pause();
      operating = true;
      installWhenReady = false;
      actionError = '';
      setBusy(true);
      setError('');
      try {
        switch (command) {
          case 'start':
            setPermissionRequired(false);
            await startUpdateDownload();
            installWhenReady = true;
            break;
          case 'cancel':
            await cancelUpdateDownload();
            break;
          case 'install': {
            const result = await installUpdate();
            if (!closed) setPermissionRequired(result.status === 'permission_required');
            break;
          }
          case 'settings':
            await openUpdateInstallSettings();
        }
      } catch (cause) {
        actionError = message(cause);
      } finally {
        operating = false;
        void refresh();
      }
    }

    function visibilityChanged() {
      pause();
      setBusy(true);
      void refresh();
    }
    function close() {
      closed = true;
      pause();
      document.removeEventListener('visibilitychange', visibilityChanged);
    }
    session.current = { run, close };
    document.addEventListener('visibilitychange', visibilityChanged);
    visibilityChanged();
    return close;
  }, [enabled]);

  return {
    progress, busy, error, permissionRequired, downloading: isDownloading(progress),
    run: (command: Command) => session.current?.run(command),
    close: () => session.current?.close(),
  };
}
