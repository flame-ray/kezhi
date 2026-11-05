import { OFFICIAL_RELEASES_URL, parseRelease, type ReleaseInfo } from './releases';
import type { RuntimePlatform } from '../platform/runtime';

export const RELEASE_CHECK_STORAGE_KEY = 'kezhi.updates.check.v1';
export const RELEASE_RETRY_MS = 60 * 60 * 1000;
export interface ReleaseCheckPreferences {
  enabled: boolean;
  lastSuccessAt?: string;
  lastAttemptAt?: string;
  error?: string;
  latest?: ReleaseInfo;
}
const dateString = (value: unknown): value is string => typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const localDay = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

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

/** Local calendar days; a clock rollback must not disable checks indefinitely. */
export function shouldAutomaticallyCheck(platform: RuntimePlatform, state: ReleaseCheckPreferences, now = new Date()): boolean {
  if (platform !== 'android' || !state.enabled) return false;
  const successful = state.lastSuccessAt ? new Date(state.lastSuccessAt) : undefined;
  if (successful && successful <= now && localDay(successful) === localDay(now)) return false;
  const attempted = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : NaN;
  const elapsed = now.getTime() - attempted;
  // Throttle failed attempts, including when midnight occurs during the cooldown.
  const lastAttemptWasNotSuccessful = !!state.error || !successful || attempted > successful.getTime();
  if (lastAttemptWasNotSuccessful && Number.isFinite(attempted) && elapsed >= 0 && elapsed < RELEASE_RETRY_MS) return false;
  return true;
}
