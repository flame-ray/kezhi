import { OFFICIAL_RELEASES_URL, parseRelease, type ReleaseInfo } from './releases';
import type { RuntimePlatform } from '../platform/runtime';

export const RELEASE_CHECK_STORAGE_KEY = 'kezhi.updates.check.v1';
export const RELEASE_RECHECK_MS = 60 * 60 * 1000;
export const RELEASE_RETRY_MS = 15 * 60 * 1000;
export interface ReleaseCheckPreferences {
  enabled: boolean;
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  error?: string;
  latest?: ReleaseInfo;
}
const dateString = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));

export function parseReleaseCheckPreferences(value: unknown): ReleaseCheckPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { enabled: true };
  const raw = value as Record<string, unknown>;
  let latest: ReleaseInfo | undefined;
  if (raw.latest && typeof raw.latest === 'object') {
    const release = raw.latest as ReleaseInfo;
    try {
      latest = parseRelease({ draft: false, prerelease: false, tag_name: `v${release.version}`, html_url: `${OFFICIAL_RELEASES_URL}/tag/v${release.version}`, published_at: release.publishedAt, body: release.notes, assets: release.assets });
    } catch { /* Invalid local cache is not authoritative update information. */ }
  }
  return {
    enabled: raw.enabled !== false,
    lastSuccessAt: dateString(raw.lastSuccessAt) ? raw.lastSuccessAt : undefined,
    lastAttemptAt: dateString(raw.lastAttemptAt) ? raw.lastAttemptAt : undefined,
    error: typeof raw.error === 'string' ? raw.error.slice(0, 500) : undefined,
    latest,
  };
}

/** Cold starts always check. Debounce rapid task switching separately from the periodic timer. */
export function shouldAutomaticallyCheck(platform: RuntimePlatform, state: ReleaseCheckPreferences, now = new Date(), trigger: 'launch' | 'resume' | 'timer' = 'timer'): boolean {
  if (platform !== 'android' || !state.enabled) return false;
  if (trigger === 'launch') return true;
  const success = Date.parse(state.lastSuccessAt ?? '');
  const attempt = Date.parse(state.lastAttemptAt ?? '');
  const failed = Number.isFinite(attempt) && (state.error || !Number.isFinite(success) || attempt > success);
  const elapsed = now.getTime() - (failed ? attempt : success);
  const delay = trigger === 'resume' ? 60_000 : failed ? RELEASE_RETRY_MS : RELEASE_RECHECK_MS;
  return !Number.isFinite(elapsed) || elapsed < 0 || elapsed >= delay;
}
