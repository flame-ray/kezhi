import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ScheduleSnapshot } from '../domain/schedule';
import type { SnapshotUpdate } from '../persistence/snapshotPersistence';
import { getRuntimeCapabilities } from '../platform/runtime';
import { fetchSchoolExams, readExamsInBrowser } from '../platform/tauriBridge';
import { DailySchoolCheck } from '../sync/dailySchoolCheck';
import { connectionKey, loadSavedConnection } from '../sync/savedConnection';
import { examScope, parseSchoolExams, reconcileSchoolExams, schoolExamUrl, type SchoolTerm } from './schoolExams';
import { readExamSettings, recordExamCheck, saveExamUrl, setExamPreference } from './examSyncSettings';

function boundTerm({ schoolId, accountId, academicYear, semester }: ScheduleSnapshot) {
  return schoolId && accountId && academicYear && semester ? { schoolId, accountId, academicYear, semester } : undefined;
}

type Trigger = 'manual' | 'browser' | 'import' | 'daily';

export function useSchoolExams({ snapshotRef, setSnapshot, ready, blocked, autoScheduleRefresh, today, onConnect, notify }: {
  snapshotRef: RefObject<ScheduleSnapshot>;
  setSnapshot: (update: SnapshotUpdate<ScheduleSnapshot>) => void;
  ready: boolean; blocked: boolean; autoScheduleRefresh: boolean; today: Date;
  onConnect: () => void; notify: (text: string) => void;
}) {
  const term = boundTerm(snapshotRef.current);
  const scope = term ? examScope(term) : '';
  const available = getRuntimeCapabilities().platform === 'android';
  const [revision, setRevision] = useState(0);
  // Migrate the old inherited preference only once. Subsequent timetable switches are independent.
  const { enabled, url, lastCheck } = useMemo(() => readExamSettings(scope, autoScheduleRefresh), [scope, revision]);
  const [pendingImport, setPendingImport] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [daily] = useState(() => new DailySchoolCheck(() => localStorage));
  useEffect(() => {
    setStatus('');
    if (!available || !ready || !scope) return;
    try { setExamPreference(scope, enabled); }
    catch { setStatus('无法保存考试同步设置，请检查本机存储空间'); }
  }, [scope, ready, available]);

  function current() {
    const active = boundTerm(snapshotRef.current);
    return mounted.current && !!active && examScope(active) === scope;
  }

  function configure(key: string, value: boolean, imported: boolean) {
    if (!available || !key) return;
    try {
      setExamPreference(key, value);
      setPendingImport(imported && value ? key : '');
      setRevision(n => n + 1);
    } catch { notify('考试自动同步设置未保存，请在考试中心重试'); }
  }

  async function sync(trigger: Trigger, input = url) {
    if (!available || !ready || blocked || inFlight.current) return;
    const browser = trigger === 'browser';
    const manual = trigger === 'manual' || browser;
    if (!term) { if (manual) onConnect(); return; }
    if (!current() || (!manual && (!enabled || document.visibilityState !== 'visible'))) return;
    if (trigger === 'daily' && !daily.begin('exam:' + scope)) return;
    inFlight.current = true;
    setBusy(true);
    setPendingImport('');
    let requested = false;
    try {
      const connection = await loadSavedConnection(term);
      if (!current()) return;
      const target = browser ? undefined : schoolExamUrl(input, connection.loginUrl);
      if (trigger === 'manual' && target !== undefined && target !== url) {
        saveExamUrl(scope, target);
        setRevision(n => n + 1);
      }
      // A confirmed import is a user action. It can retry a failed daily check after a fresh login.
      if (trigger !== 'daily') daily.begin('exam:' + scope, { manual: true });
      setStatus(browser ? '在教务页点「考试」，看到列表后点「读取当前考试页」。' : '正在读取学校考试安排…');
      const original = snapshotRef.current.exams;
      requested = true;
      const page = browser
        ? await readExamsInBrowser(term, connection.loginUrl, current)
        : await fetchSchoolExams(term, target || undefined);
      if (!current()) return;
      if (!page) { setStatus('已关闭教务页，原记录未修改'); return; }
      const connectionAfter = await loadSavedConnection(term);
      if (!current()) return;
      if (connectionKey(connectionAfter) !== connectionKey(connection)) throw new Error('学校连接已改变，请重新同步');
      const parsed = parseSchoolExams(page, term, connection.loginUrl);
      if (JSON.stringify(original) !== JSON.stringify(snapshotRef.current.exams))
        throw new Error('本地考试刚刚有修改，请重新同步');
      const merged = reconcileSchoolExams(original ?? [], parsed.exams);
      const { added, updated, protectedCount } = merged;
      if (added || updated) {
        setSnapshot(previous => {
          const bound = boundTerm(previous);
          if (!bound || examScope(bound) !== scope || JSON.stringify(previous.exams) !== JSON.stringify(original)) return previous;
          return { ...previous, exams: merged.exams };
        });
      }
      const summary = page.state === 'empty' ? '学校暂未公布考试，原记录已保留'
        : added || updated ? '新增 ' + added + ' 场，更新 ' + updated + ' 场' : '已核对 ' + parsed.exams.length + ' 场考试';
      const message = [summary, parsed.skipped ? parsed.skipped + ' 条未导入，请核对学期和时间' : '',
        protectedCount ? '保留 ' + protectedCount + ' 条本地记录' : ''].filter(Boolean).join(' · ');
      recordExamCheck(scope, message);
      setStatus(message);
      if (added || updated || trigger === 'import') notify('教务考试 · ' + summary);
    } catch (error) {
      if (!current()) return;
      if (requested) recordExamCheck(scope, '未完成，已有考试已保留');
      setStatus((error instanceof Error ? error.message : String(error)).slice(0, 180));
      if (trigger === 'import') notify('考试未能同步，课表不受影响。可在考试中心重试');
    } finally {
      inFlight.current = false;
      setBusy(false);
      setRevision(n => n + 1);
    }
  }

  useEffect(() => {
    if (pendingImport && scope !== pendingImport) { setPendingImport(''); return; }
    if (!available || !scope || !enabled || !ready || blocked || busy) return;
    let timer: number;
    const queue = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      // After the wizard closes reuse the confirmed portal. Otherwise let the timetable check go first.
      timer = window.setTimeout(() => void sync(pendingImport ? 'import' : 'daily'), pendingImport ? 450 : 5000);
    };
    queue();
    document.addEventListener('visibilitychange', queue);
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', queue); };
  }, [available, scope, enabled, ready, blocked, busy, today, url, pendingImport]);

  return {
    available, scope, enabled, blocked, busy, status, url, lastCheck,
    toggle: (value: boolean) => configure(scope, value, false),
    afterImport: (imported: SchoolTerm, value: boolean) => configure(examScope(imported), value, true),
    run: (target?: string) => void sync('manual', target),
    openBrowser: () => void sync('browser'),
  };
}
export type SchoolExamSync = ReturnType<typeof useSchoolExams>;
