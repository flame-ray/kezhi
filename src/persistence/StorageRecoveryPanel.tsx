import { useState } from 'react';

export function StorageRecoveryPanel({ issue, busy, canRecover, retry, recover }: {
  issue: string; busy: boolean; canRecover: boolean; retry: () => Promise<void>; recover: () => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  return <div className="storage-notice" role="alert">
    <span>{issue}</span>
    <button className="soft-button" disabled={busy} onClick={() => void retry()}>重新读取本地课表</button>
    {canRecover && !confirming && <button className="soft-button" disabled={busy} onClick={() => setConfirming(true)}>从数据库恢复…</button>}
    {canRecover && confirming && <div style={{ flex: '1 1 100%' }}>
      <p>将先把损坏的恢复副本完整备份到本机，再使用数据库中的课表。损坏副本中尚未写入数据库的修改可能不会出现在恢复后的课表中。</p>
      <button className="soft-button" disabled={busy} onClick={() => setConfirming(false)}>取消</button>{' '}
      <button className="primary-button" disabled={busy} onClick={() => void recover()}>{busy ? '正在恢复…' : '确认备份并恢复'}</button>
    </div>}
  </div>;
}
