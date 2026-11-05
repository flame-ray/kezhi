import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke }));
vi.mock('../platform/runtime', () => ({ isTauriRuntime: () => true }));
const empty = { version: 1 as const, groups: [], activities: [] };

describe('versioned native group persistence', () => {
  beforeEach(() => { vi.resetModules(); invoke.mockReset(); });
  it('loads state and revision atomically and includes the expected revision on save', async () => {
    const store = await import('./groupStore');
    invoke.mockResolvedValueOnce({ state: empty, revision: 7 }).mockResolvedValueOnce(8).mockResolvedValueOnce(9);
    expect(await store.loadGroups()).toEqual(empty);
    await store.saveGroups(empty);
    expect(invoke).toHaveBeenLastCalledWith('save_group_schedules', { state: empty, expectedRevision: 7 });
    await store.saveGroups(empty);
    expect(invoke).toHaveBeenLastCalledWith('save_group_schedules', { state: empty, expectedRevision: 8 });
  });
  it('a conflicting save does not silently overwrite or advance the revision', async () => {
    const store = await import('./groupStore');
    invoke.mockResolvedValueOnce({ state: empty, revision: 3 }).mockRejectedValueOnce('GROUP_REVISION_CONFLICT');
    await store.loadGroups();
    await expect(store.saveGroups(empty)).rejects.toBe('GROUP_REVISION_CONFLICT');
    invoke.mockResolvedValueOnce({ state: empty, revision: 4 }).mockResolvedValueOnce(5);
    await store.loadGroups(); await store.saveGroups(empty);
    expect(invoke).toHaveBeenLastCalledWith('save_group_schedules', { state: empty, expectedRevision: 4 });
  });
  it('invalid background data is not returned as an empty group or accepted as a new revision', async () => {
    const store = await import('./groupStore');
    invoke.mockResolvedValueOnce({ state: empty, revision: 6 }).mockResolvedValueOnce({ state: { groups: 'broken' }, revision: 7 });
    await store.loadGroups();
    await expect(store.loadGroups()).rejects.toThrow();
    invoke.mockResolvedValueOnce(7);
    await store.saveGroups(empty);
    expect(invoke).toHaveBeenLastCalledWith('save_group_schedules', { state: empty, expectedRevision: 6 });
  });
  it('a missing initial row is empty but does not reset an existing revision', async () => {
    const store = await import('./groupStore');
    invoke.mockResolvedValueOnce({ state: null, revision: 9 }).mockResolvedValueOnce(10);
    expect(await store.loadGroups()).toEqual(empty);
    await store.saveGroups(empty);
    expect(invoke).toHaveBeenLastCalledWith('save_group_schedules', { state: empty, expectedRevision: 9 });
  });
});
