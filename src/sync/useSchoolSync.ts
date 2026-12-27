import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { alignImportedWeeks, suggestAcademicCalendar } from '../domain/academicCalendar';
import type { CourseMeeting, ScheduleSnapshot } from '../domain/schedule';
import { createImportSafetyBackup } from '../importing/importSafetyBackup';
import { parseZhengfangSchedule } from '../importing/zhengfangAdapter';
import type { SnapshotUpdate } from '../persistence/snapshotPersistence';
import { sendScheduleUpdateNotification } from '../platform/notifications';
import { getRuntimeCapabilities } from '../platform/runtime';
import { fetchSchoolSchedule, getSchoolLoginStatus, prepareSchoolSession, refreshSavedSchoolPage } from '../platform/tauriBridge';
import { parseStudentLife, recordSchoolCheck, recordSyncReceipt, syncScope } from '../studentLife/studentLife';
import { connectionKey, loadSavedConnection, readRefreshedPortal } from './savedConnection';
import { DailySchoolCheck } from './dailySchoolCheck';
import { applyScheduleSyncPlan, createScheduleSyncPlan, type ScheduleSyncPlan, type SyncChoice } from './scheduleSync';

const AUTO_REFRESH_KEY = 'kezhi.schedule.auto-refresh';

interface SchoolSyncOptions {
  snapshotRef: RefObject<ScheduleSnapshot>;
  setSnapshot: (update: SnapshotUpdate<ScheduleSnapshot>) => void;
  storageReady: boolean;
  importOpen: boolean;
  today: Date;
  setToast: (text: string) => void;
  onNeedConnection: () => void;
  onSyncError: () => void;
}

