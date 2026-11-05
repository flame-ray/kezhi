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
  it('checks successfully only once each local calendar day', () => {
    expect(shouldAutomaticallyCheck('android', { enabled:true, lastSuccessAt:iso(4,0) },date(4,23,59))).toBe(false);
    expect(shouldAutomaticallyCheck('android', { enabled:true, lastSuccessAt:iso(4,23,55), lastAttemptAt:iso(4,23,55) },date(5,0))).toBe(true);
  });
  it('cools down failed attempts for one hour, including across midnight', () => {
    const state = { enabled:true, lastAttemptAt:iso(4,23,45), error:'网络错误' };
    expect(shouldAutomaticallyCheck('android',state,date(5,0,44))).toBe(false);
    expect(shouldAutomaticallyCheck('android',state,date(5,0,45))).toBe(true);
    expect(shouldAutomaticallyCheck('android',{...state,lastSuccessAt:iso(3)},date(5,0,44))).toBe(false);
    expect(RELEASE_RETRY_MS).toBe(3600000);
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
