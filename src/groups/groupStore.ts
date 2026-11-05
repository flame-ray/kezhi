import { invoke } from '@tauri-apps/api/core';
import { isTauriRuntime } from '../platform/runtime';
import { emptyGroups, parseGroupState, type GroupState } from './groupSchedules';

const KEY = 'kezhi.group-schedules.v1';
let revision = 0;
export async function loadGroups(): Promise<GroupState> {
  const envelope = isTauriRuntime() ? await invoke<{ state: unknown; revision: number }>('load_group_schedules') : null;
  const raw = envelope ? envelope.state : JSON.parse(localStorage.getItem(KEY) ?? 'null');
  const state = raw === null ? emptyGroups() : parseGroupState(raw);
  if (envelope) revision = envelope.revision;
  return state;
}
export async function saveGroups(value: GroupState): Promise<GroupState> {
  const state = parseGroupState(value);
  const payload = JSON.stringify(state);
  if (new TextEncoder().encode(payload).length > 16 * 1024 * 1024) throw new Error('多人课表超过 16 MB，请减少成员');
  if (isTauriRuntime()) revision = await invoke<number>('save_group_schedules', { state, expectedRevision: revision });
  else localStorage.setItem(KEY, payload);
  return state;
}
