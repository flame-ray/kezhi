import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useUpdateReminders } from './useUpdateReminders';
import { version } from '../../package.json';
import { getRuntimeCapabilities } from '../platform/runtime';
import { checkRelease } from '../platform/updates';
import { isNewerVersion, type ReleaseInfo } from './releases';
import { parseReleaseCheckPreferences, RELEASE_CHECK_STORAGE_KEY, shouldAutomaticallyCheck, type ReleaseCheckPreferences } from './releaseCheckPolicy';

export interface ReleaseCheckState {
  available: boolean;
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  checking: boolean;
  lastCheckedAt?: string;
  error?: string;
  newRelease?: ReleaseInfo;
  reminders?: ReturnType<typeof useUpdateReminders>;
  checkNow: (signal?: AbortSignal) => Promise<ReleaseInfo>;
}
function loadPreferences(): ReleaseCheckPreferences {
  try {
    const raw = localStorage.getItem(RELEASE_CHECK_STORAGE_KEY);
    return parseReleaseCheckPreferences(raw && raw.length < 100000 ? JSON.parse(raw) : undefined);
  } catch { return { enabled: true }; }
}
function abortError() { return new DOMException('检查已取消', 'AbortError'); }

/** Metadata only. Never downloads, installs, prompts for permissions, or runs in background. */
export function useReleaseCheck(openDetails?: () => void): ReleaseCheckState {
  const { platform } = getRuntimeCapabilities();
  const available = platform === 'android';
  const [preferences, setPreferences] = useState(loadPreferences);
  const preferencesRef = useRef(preferences);
  const [checking, setChecking] = useState(false);
  const [storageError, setStorageError] = useState<string>();
  const active = useRef<{ controller: AbortController; automatic: boolean } | undefined>(undefined);
  const mounted = useRef(true);
  const save = useCallback((update: (previous: ReleaseCheckPreferences) => ReleaseCheckPreferences) => {
    const next = update(preferencesRef.current);
    preferencesRef.current = next;
    setPreferences(next);
    try { localStorage.setItem(RELEASE_CHECK_STORAGE_KEY, JSON.stringify(next)); setStorageError(undefined); }
    catch { setStorageError('更新偏好未能保存，重启后可能恢复原设置，请检查本机存储空间。'); }
  }, []);

  const reminders = useUpdateReminders(available, (release, opened) => {
    if (!isNewerVersion(release.version, version)) return;
    const current = preferencesRef.current.latest;
    if (!current || isNewerVersion(release.version, current.version)) {
      save(old => ({ ...old, latest: release }));
    }
    if (opened) openDetails?.();
  });

  const run = useCallback(async (automatic: boolean, signal?: AbortSignal): Promise<ReleaseInfo> => {
    if (signal?.aborted) throw abortError();
    active.current?.controller.abort();
    const controller = new AbortController();
    const request = { controller, automatic };
    active.current = request;
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    setChecking(true);
    try {
      const release = await checkRelease(controller.signal);
      if (!mounted.current || controller.signal.aborted || active.current !== request) throw abortError();
      const checkedAt = new Date().toISOString();
      save(old => ({ ...old, lastAttemptAt: checkedAt, lastSuccessAt: checkedAt, latest: release, error: undefined }));
      return release;
    } catch (cause) {
      if (mounted.current && !controller.signal.aborted && active.current === request) {
        const error = cause instanceof Error ? cause.name === 'AbortError' ? '连接超时，请稍后重试' : cause.message : String(cause);
        save(old => ({ ...old, lastAttemptAt: new Date().toISOString(), error: error.slice(0, 500) }));
      }
      throw cause;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (active.current === request) { active.current = undefined; if (mounted.current) setChecking(false); }
    }
  }, [save]);
  const checkNow = useCallback((signal?: AbortSignal) => run(false, signal), [run]);
  const setEnabled = useCallback((enabled: boolean) => {
    if (!available) return;
    if (!enabled && active.current?.automatic) active.current.controller.abort();
    save(old => ({ ...old, enabled }));
  }, [available, save]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; active.current?.controller.abort(); };
  }, []);
  useEffect(() => {
    if (!available || !preferences.enabled) return;
    let starting = true;
    const check = (trigger: 'resume' | 'timer') => {
      if (document.visibilityState !== 'visible' || (active.current && !active.current.controller.signal.aborted)) return;
      if (!shouldAutomaticallyCheck(platform, preferencesRef.current, new Date(), starting ? 'launch' : trigger)) return;
      starting = false;
      void run(true).catch(() => undefined);
    };
    const visibility = () => {
      if (document.visibilityState === 'visible') check('resume');
      else if (active.current?.automatic) {
        active.current.controller.abort();
        starting = true; // Retry interrupted requests when the app is visible again.
      }
    };
    const initial = window.setTimeout(() => check('resume'), 0);
    const interval = window.setInterval(() => check('timer'), 15 * 60 * 1000);
    document.addEventListener('visibilitychange', visibility);
    return () => { window.clearTimeout(initial); window.clearInterval(interval); document.removeEventListener('visibilitychange', visibility); if (active.current?.automatic) active.current.controller.abort(); };
  }, [available, platform, preferences.enabled, run]);

  const newRelease = useMemo(() => preferences.latest && isNewerVersion(preferences.latest.version, version) ? preferences.latest : undefined, [preferences.latest]);
  return { available, reminders, enabled: available && preferences.enabled, setEnabled, checking, lastCheckedAt: preferences.lastSuccessAt, error: storageError ?? preferences.error, newRelease, checkNow };
}
