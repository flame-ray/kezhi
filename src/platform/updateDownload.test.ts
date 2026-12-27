import { describe, expect, it } from 'vitest';
import { parseUpdateProgress } from './updateDownload';

describe('update progress validation', () => {
  it('reads download and verification states safely', () => {
    expect(parseUpdateProgress({ state: 'downloading', downloaded: 125, total: 250, version: '2.1.0' })).toMatchObject({ downloaded: 125, total: 250 });
    expect(parseUpdateProgress({ state: 'verifying', downloaded: -1, total: NaN })).toMatchObject({ downloaded: 0, total: 0 });
  });
  it('rejects invalid native state', () => {
    expect(() => parseUpdateProgress({ state: 'success' })).toThrow();
    expect(() => parseUpdateProgress(null)).toThrow();
  });
});
