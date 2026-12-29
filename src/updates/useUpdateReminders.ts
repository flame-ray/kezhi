import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ensureNotificationPermission } from '../platform/notifications';
import { parseRelease, type ReleaseInfo } from './releases';

interface BackgroundStatus {
  enabled: boolean;
  permitted: boolean;
  latest?: unknown;
  opened?: boolean;
}

export function useUpdateReminders(available: boolean, onRelease: (release: ReleaseInfo, opened: boolean) => void) {
  const [enabled, setEnabled] = useState(false);
  const [permitted, setPermitted] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const receive = useRef(onRelease);
  receive.current = onRelease;
  const changing = useRef(false);
  const serial = useRef(0);

  const update = useCallback(async (action: 'status' | 'enable' | 'disable') => {
    if (!available || changing.current) return;
    const id = ++serial.current;
    const manual = action !== 'status';
    if (manual) { changing.current = true; setBusy(true); }
    try {
      if (action === 'enable' && !await ensureNotificationPermission())
        throw new Error('请在系统设置中允许课织发送通知，再开启后台提醒。');
      const result = await invoke<BackgroundStatus>('update_reminders', { action });
      if (id !== serial.current) return;
      setEnabled(result.enabled);
      setPermitted(result.permitted);
      setError('');
      if (result.latest) receive.current(parseRelease(result.latest), result.opened === true);
    } catch (cause) {
      if (id === serial.current) setError(manual ? (cause instanceof Error ? cause.message : String(cause)) : '暂时无法读取通知设置');
    } finally {
      if (manual) { changing.current = false; setBusy(false); }
    }
  }, [available]);

  useEffect(() => {
    if (!available) return;
    const check = () => {
      if (document.visibilityState === 'visible') void update('status');
    };
    // Coalesce startup and resume events so a notification tap is consumed only once.
    let timer: number;
    const queue = () => { window.clearTimeout(timer); timer = window.setTimeout(check, 60); };
    queue();
    document.addEventListener('visibilitychange', queue);
    window.addEventListener('kezhi-update-open', queue);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', queue);
      window.removeEventListener('kezhi-update-open', queue);
    };
  }, [available, update]);

  return { enabled, permitted, busy, error, toggle: (value: boolean) => void update(value ? 'enable' : 'disable') };
}
