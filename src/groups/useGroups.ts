import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { fetchSchoolSchedule, getSchoolLoginStatus } from '../platform/tauriBridge';
import { getRuntimeCapabilities, isTauriRuntime } from '../platform/runtime';
import { emptyGroups, type GroupState, type MemberSchedule } from './groupSchedules';
import { loadGroups, saveGroups } from './groupStore';
import { applyMemberPayload, memberCheckDue } from './memberSync';

export function useGroups(allowAutoCheck = true) {
  const [state, setState] = useState<GroupState>(emptyGroups);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState<string>();
  const [notice, setNotice] = useState<{ id: string; text: string }>();
  const [backgroundError, setBackgroundError] = useState('');
  const android = getRuntimeCapabilities().platform === 'android';
  const current = useRef(state), loaded = useRef(false), mounted = useRef(true);
  const queue = useRef(Promise.resolve()), checking = useRef(false);
  const refresh = useCallback(async () => {
    const work = queue.current.then(async () => {
      const data = await loadGroups();
      if (JSON.stringify(data) !== JSON.stringify(current.current)) {
        current.current = data;
        if (mounted.current) setState(data);
      }
    });
    queue.current = work.catch(() => undefined);
    return work;
  }, []);
  useEffect(() => {
    mounted.current = true;
    loadGroups().then(data => { if (mounted.current) { current.current = data; loaded.current = true; setState(data); setReady(true); } })
      .catch(() => { if (mounted.current) setError('多人课表读取失败，未覆盖原数据。请重新打开应用或保留数据后排查。'); });
    return () => { mounted.current = false; };
  }, []);
  const change = useCallback((update: (value: GroupState) => GroupState): Promise<void> => {
    const work = queue.current.then(async () => {
      if (!loaded.current) throw new Error('多人课表尚未读取成功');
      let next: GroupState;
      try { next = await saveGroups(update(current.current)); }
      catch (error) {
        if (String(error).includes('GROUP_REVISION_CONFLICT')) {
          const fresh = await loadGroups();
          current.current = fresh;
          if (mounted.current) setState(fresh);
          throw new Error('后台已更新课表，已载入最新数据。请核对后重新操作，本次编辑未覆盖后台结果。');
        }
        throw error;
      }
      current.current = next;
      if (mounted.current) { setState(next); setError(''); }
    });
    queue.current = work.catch(() => undefined);
    return work;
  }, []);
  const checkMember = useCallback(async (member: MemberSchedule): Promise<void> => {
    if (checking.current) throw new Error('正在检查另一位成员，请稍后');
    if (!member.binding || member.binding.schoolId !== 'ndnu') throw new Error('该网站暂未提供已适配的自动检查接口，请通过登录导入更新');
    if (!member.snapshot.academicYear || !member.snapshot.semester) throw new Error('请先补全学年与学期');
    if (!isTauriRuntime()) throw new Error('教务检查需要 Android 或 Windows 原生版');
    checking.current = true; setSyncing(member.id);
    if (android) {
      try {
        await invoke('check_member_sync', { memberId: member.id });
        await refresh();
        const updated = current.current.groups.flatMap(g => g.members).find(m => m.id === member.id);
        if (mounted.current) setNotice({ id: crypto.randomUUID(), text: `${member.name}：${updated?.syncMessage ?? '检查结束，请查看成员状态'}` });
      } finally { checking.current = false; if (mounted.current) setSyncing(undefined); }
      return;
    }
    let result: MemberSchedule;
    try {
      const status = await getSchoolLoginStatus(member.binding);
      if (!status.authenticated) throw new Error('会话失效');
      const payload = await fetchSchoolSchedule({ ...member.binding, academicYear: member.snapshot.academicYear, semester: member.snapshot.semester });
      result = applyMemberPayload(member, payload.rows);
    } catch {
      result = { ...member, checkedAt: new Date().toISOString(), syncMessage: '未能取得有效课表：请检查网络，或重新登录此成员账号。旧课表未改动。' };
    }
    try {
      let applied = false;
      await change(value => ({ ...value, groups: value.groups.map(g => ({ ...g, members: g.members.map(m => {
        // Do not resurrect removed members or overwrite edits made while a request was in flight.
        if (m.id !== member.id || JSON.stringify(m) !== JSON.stringify(member)) return m;
        applied = true;
        return result;
      }) })) }));
      if (mounted.current && applied && result.syncMessage !== '检查成功，课表无变化') {
        setNotice({ id: crypto.randomUUID(), text: `多人课表 · ${member.name}：${result.successAt === result.checkedAt ? '发现变化，已更新，可在成员管理撤销' : '检查未完成，请到成员管理查看；旧课表已保留'}` });
      }
    } finally { checking.current = false; if (mounted.current) setSyncing(undefined); }
  }, [change, android, refresh]);
  useEffect(() => {
    if (!ready || !android) return;
    let active = true;
    invoke('configure_member_sync').then(() => { if (active) setBackgroundError(''); })
      .catch(() => { if (active) setBackgroundError('每日后台任务未能注册，请重新打开应用重试；仍可手动检查。'); });
    return () => { active = false; };
  }, [ready, state, android]);
  useEffect(() => {
    if (!ready || !android || !allowAutoCheck) return;
    const resume = () => { if (document.visibilityState === 'visible') void refresh().catch(() => undefined); };
    resume();
    const timer = window.setInterval(resume, 15_000);
    document.addEventListener('visibilitychange', resume);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', resume); };
  }, [ready, android, allowAutoCheck, refresh]);
  useEffect(() => {
    if (!ready || !allowAutoCheck || !isTauriRuntime() || android) return;
    let cancelled = false;
    const tick = async () => {
      if (cancelled || document.visibilityState !== 'visible' || checking.current) return;
      for (const member of current.current.groups.flatMap(g => g.members)) {
        if (cancelled || document.visibilityState !== 'visible') break;
        if (memberCheckDue(member)) {
          try { await checkMember(member); } catch { /* A manual request or persistence failure is retried later. */ }
        }
      }
    };
    const timer = window.setInterval(() => void tick(), 60_000);
    const initial = window.setTimeout(() => void tick(), 5000);
    const resume = () => { void tick(); };
    document.addEventListener('visibilitychange', resume);
    return () => { cancelled = true; clearInterval(timer); clearTimeout(initial); document.removeEventListener('visibilitychange', resume); };
  }, [ready, checkMember, allowAutoCheck, android]);
  return { state, ready, error, backgroundError, syncing, notice, change, checkMember };
}
