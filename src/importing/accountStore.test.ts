import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalAccountProfile } from '../domain/account';
import { resolveSchoolLoginUrl } from './schoolCatalog';

const bridge = vi.hoisted(() => ({ isTauriRuntime: vi.fn(), loadStoredAccounts: vi.fn(), saveStoredAccount: vi.fn() }));
vi.mock('../platform/tauriBridge', () => bridge);
import { createLocalAccount, loadLocalAccounts, updateLocalAccount } from './accountStore';

const key = 'kezhi.local-accounts.v1';
const saved: LocalAccountProfile = {
  id: 'account-one', schoolId: 'custom-jw-example-edu-cn', loginName: 'synthetic-student',
  label: '我的教务账号', createdAt: '2026-11-06T00:00:00.000Z',
  loginUrl: 'https://jw.example.edu.cn/login', scheduleUrl: 'https://jw.example.edu.cn/student/timetable?term=1',
};
let storage: Map<string, string>;

describe('saved account connection', () => {
  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal('localStorage', { getItem: (name: string) => storage.get(name) ?? null, setItem: (name: string, value: string) => storage.set(name, value) });
    bridge.isTauriRuntime.mockReturnValue(false);
    bridge.loadStoredAccounts.mockReset().mockResolvedValue([]);
    bridge.saveStoredAccount.mockReset().mockResolvedValue(undefined);
  });

  it('persists the chosen website and timetable page across a fresh store read', async () => {
    const created = await createLocalAccount(saved.schoolId, saved.loginName, saved.label, saved);
    expect(created.loginUrl).toBe(saved.loginUrl);
    expect(created.scheduleUrl).toBe(saved.scheduleUrl);
    expect(await loadLocalAccounts()).toEqual([created]);
    expect(created.id).not.toBe(saved.id);
  });

  it('updates the existing account without duplicating it or changing its vault identity', async () => {
    storage.set(key, JSON.stringify([saved]));
    const updated = await updateLocalAccount({ ...saved, label: '新备注', scheduleUrl: 'https://jw.example.edu.cn/student/timetable?term=2' });
    expect(updated.id).toBe(saved.id);
    expect(updated.createdAt).toBe(saved.createdAt);
    expect(await loadLocalAccounts()).toEqual([updated]);
  });

  it('does not infer a website for a legacy account, and retains the original ID when connected later', async () => {
    const { loginUrl: _login, scheduleUrl: _page, ...legacy } = saved;
    storage.set(key, JSON.stringify([legacy]));
    expect(await loadLocalAccounts()).toEqual([legacy]);
    await updateLocalAccount({ ...legacy, loginUrl: saved.loginUrl });
    expect(await loadLocalAccounts()).toEqual([{ ...legacy, loginUrl: saved.loginUrl }]);
  });

  it('rejects malformed or cross-school URLs before replacing the stored account', async () => {
    storage.set(key, JSON.stringify([saved]));
    for (const replacement of [
      { loginUrl: 'http://jw.example.edu.cn/login' },
      { loginUrl: 'https://username:password@jw.example.edu.cn/login' },
      { loginUrl: 'https://other.example.edu.cn/login' },
      { scheduleUrl: 'https://other.example.edu.cn/student/timetable' },
      { scheduleUrl: 'https://jw.example.edu.cn:8443/student/timetable' },
      { loginUrl: undefined, scheduleUrl: saved.scheduleUrl },
    ]) await expect(updateLocalAccount({ ...saved, ...replacement })).rejects.toThrow();
    expect(await loadLocalAccounts()).toEqual([saved]);
  });

  it('keeps damaged URL records visible without authorizing their unsafe connection', async () => {
    storage.set(key, JSON.stringify([{ ...saved, loginUrl: 'https://foreign.example.edu.cn/login' }]));
    const accounts = await loadLocalAccounts();
    expect(accounts[0].id).toBe(saved.id);
    expect(accounts[0].loginUrl).toBeUndefined();
    expect(accounts[0].scheduleUrl).toBeUndefined();
  });

  it('serializes only public profile fields, never a password supplied by an untyped caller', async () => {
    await updateLocalAccount({ ...saved, password: 'fake-test-only-secret' } as LocalAccountProfile);
    expect(storage.get(key)).not.toContain('fake-test-only-secret');
    bridge.isTauriRuntime.mockReturnValue(true);
    await updateLocalAccount({ ...saved, password: 'fake-test-only-secret' } as LocalAccountProfile);
    expect(bridge.saveStoredAccount).toHaveBeenLastCalledWith(saved);
  });

  it('writes the URLs through the native store and reloads them without localStorage shadowing', async () => {
    bridge.isTauriRuntime.mockReturnValue(true);
    bridge.loadStoredAccounts.mockResolvedValue([saved]);
    await updateLocalAccount(saved);
    expect(bridge.saveStoredAccount).toHaveBeenLastCalledWith(saved);
    expect(storage.has(key)).toBe(false);
    expect(await loadLocalAccounts()).toEqual([saved]);
  });

  it('migrates legacy browser records to native storage with the connection intact', async () => {
    storage.set(key, JSON.stringify([saved]));
    bridge.isTauriRuntime.mockReturnValue(true);
    expect(await loadLocalAccounts()).toEqual([saved]);
    expect(bridge.saveStoredAccount).toHaveBeenCalledWith(saved);
  });

  it('preserves the stable hashed school identity for long hostnames', async () => {
    const loginUrl = `https://${'a'.repeat(55)}.example.edu.cn/login`;
    const school = resolveSchoolLoginUrl(loginUrl)!;
    const created = await createLocalAccount(school.id, 'synthetic', '长域名账号', { loginUrl });
    expect(created.schoolId.length).toBeLessThanOrEqual(64);
    expect((await loadLocalAccounts())[0].loginUrl).toBe(loginUrl);
  });
});