export function useSchoolSync({
  snapshotRef, setSnapshot, storageReady, importOpen, today, setToast, onNeedConnection, onSyncError,
}: SchoolSyncOptions) {
  const snapshot = snapshotRef.current;
  const capabilities = getRuntimeCapabilities();
  const syncInFlight = useRef(false);
  const [autoScheduleRefresh, setAutoScheduleRefresh] = useState(() => { try { return localStorage.getItem(AUTO_REFRESH_KEY) !== 'false'; } catch { return true; } });
  const [dailySchoolCheck] = useState(() => new DailySchoolCheck(() => localStorage));
  const [syncing, setSyncing] = useState(false);
  const [syncStage, setSyncStage] = useState('');
  const [syncPlan, setSyncPlan] = useState<ScheduleSyncPlan>();
  const reviewKey = useMemo(() => JSON.stringify(syncPlan?.changes), [syncPlan]);
  const currentSyncScope = syncScope(snapshot);
  const syncUpdates = snapshot.studentLife?.updates?.scope === currentSyncScope ? snapshot.studentLife.updates : undefined;
  const pendingSyncPlan = useMemo(() => syncUpdates?.pending ? createScheduleSyncPlan(snapshot.courses, syncUpdates.pending.courses, new Date(syncUpdates.pending.checkedAt)) : undefined, [snapshot.courses, syncUpdates?.pending]);
  useEffect(() => { setSyncPlan(undefined); }, [currentSyncScope]);

  const changeAutoRefresh = (value: boolean) => {
    setAutoScheduleRefresh(value);
    try { localStorage.setItem(AUTO_REFRESH_KEY, String(value)); }
    catch { setToast('自动刷新偏好未能写入本机，重启后可能恢复默认'); }
  };

  // Persist and review the same normalized payload for imports and manual/daily refreshes.
  const reviewCourses = (courses: CourseMeeting[], source: 'import' | 'manual' | 'daily') => {
    const latest = snapshotRef.current;
    const interactive = source !== 'daily';
    const updates = recordSchoolCheck(latest, courses, new Date(), interactive);
    const { updates: normalized } = parseStudentLife({ assignments: [], updates });
    const pending = normalized?.pending;
    const review = pending && createScheduleSyncPlan(latest.courses, pending.courses, new Date(pending.checkedAt));
    setSnapshot(current => {
      if (syncScope(current) !== updates.scope) return current;
      return {
        ...current,
        studentLife: { assignments: current.studentLife?.assignments ?? [], updates: normalized },
        lastSyncAt: updates.checkedAt,
      };
    });
    if (!pending || !review) {
      if (interactive) setToast('课表已是最新 · ' + courses.length + ' 条课程无变化');
      return;
    }
    if (interactive) setSyncPlan(review);
    if (source === 'import') {
      setToast('发现课表变化，请确认后应用；原课表仍保留');
      return;
    }
    if (pending.fingerprint === latest.studentLife?.updates?.pending?.fingerprint) return;
    setToast('发现 ' + review.changes.length + ' 项课表变化，已保存到变更通知');
    if (latest.reminderSettings?.enabled) {
      void sendScheduleUpdateNotification(review.changes.length).catch(() => {
        if (syncScope(snapshotRef.current) === updates.scope) setToast('变更已保存在应用内，系统通知发送失败');
      });
    }
  };

  const reviewImport = (courses: CourseMeeting[]) => reviewCourses(courses, 'import');

  const syncFromSchool = async (interactive: boolean) => {
    if (syncInFlight.current) return;
    const snapshot = snapshotRef.current;
    const requestScope = syncScope(snapshot);
    if (!snapshot.schoolId || !snapshot.accountId || !snapshot.academicYear || !snapshot.semester) {
      if (interactive) {
        onNeedConnection();
        setToast("请先连接学校并导入课表");
      }
      return;
    }
    if (capabilities.schoolLogin === "unavailable") {
      if (interactive) {
        onNeedConnection();
        setToast("当前环境不支持学校安全登录，请使用 Windows 或 Android 原生版");
      }
      return;
    }
    // Reserve before any connection work. A failed login also counts for today;
    // explicit manual checks are always allowed and renew the same daily record.
    if (!dailySchoolCheck.begin(requestScope, { manual: interactive, lastSyncAt: snapshot.lastSyncAt })) return;
    syncInFlight.current = true;
    setSyncing(true);
    setSyncStage('读取已保存连接…');
    try {
      const connection = await loadSavedConnection(snapshot);
      if (syncScope(snapshotRef.current) !== requestScope) return;
      const request = {
        schoolId: snapshot.schoolId,
        accountId: snapshot.accountId,
        loginUrl: connection.loginUrl,
        scheduleUrl: connection.scheduleUrl,
        purpose: snapshot.schoolId === 'ndnu' ? 'schedule' as const : 'schedule-page' as const,
        academicYear: snapshot.academicYear,
        semester: snapshot.semester,
      };
      setSyncStage('连接学校并读取课表…');
      let officialCourses: CourseMeeting[];
      if (snapshot.schoolId === 'ndnu') {
        if (capabilities.platform !== 'android') {
          await prepareSchoolSession(request);
          let authenticated = false;
          for (let attempt = 0; attempt < 4; attempt++) {
            await delay(650);
            const status = await getSchoolLoginStatus(request);
            if (status.authenticated) { authenticated = true; break; }
            if (!status.windowOpen) break;
          }
          if (!authenticated) await refreshSavedSchoolPage(request);
        }
        const official = parseZhengfangSchedule((await fetchSchoolSchedule(request)).rows);
        if (!official.courses.length) throw new Error('本次未读取到有效课程，为避免误删，已保留原课表。请在学校页面核对后重新导入。');
        if (official.warnings.length) throw new Error('部分官网课程无法完整识别，本次检查未覆盖课表。请在学校页面核对后重新导入。');
        officialCourses = official.courses;
      } else {
        const page = await refreshSavedSchoolPage(request);
        officialCourses = readRefreshedPortal(page, connection, snapshotRef.current.courses);
      }
      // A response from a connection that the user edited must not replace the new connection's data.
      if (syncScope(snapshotRef.current) !== requestScope || connectionKey(await loadSavedConnection(snapshotRef.current)) !== connectionKey(connection)) return;
      setSyncStage('核对课表变化…');
      const recommendation = suggestAcademicCalendar({
        schoolId: snapshot.schoolId,
        academicYear: snapshot.academicYear,
        semester: snapshot.semester,
        studentGrade: snapshot.studentGrade,
      });
      const aligned = alignImportedWeeks(officialCourses, recommendation.importWeekOffset);
      if (!aligned.courses.length) throw new Error('校历对齐后没有有效课程，请核对年级和开学日期；原课表未修改。');
      if (syncScope(snapshotRef.current) !== requestScope) return;
      reviewCourses(aligned.courses, interactive ? 'manual' : 'daily');
    } catch (error) {
      if (syncScope(snapshotRef.current) !== requestScope) return;
      const message = error instanceof Error ? error.message : String(error);
      setSnapshot(current => {
        if (syncScope(current) !== requestScope) return current;
        const previous = current.studentLife?.updates;
        const updates = previous?.scope === requestScope ? previous : { scope: requestScope, history: [] };
        return {
          ...current,
          studentLife: {
            assignments: current.studentLife?.assignments ?? [],
            updates: { ...updates, error: message.slice(0, 500) },
          },
        };
      });
      if (interactive) {
        onSyncError();
        setToast(message);
      }
    } finally {
      syncInFlight.current = false;
      setSyncing(false);
      setSyncStage('');
    }
  };

  const handleSync = () => syncFromSchool(true);

  useEffect(() => {
    if (!storageReady || !autoScheduleRefresh || !capabilities.native || importOpen) return;
    if (!snapshot.schoolId || !snapshot.accountId || !snapshot.academicYear || !snapshot.semester) return;
    const check = () => {
      if (document.visibilityState !== 'visible' || syncInFlight.current) return;
      void syncFromSchool(false);
    };
    const timeout = window.setTimeout(check, 1800);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
    // `today` also advances at local midnight; the durable gate permits only one
    // automatic attempt per account/term/day across focus events and restarts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageReady, currentSyncScope, autoScheduleRefresh, importOpen, today]);

  const applySyncChoices = (choices: Record<string, SyncChoice>) => {
    if (!syncPlan) return;
    const current = snapshotRef.current;
    const updates = current.studentLife?.updates;
    if (!updates?.pending || updates.scope !== syncScope(current)) { setSyncPlan(undefined); setToast('这次变更已失效，请重新检查'); return; }
    const fresh = createScheduleSyncPlan(current.courses, updates.pending.courses, new Date(updates.pending.checkedAt));
    if (JSON.stringify(fresh.changes) !== reviewKey) { setSyncPlan(fresh); setToast('课表在查看期间有变化，请重新确认'); return; }
    let importBackup: ScheduleSnapshot['importBackup'];
    try { importBackup = createImportSafetyBackup(current, '应用官网课表变更前'); } catch { setToast('无法建立回退备份，未修改课表'); return; }
    setSnapshot((current) => {
      const courses = applyScheduleSyncPlan(current.courses, fresh, choices);
      const retained = new Set(courses.map(course => course.id));
      const courseExceptions = current.courseExceptions?.filter(change => retained.has(change.courseId));
      return { ...current, courses, courseExceptions, importBackup, lastSyncAt: fresh.checkedAt, studentLife: { assignments: current.studentLife?.assignments ?? [], updates: recordSyncReceipt(updates, fresh, choices) } };
    });
    setSyncPlan(undefined);
    setToast("同步选择已应用 · 记录已保存在本机");
  };

  return {
    currentSyncScope, syncUpdates, pendingSyncPlan, syncPlan, setSyncPlan, reviewKey,
    syncing, syncStage, autoScheduleRefresh, changeAutoRefresh, handleSync, applySyncChoices, reviewImport,
  };
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}
