import { invoke } from '@tauri-apps/api/core';

export type UpdatePhase = 'idle' | 'checking' | 'downloading' | 'verifying' | 'ready' | 'cancelled' | 'error';
export interface UpdateProgress { state: UpdatePhase; downloaded: number; total: number; version?: string; error?: string }
const phases: UpdatePhase[] = ['idle', 'checking', 'downloading', 'verifying', 'ready', 'cancelled', 'error'];
export function parseUpdateProgress(value: unknown): UpdateProgress {
  if (!value || typeof value !== 'object') throw new Error('无法读取更新状态');
  const entry = value as Record<string, unknown>;
  if (!phases.includes(entry.state as UpdatePhase)) throw new Error('更新状态无效');
  const size = (input: unknown) => typeof input === 'number' && Number.isFinite(input) && input >= 0 ? input : 0;
  return { state: entry.state as UpdatePhase, downloaded: size(entry.downloaded), total: size(entry.total), version: typeof entry.version === 'string' ? entry.version : undefined, error: typeof entry.error === 'string' ? entry.error : undefined };
}
export const readUpdateDownload = async () => parseUpdateProgress(await invoke('read_app_update'));
export const startUpdateDownload = () => invoke<void>('start_app_update');
export const cancelUpdateDownload = () => invoke<void>('cancel_app_update');
export const openUpdateInstallSettings = () => invoke<void>('open_update_install_settings');
export const installUpdate = () => invoke<{status: 'permission_required' | 'installer_opened'}>('install_app_update');
