import { describe, expect, it } from 'vitest';
import { parseReleaseCheckPreferences, RELEASE_RETRY_MS, shouldAutomaticallyCheck } from './releaseCheckPolicy';

const date = (day: number, hour = 12, minute = 0) => new Date(2026, 10, day, hour, minute);
const iso = (day: number, hour = 12, minute = 0) => date(day, hour, minute).toISOString();

describe('automatic software check policy', () => {
  it('never automatically checks Windows, Web or iOS, even if enabled', () => {
    for (const platform of ['windows', 'web', 'ios'] as const) expect(shouldAutomaticallyCheck(platform, { enabled: true }, date(4))).toBe(false);
    expect(shouldAutomaticallyCheck('android', { enabled: false }, date(4))).toBe(false);
    expect(shouldAutomaticallyCheck('android', { enabled: true }, date(4))).toBe(true);
  });
  it('always checks an enabled Android cold start and debounces rapid resumes', () => {
    const recent = { enabled: true, lastSuccessAt: iso(4, 8, 20) };
    const failed = { ...recent, lastAttemptAt: iso(4, 8, 20), error: '网络错误' };
    for (const state of [recent, failed]) {
      expect(shouldAutomaticallyCheck('android', state, date(4, 8, 20), 'launch')).toBe(true);
      expect(shouldAutomaticallyCheck('android', state, date(4, 8, 20), 'resume')).toBe(false);
      expect(shouldAutomaticallyCheck('android', state, date(4, 8, 21), 'resume')).toBe(true);
    }
    expect(shouldAutomaticallyCheck('android', {enabled:false}, date(4), 'launch')).toBe(false);
    expect(shouldAutomaticallyCheck('windows', recent, date(4), 'launch')).toBe(false);
  });
  it('finds later releases the same day, without checking on every resume', () => {
    const state = { enabled:true, lastSuccessAt:iso(4,8,20) };
    expect(shouldAutomaticallyCheck('android', state, date(4,9,19))).toBe(false);
    expect(shouldAutomaticallyCheck('android', state, date(4,9,20))).toBe(true);
    expect(shouldAutomaticallyCheck('android', {enabled:true,lastSuccessAt:iso(4,23,55)},date(5,0))).toBe(false);
  });
  it('retries a failed check after 15 minutes regardless of a previous success', () => {
    const state = { enabled:true, lastAttemptAt:iso(4,23,55), error:'网络错误' };
    expect(shouldAutomaticallyCheck('android',state,date(5,0,9))).toBe(false);
    expect(shouldAutomaticallyCheck('android',state,date(5,0,10))).toBe(true);
    expect(shouldAutomaticallyCheck('android',{...state,lastSuccessAt:iso(4,23,45)},date(5,0,10))).toBe(true);
    expect(RELEASE_RETRY_MS).toBe(900000);
  });
  it('a clock rollback cannot lock checks indefinitely', () => {
    expect(shouldAutomaticallyCheck('android',{enabled:true,lastSuccessAt:iso(5),lastAttemptAt:iso(5)},date(4))).toBe(true);
    expect(shouldAutomaticallyCheck('android',{enabled:true,lastAttemptAt:iso(5),error:'失败'},date(4))).toBe(true);
  });
  it('validates persisted preferences and preserves an explicit opt-out', () => {
    expect(parseReleaseCheckPreferences(null)).toEqual({enabled:true});
    expect(parseReleaseCheckPreferences([])).toEqual({enabled:true});
    const parsed = parseReleaseCheckPreferences({enabled:false,lastSuccessAt:'invalid',lastAttemptAt:iso(4),error:'x'.repeat(600),latest:{version:'bad'}});
    expect(parsed.enabled).toBe(false); expect(parsed.lastSuccessAt).toBeUndefined(); expect(parsed.latest).toBeUndefined();
    expect(parsed.lastAttemptAt).toBe(iso(4)); expect(parsed.error).toHaveLength(500);
  });
  it('revalidates cached official metadata and omits unrecognized assets', () => {
    const latest = { version:'1.5.0', publishedAt:iso(4), notes:'safe text', assets:[{name:'Kezhi-1.5.0-arm64.apk',size:23000000},{name:'arbitrary.txt',size:1}] };
    const parsed = parseReleaseCheckPreferences({enabled:true,latest});
    expect(parsed.latest?.version).toBe('1.5.0'); expect(parsed.latest?.assets).toHaveLength(1);
    expect(parseReleaseCheckPreferences({latest:{...latest,version:'1.5.0-beta'}}).latest).toBeUndefined();
  });
});
