import { useEffect, useState } from 'react';
import type { ScheduleSnapshot } from '../domain/schedule';
import { loadSavedConnection, type SavedSchoolConnection } from '../sync/savedConnection';
import { getLoginCredentialStatus } from '../platform/tauriBridge';
import { isTauriRuntime } from '../platform/runtime';

export function SchoolConnectionCard({ snapshot, busy, onManage }: { snapshot: ScheduleSnapshot; busy: boolean; onManage: () => void }) {
  const [connection, setConnection] = useState<SavedSchoolConnection>();
  const [credential, setCredential] = useState<string>('正在检查本机连接…');
  useEffect(() => {
    let cancelled = false;
    setConnection(undefined);
    setCredential('正在检查本机连接…');
    void (async () => {
      try {
        const next = await loadSavedConnection(snapshot);
        if (cancelled) return;
        setConnection(next);
        const saved = isTauriRuntime() && (await getLoginCredentialStatus({schoolId:next.account.schoolId,accountId:next.account.id})).saved;
        if (!cancelled) setCredential(saved ? '密码已在本机安全保存 · 登录过期时自动尝试重登' : '尚未保存密码 · 当前会话失效后需补充一次');
      } catch (error) { if (!cancelled) { setConnection(undefined); setCredential(error instanceof Error ? error.message : String(error)); } }
    })();
    return () => { cancelled = true; };
  }, [snapshot.schoolId, snapshot.accountId]);
  return <section className="assignment-card school-connection-card" aria-label="已保存的学校连接">
    <h3>学校连接</h3>
    {connection && <><strong>{connection.account.label || connection.account.loginName}</strong><p style={{overflowWrap:'anywhere'}}>{connection.loginUrl}</p>{connection.scheduleUrl && <small>已记住课表页面</small>}</>}
    <p className="life-note" role="status">{credential}</p>
    <button className="soft-button" disabled={busy} onClick={onManage}>管理学校连接</button>
  </section>;
}
