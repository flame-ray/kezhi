import { useMemo, useSyncExternalStore } from "react";

const MINUTE_MS = 60_000;
const listeners = new Set<() => void>();
let timer: number | undefined;

function currentMinute() {
  return Math.floor(Date.now() / MINUTE_MS);
}

function schedule() {
  window.clearTimeout(timer);
  if (!document.hidden) {
    // Recalculate after every wakeup so a delayed callback never shifts later ticks.
    timer = window.setTimeout(refresh, MINUTE_MS - (Date.now() % MINUTE_MS));
  }
}

function refresh() {
  schedule();
  if (!document.hidden) listeners.forEach(listener => listener());
}

export function subscribeMinuteClock(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    schedule();
  }

  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    }
  };
}

/** The page and any open dialogs share one timer while the document is visible. */
export function useMinuteClock(): Date {
  const minute = useSyncExternalStore(subscribeMinuteClock, currentMinute, currentMinute);
  return useMemo(() => new Date(minute * MINUTE_MS), [minute]);
}
