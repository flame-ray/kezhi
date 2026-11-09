import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CourseDetails } from "./components/CourseDetails";
import { ScheduleTools, type ScheduleTool } from './components/ScheduleTools';
import { BackgroundLayer } from "./backgrounds/BackgroundLayer";
import { AssignmentEditor, AssignmentsDialog, DepartureDialog, UpdatesDialog } from './studentLife/StudentLifeDialogs';
import { buildAssignmentReminders, parseAssignments, parseStudentLife, recordSchoolCheck, recordSyncReceipt, syncScope, type Assignment } from './studentLife/studentLife';
import { sendScheduleUpdateNotification } from './platform/notifications';
import './studentLife/student-life.css';
import { CampusMapDialog } from "./components/CampusMapDialog";
import { CourseOccurrenceDialog } from "./components/CourseOccurrenceDialog";
import { CourseChangesDialog } from "./components/CourseChangesDialog";
import { ImportBackupDialog } from "./components/ImportBackupDialog";
import { createImportSafetyBackup, restoreImportSafetyBackup } from "./importing/importSafetyBackup";
import { normalizeCourseExceptions, occurrenceDateKey, resolveCourseOccurrences } from "./domain/courseExceptions";
import { CourseEditorDialog, type CourseDraftSlot } from "./components/CourseEditorDialog";
import { CalendarImportDialog } from "./components/CalendarImportDialog";
import { GradeEditorDialog } from "./components/GradeEditorDialog";
import { GradesPage } from "./components/GradesPage";
import { EmptySchedule } from "./components/EmptySchedule";
import { ExportDialog } from "./components/ExportDialog";
import { ImportWizard, type ImportWizardHandle } from "./components/ImportWizard";
import { SettingsDialog } from "./components/SettingsDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import { useReleaseCheck } from './updates/useReleaseCheck';
import { connectionKey, loadSavedConnection, readRefreshedPortal } from './sync/savedConnection';
import { DailySchoolCheck } from './sync/dailySchoolCheck';
import { refreshSavedSchoolPage } from './platform/tauriBridge';
import { SchoolConnectionCard } from './components/SchoolConnectionCard';
import { ExamEditorDialog } from "./components/ExamEditorDialog";
import { ExamsPage } from "./components/ExamsPage";
import { ExamCalendarImportDialog } from './components/ExamCalendarImportDialog';
import { mergeExams, parseExams, type ExamRecord } from "./exams/exams";
import { buildExamReminders } from "./exams/examReminders";
import "./exams/exams.css";
import { Sidebar } from "./components/Sidebar";
import { SyncReviewDialog } from "./components/SyncReviewDialog";
import { TimetableDialog } from "./components/TimetableDialog";
import { TodayAgenda } from "./components/TodayAgenda";
import { WeekCalendar, type WeekCalendarHandle } from "./components/WeekCalendar";
import { defaultPresets } from "./data/demo";
import { alignImportedWeeks, dateForCourse, normalizeAcademicCalendar, resolveAcademicCalendar, suggestAcademicCalendar } from "./domain/academicCalendar";
import { sameLocalDate, visibleAcademicWeek } from "./domain/dayAgenda";
import { MAX_ACADEMIC_WEEK, MIN_ACADEMIC_WEEK, type CourseMeeting, type DayOfWeek, type ScheduleSnapshot, type TimetablePreset } from "./domain/schedule";
import { mergeGrades, normalizeGrades, type GradeRecord } from "./grades/gradeCenter";
import { activePreset, buildWeekView, formatWeekRange, moveMeeting } from "./domain/scheduleEngine";
import { validateTimetablePreset } from "./domain/timetable";
import { DEFAULT_TEACHING_START_KEY, DEFAULT_TERM_START_KEY, normalizeTeachingStartKey, normalizeTermStartKey } from "./domain/termDate";
import { parseZhengfangSchedule } from "./importing/zhengfangAdapter";
import { mergeIcsCourses } from "./importing/icsImport";
import { resolveAppBackDestination } from "./navigation/backNavigation";
import { installAndroidBackHandler, returnToAndroidHome } from "./platform/androidBack";
import { createRootBackGate, ROOT_BACK_HINT, ROOT_BACK_WINDOW_MS } from './navigation/rootBack';
import { fetchSchoolSchedule, getSchoolLoginStatus, prepareSchoolSession } from "./platform/tauriBridge";
import { useSchedulePersistence } from './persistence/useSchedulePersistence';
import { clearScheduledCourseNotifications, clearScheduledSelectionNotifications, ensureNotificationPermission, replaceScheduledCourseNotifications, sendReminderTestNotification } from "./platform/notifications";
import { getRuntimeCapabilities } from "./platform/runtime";
import { buildReminderSchedule, normalizeReminderSettings } from "./reminders/reminderSchedule";
import { normalizeSelectionAssistant } from "./selection/selectionAssistant";
import { applyScheduleSyncPlan, createScheduleSyncPlan, type ScheduleSyncPlan, type SyncChoice } from "./sync/scheduleSync";
import { Icon } from "./ui/Icon";
import { MotionRegion, Presence } from "./ui/Motion";
import { InteractionFeedback, Snackbar } from "./ui/Feedback";
import { useCourseWidget } from "./widgets/useCourseWidget";
import { useWidgetNavigation } from "./widgets/useWidgetNavigation";
import { resolveWidgetCourse } from "./widgets/widgetNavigation";
import { dateFromOccurrenceKey } from "./domain/courseExceptions";
import type { GroupsHandle } from './groups/GroupsDialog';
import { useGroups } from './groups/useGroups';
const GroupsDialog = lazy(() => import('./groups/GroupsDialog').then(module => ({ default: module.GroupsDialog })));

const THEME_KEY = "kezhi.appearance.theme";
function normalizeSnapshot(snapshot: ScheduleSnapshot): ScheduleSnapshot {
  if (!Array.isArray(snapshot.courses) || !Array.isArray(snapshot.presets) || !snapshot.presets.length || !snapshot.presets.some(preset => preset.id === snapshot.activePresetId)) throw new Error('课表或作息数据损坏，未覆盖原数据');
  return { ...snapshot, studentLife: parseStudentLife(snapshot.studentLife), exams: parseExams(snapshot.exams), courseExceptions: normalizeCourseExceptions(snapshot.courseExceptions), ...normalizeAcademicCalendar(snapshot), reminderSettings: normalizeReminderSettings(snapshot.reminderSettings), selectionAssistant: normalizeSelectionAssistant(snapshot.selectionAssistant), grades: normalizeGrades(snapshot.grades) };
}
type AppTheme = "light" | "dark";
type PrimaryPage = "课表" | "今天" | "成绩" | "考试";

function initialSnapshot(): ScheduleSnapshot {
  return normalizeSnapshot({ courses: [], presets: defaultPresets, activePresetId: "summer", studentGrade: 1, termStartsOn: DEFAULT_TERM_START_KEY, teachingStartsOn: DEFAULT_TEACHING_START_KEY });
}

function initialTheme(): AppTheme {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Appearance preference can safely fall back to the system setting.
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function App() {
  const [groupsOpen, setGroupsOpen] = useState(false);
  const groupsRef = useRef<GroupsHandle>(null);
  const { snapshot, setSnapshot, backend: storageBackend, issue: storageIssue, saving: storageSaving, editable: storageReady, retry: retryStorage } = useSchedulePersistence(initialSnapshot, normalizeSnapshot);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [lifeOpen, setLifeOpen] = useState<'departure' | 'assignments' | 'updates'>();
  const [toolsOpen, setToolsOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState<{ task?: Assignment; course?: CourseMeeting }>();
  const [activePage, setActivePage] = useState<PrimaryPage>("课表");
  const [today, setToday] = useState(() => new Date());
  const [week, setWeek] = useState(() => visibleAcademicWeek(new Date(), resolveAcademicCalendar(normalizeAcademicCalendar(snapshot))));
  const [selectedId, setSelectedId] = useState<string>();
  const [campusTarget, setCampusTarget] = useState<{location:string;courseTitle:string}>();
  const openCourseLocation = (meeting: CourseMeeting) => setCampusTarget({location:meeting.location,courseTitle:meeting.title});
  const [timetableOpen, setTimetableOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseMeeting | "new">();
  const [occurrenceOpen, setOccurrenceOpen] = useState<{ course: CourseMeeting; date: string }>();
  const [selectedDate, setSelectedDate] = useState<string>();
  const [editingGrade, setEditingGrade] = useState<GradeRecord | "new">();
  const [importOpen, setImportOpen] = useState(false);
  const groups = useGroups(!groupsOpen && !importOpen);
  const [calendarImportOpen, setCalendarImportOpen] = useState(false);
  const [newCourseSlot, setNewCourseSlot] = useState<CourseDraftSlot>();
  const [exportOpen, setExportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);
  const releaseCheck = useReleaseCheck();
  const [autoScheduleRefresh, setAutoScheduleRefresh] = useState(() => { try { return localStorage.getItem('kezhi.schedule.auto-refresh') !== 'false'; } catch { return true; } });
  const [dailySchoolCheck] = useState(() => new DailySchoolCheck(() => localStorage));
  const [editingExam, setEditingExam] = useState<ExamRecord | 'new'>();
  const [examImportOpen, setExamImportOpen] = useState(false);
  const [deletedExam, setDeletedExam] = useState<ExamRecord>();
  const [changesOpen, setChangesOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [syncPlan, setSyncPlan] = useState<ScheduleSyncPlan>();
  const assignments = useMemo(() => snapshot.studentLife?.assignments ?? [], [snapshot.studentLife?.assignments]);
  const currentSyncScope = syncScope(snapshot);
  const syncUpdates = snapshot.studentLife?.updates?.scope === currentSyncScope ? snapshot.studentLife.updates : undefined;
  const pendingSyncPlan = useMemo(() => syncUpdates?.pending ? createScheduleSyncPlan(snapshot.courses, syncUpdates.pending.courses, new Date(syncUpdates.pending.checkedAt)) : undefined, [snapshot.courses, syncUpdates?.pending]);
  useEffect(() => { setSyncPlan(undefined); }, [currentSyncScope]);
  const [toast, setToast] = useState<string>();
  const noticedRelease = useRef('');
  useEffect(() => { if (releaseCheck.newRelease && noticedRelease.current !== releaseCheck.newRelease.version) { noticedRelease.current = releaseCheck.newRelease.version; setToast(`发现课织 ${releaseCheck.newRelease.version}，点击首页版本提示或在设置中查看更新`); } }, [releaseCheck.newRelease]);
  useEffect(() => { if (groups.notice) setToast(groups.notice.text); }, [groups.notice]);
  const [syncing, setSyncing] = useState(false);
  const [syncStage, setSyncStage] = useState('');
  const [theme, setThemeState] = useState<AppTheme>(initialTheme);
  const setTheme = (value: AppTheme | ((current: AppTheme) => AppTheme)) => {
    const next = typeof value === 'function' ? value(theme) : value;
    try { localStorage.setItem(THEME_KEY, next); setThemeState(next); }
    catch { setToast('主题未能保存，请检查本机存储空间后重试'); }
  };
  const syncInFlight = useRef(false);
  const reminderSyncGeneration = useRef(0);
  const reminderSyncQueue = useRef<Promise<void>>(Promise.resolve());
  const [scheduledReminderCount, setScheduledReminderCount] = useState(0);
  const importWizardRef = useRef<ImportWizardHandle>(null);
  const weekCalendarRef = useRef<WeekCalendarHandle>(null);
  const appBackHandlerRef = useRef<() => void>(() => undefined);
  const rootBackGate = useRef(createRootBackGate());
  const returningHome = useRef(false);
  const capabilities = getRuntimeCapabilities();

  const calendar = useMemo(() => resolveAcademicCalendar(normalizeAcademicCalendar(snapshot)), [snapshot.schoolId, snapshot.academicYear, snapshot.semester, snapshot.studentGrade, snapshot.termStartsOn, snapshot.teachingStartsOn]);
  const effectiveCourses = useMemo(() => resolveCourseOccurrences(snapshot.courses, snapshot.courseExceptions, calendar), [snapshot.courses, snapshot.courseExceptions, calendar]);
  const view = useMemo(() => buildWeekView(effectiveCourses, calendar, week), [effectiveCourses, calendar, week]);
  const preset = activePreset(snapshot);
  const courseWidget = useCourseWidget(capabilities.platform === 'android' && storageReady, effectiveCourses, calendar, preset);
  useWidgetNavigation(capabilities.platform === 'android' && storageReady && !editingCourse && !editingGrade && !editingExam && !importOpen && !occurrenceOpen, target => {
    const course = resolveWidgetCourse(target, effectiveCourses, calendar);
    if (!course) { setToast('这堂课已变更或删除，请查看最新课表'); return; }
    setSettingsOpen(false); setUpdateOpen(false); setCampusTarget(undefined);
    setActivePage('课表'); setWeek(visibleAcademicWeek(dateFromOccurrenceKey(target.date), calendar));
    setSelectedDate(target.date); setSelectedId(course.id);
  });
  const previousView = useMemo(() => buildWeekView(effectiveCourses, calendar, Math.max(MIN_ACADEMIC_WEEK, week - 1)), [effectiveCourses, calendar, week]);
  const nextView = useMemo(() => buildWeekView(effectiveCourses, calendar, Math.min(MAX_ACADEMIC_WEEK, week + 1)), [effectiveCourses, calendar, week]);
  const selected = effectiveCourses.find((course) => course.id === selectedId) ?? snapshot.courses.find(course => course.id === selectedId);
  const selectedBase = snapshot.courses.find(course => course.id === (selected?.occurrence?.courseId ?? selected?.id));
  const openSelectedOccurrence = () => {
    if (selected && selectedBase) setOccurrenceOpen({ course: selectedBase, date: selected.occurrence?.originalDate ?? selectedDate ?? occurrenceDateKey(dateForCourse(calendar, week, selected.day)) });
  };
  const grades = normalizeGrades(snapshot.grades);
  const exams = useMemo(() => parseExams(snapshot.exams), [snapshot.exams]);
  const currentAcademicWeek = visibleAcademicWeek(today, calendar);
  // Re-align after native storage hydration, changing calendars, or a new local day.
  // Ordinary course edits and manual week browsing do not trigger this effect.
  useEffect(() => {
    setWeek(currentAcademicWeek);
    setSelectedId(undefined);
  }, [calendar, today, currentAcademicWeek]);
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const now = new Date();
      setToday(previous => sameLocalDate(previous, now) ? previous : now);
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(refresh, midnight.getTime() - now.getTime() + 50);
    };
    const resume = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', resume);
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', resume); };
  }, []);
  const reminderSettings = normalizeReminderSettings(snapshot.reminderSettings);
  const hasCourses = snapshot.courses.length > 0;

  appBackHandlerRef.current = () => {
    if (returningHome.current) return;
    if (toolsOpen) { rootBackGate.current.reset(); setToolsOpen(false); return; }
    if (groupsOpen) { rootBackGate.current.reset(); groupsRef.current?.goBack(); return; }
    if (campusTarget) { rootBackGate.current.reset(); setCampusTarget(undefined); return; }
    if (editingAssignment) { rootBackGate.current.reset(); setEditingAssignment(undefined); return; }
    if (syncPlan) { rootBackGate.current.reset(); setSyncPlan(undefined); return; }
    if (lifeOpen) { rootBackGate.current.reset(); setLifeOpen(undefined); return; }
    if (editingExam || examImportOpen || updateOpen || occurrenceOpen || changesOpen || backupOpen) rootBackGate.current.reset();
    if (examImportOpen) { setExamImportOpen(false); return; }
    if (editingExam) { setEditingExam(undefined); return; }
    if (updateOpen) { setUpdateOpen(false); return; }
    if (occurrenceOpen) { setOccurrenceOpen(undefined); return; }
    if (changesOpen) { setChangesOpen(false); return; }
    if (backupOpen) { setBackupOpen(false); return; }
    if (weekCalendarRef.current?.cancelOverlay()) { rootBackGate.current.reset(); return; }
    const destination = resolveAppBackDestination({
      syncReviewOpen: Boolean(syncPlan),
      importOpen,
      calendarImportOpen,
      courseEditorOpen: Boolean(editingCourse),
      gradeEditorOpen: Boolean(editingGrade),
      exportOpen,
      timetableOpen,
      settingsOpen,
      courseDetailsOpen: Boolean(selected),
      secondaryPageOpen: activePage !== "课表",
    });

    if (destination !== 'root') rootBackGate.current.reset();
    if (destination === "sync-review") setSyncPlan(undefined);
    else if (destination === "import") {
      const wizard = importWizardRef.current;
      if (wizard) wizard.goBack();
      else setImportOpen(false);
    }
    else if (destination === "calendar-import") setCalendarImportOpen(false);
    else if (destination === "course-editor") {
      setEditingCourse(undefined);
      setNewCourseSlot(undefined);
    } else if (destination === "grade-editor") setEditingGrade(undefined);
    else if (destination === "export") setExportOpen(false);
    else if (destination === "timetable") setTimetableOpen(false);
    else if (destination === "settings") setSettingsOpen(false);
    else if (destination === "course-details") setSelectedId(undefined);
    else if (destination === "secondary-page") setActivePage(activePage === '考试' ? '今天' : '课表');
    else if (weekCalendarRef.current?.cancelDraft()) { rootBackGate.current.reset(); return; }
    else if (capabilities.platform === 'android') {
      if (rootBackGate.current.press(performance.now()) === 'hint') setToast(ROOT_BACK_HINT);
      else {
        setToast(undefined); returningHome.current = true;
        void returnToAndroidHome().catch(() => setToast('无法返回桌面，请使用系统主页手势')).finally(() => { returningHome.current = false; });
      }
    }
    else if (toast) setToast(undefined);
    else setToast("已在课表首页，返回手势不会退出应用");
  };

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  useEffect(() => {
    const reset = () => rootBackGate.current.reset();
    // A system edge-back gesture is not a click; normal UI actions break the sequence.
    document.addEventListener('click', reset, true);
    document.addEventListener('visibilitychange', reset);
    window.addEventListener('blur', reset);
    return () => { document.removeEventListener('click', reset, true); document.removeEventListener('visibilitychange', reset); window.removeEventListener('blur', reset); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let removeHandler: (() => void) | undefined;
    void installAndroidBackHandler(capabilities.platform, () => appBackHandlerRef.current())
      .then((remove) => {
        if (cancelled) remove();
        else removeHandler = remove;
      })
      .catch((error) => {
        if (!cancelled) {
          setToast(`系统返回手势接入失败：${error instanceof Error ? error.message : String(error)}`);
        }
      });
    return () => {
      cancelled = true;
      removeHandler?.();
    };
  }, [capabilities.platform]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(undefined), toast === ROOT_BACK_HINT ? ROOT_BACK_WINDOW_MS : 2800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    if (!storageReady || !capabilities.native) return;
    const generation = ++reminderSyncGeneration.current;
    const timeout = window.setTimeout(() => {
      reminderSyncQueue.current = reminderSyncQueue.current
        .catch(() => undefined)
        .then(async () => {
          if (generation !== reminderSyncGeneration.current) return;
          if (!reminderSettings.enabled) {
            await clearScheduledCourseNotifications();
            if (generation === reminderSyncGeneration.current) setScheduledReminderCount(0);
            return;
          }
          const reminders = [...buildReminderSchedule(effectiveCourses, preset, calendar, reminderSettings), ...buildExamReminders(exams, reminderSettings.enabled), ...buildAssignmentReminders(assignments, reminderSettings.enabled)].sort((a,b) => a.at.getTime() - b.at.getTime()).slice(0,128);
          const count = await replaceScheduledCourseNotifications(reminders);
          if (generation === reminderSyncGeneration.current) setScheduledReminderCount(count);
        })
        .catch((error) => {
          if (generation === reminderSyncGeneration.current) {
            setToast(`课程提醒安排失败：${error instanceof Error ? error.message : String(error)}`);
          }
        });
    }, 500);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [calendar, capabilities.native, preset, reminderSettings.enabled, reminderSettings.defaultMinutes, effectiveCourses, exams, assignments, storageReady]);

  const changeWeek = (next: number) => {
    const safeWeek = Math.min(MAX_ACADEMIC_WEEK, Math.max(MIN_ACADEMIC_WEEK, next));
    setWeek(safeWeek);
    setSelectedId(undefined);
  };

  const importWithRecovery = (reason: string, transform: (current: ScheduleSnapshot) => ScheduleSnapshot): boolean => {
    try {
      const importBackup = createImportSafetyBackup(snapshot, reason);
      const next = transform(snapshot);
      setSnapshot({ ...next, importBackup });
      setWeek(visibleAcademicWeek(new Date(), resolveAcademicCalendar(normalizeAcademicCalendar(next))));
      return true;
    } catch (error) {
      setToast(error instanceof Error ? error.message : "导入前备份失败，未覆盖课表");
      return false;
    }
  };

  const handleMove = (id: string, day: DayOfWeek, period: number) => {
    setSnapshot((current) => ({ ...current, courses: moveMeeting(current.courses, id, day, period, preset.periods.length) }));
    setSelectedId(id);
    setSelectedDate(occurrenceDateKey(dateForCourse(calendar, week, day)));
    setToast("课程已移动 · 下次同步时会询问如何合并");
  };

  const syncFromSchool = async (interactive: boolean) => {
    if (syncInFlight.current) return;
    const snapshot = snapshotRef.current;
    const requestScope = syncScope(snapshot);
    if (!snapshot.schoolId || !snapshot.accountId || !snapshot.academicYear || !snapshot.semester) {
      if (interactive) {
        setImportOpen(true);
        setToast("请先连接学校并导入课表");
      }
      return;
    }
    if (capabilities.schoolLogin === "unavailable") {
      if (interactive) {
        setImportOpen(true);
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
      const latest = snapshotRef.current;
      const plan = createScheduleSyncPlan(latest.courses, aligned.courses);
      const updates = recordSchoolCheck(latest, aligned.courses, new Date(plan.checkedAt), interactive);
      const studentLife = parseStudentLife({ assignments: latest.studentLife?.assignments ?? [], updates });
      setSnapshot(current => syncScope(current) === requestScope ? { ...current, studentLife: { ...studentLife, assignments: current.studentLife?.assignments ?? [] }, lastSyncAt: plan.checkedAt } : current);
      if (plan.changes.length === 0) {
        if (interactive) setToast(`课表已是最新 · ${plan.unchangedCount} 条课程无变化`);
      } else {
        // Review the exact normalized payload that is persisted, so opening and
        // applying do not look like concurrent edits merely due to parser metadata.
        if (interactive && studentLife.updates?.pending) setSyncPlan(createScheduleSyncPlan(latest.courses, studentLife.updates.pending.courses, new Date(plan.checkedAt)));
        if (updates.pending && updates.pending.fingerprint !== latest.studentLife?.updates?.pending?.fingerprint) {
          setToast(`发现 ${plan.changes.length} 项课表变化，已保存到变更通知`);
          if (latest.reminderSettings?.enabled) void sendScheduleUpdateNotification(plan.changes.length).catch(() => setToast('变更已保存在应用内，系统通知发送失败'));
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (syncScope(snapshotRef.current) === requestScope) setSnapshot(current => syncScope(current) === requestScope ? { ...current, studentLife: { assignments: current.studentLife?.assignments ?? [], updates: { ...(current.studentLife?.updates?.scope === requestScope ? current.studentLife.updates : { scope: requestScope, history: [] }), error: message.slice(0,500) } } } : current);
      if (interactive) {
        setLifeOpen('updates');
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

  const saveCourse = (meeting: CourseMeeting) => {
    setSnapshot((current) => {
      const exists = current.courses.some((course) => course.id === meeting.id);
      return {
        ...current,
        schoolName: current.schoolName ?? "本地课表",
        courses: exists
          ? current.courses.map((course) => course.id === meeting.id ? meeting : course)
          : [...current.courses, { ...meeting, source: "local" }],
      };
    });
    setEditingCourse(undefined);
    setNewCourseSlot(undefined);
    setSelectedId(meeting.id);
    setSelectedDate(occurrenceDateKey(dateForCourse(calendar, week, meeting.day)));
    setToast("课程已保存到本机");
  };

  const deleteCourse = (id: string) => {
    setSnapshot((current) => ({ ...current, courses: current.courses.filter((course) => course.id !== id), courseExceptions: current.courseExceptions?.filter(change => change.courseId !== id) }));
    setEditingCourse(undefined);
    setNewCourseSlot(undefined);
    setSelectedId(undefined);
    setToast("课程已删除");
  };

  const applySyncChoices = (choices: Record<string, SyncChoice>) => {
    if (!syncPlan) return;
    const current = snapshotRef.current;
    const updates = current.studentLife?.updates;
    if (!updates || updates.scope !== syncScope(current)) { setSyncPlan(undefined); setToast('账号或学期已变化，请重新检查'); return; }
    if (updates.pending) {
      const fresh = createScheduleSyncPlan(current.courses, updates.pending.courses, new Date(updates.pending.checkedAt));
      if (JSON.stringify(fresh.changes) !== JSON.stringify(syncPlan.changes)) { setSyncPlan(fresh); setToast('课表在查看期间有变化，请重新确认'); return; }
    }
    let importBackup: ScheduleSnapshot['importBackup'];
    try { importBackup = createImportSafetyBackup(current, '应用官网课表变更前'); } catch { setToast('无法建立回退备份，未修改课表'); return; }
    setSnapshot((current) => {
      const courses = applyScheduleSyncPlan(current.courses, syncPlan, choices);
      return { ...current, courses, importBackup, lastSyncAt: syncPlan.checkedAt, studentLife: { assignments: current.studentLife?.assignments ?? [], updates: recordSyncReceipt(updates, syncPlan, choices) } };
    });
    setSyncPlan(undefined);
    setToast("同步选择已应用 · 记录已保存在本机");
  };

  const updatePreset = (next: TimetablePreset) => {
    const normalized = { ...next, name: next.name.trim() || "未命名作息" };
    const validationError = validateTimetablePreset(normalized);
    if (validationError) {
      setToast(validationError);
      return;
    }
    setSnapshot((current) => ({
      ...current,
      presets: current.presets.map((presetItem) => presetItem.id === normalized.id ? normalized : presetItem),
    }));
  };

  const createPreset = () => {
    const copy: TimetablePreset = {
      ...preset,
      id: `custom-${Date.now()}`,
      name: "新作息方案",
      periods: preset.periods.map((period) => ({ ...period })),
    };
    setSnapshot((current) => ({ ...current, presets: [...current.presets, copy], activePresetId: copy.id }));
  };

  const openNewCourse = (slot?: CourseDraftSlot) => {
    setSelectedId(undefined);
    setNewCourseSlot(slot);
    setEditingCourse("new");
  };

  const toggleReminders = async (enabled: boolean): Promise<boolean> => {
    if (enabled) {
      try {
        if (!(await ensureNotificationPermission())) {
          setToast("未获得系统通知权限，请在系统设置中允许课织发送通知");
          return false;
        }
      } catch (error) {
        setToast(`无法开启通知：${error instanceof Error ? error.message : String(error)}`);
        return false;
      }
    }
    setSnapshot((current) => ({
      ...current,
      reminderSettings: { ...normalizeReminderSettings(current.reminderSettings), enabled },
    }));
    if (!enabled) setScheduledReminderCount(0);
    setToast(enabled ? "课程提醒已开启，正在安排未来通知" : "课程提醒已关闭");
    return true;
  };

  const updateCourseReminder = (courseId: string, minutes: number | undefined) => {
    setSnapshot((current) => ({
      ...current,
      courses: current.courses.map((course) => course.id === courseId ? { ...course, reminderMinutes: minutes } : course),
    }));
    setToast(minutes === 0 ? "这门课已关闭提醒" : "课程提醒已更新");
  };

  const testReminder = async () => {
    try {
      await sendReminderTestNotification();
      setToast("测试通知已发送");
    } catch (error) {
      setToast(`测试通知失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // Selection is disabled in this edition. Preserve saved plans as historical data,
  // but never mount a runner, polling loop, login request or scheduled submission.
  useEffect(() => {
    if (!capabilities.native) return;
    let active = true;
    void clearScheduledSelectionNotifications().catch(() => {
      if (active) setToast("选课功能已关闭；旧选课提醒清理失败，请重新打开应用重试");
    });
    return () => { active = false; };
  }, [capabilities.native]);

  const saveGrade = (grade: GradeRecord) => {
    setSnapshot((current) => ({ ...current, grades: mergeGrades(normalizeGrades(current.grades), [grade]) }));
    setEditingGrade(undefined);
    setToast("成绩已保存到本机");
  };

  const deleteGrade = (id: string) => {
    setSnapshot((current) => ({ ...current, grades: normalizeGrades(current.grades).filter((record) => record.id !== id) }));
    setEditingGrade(undefined);
    setToast("成绩记录已删除");
  };

  const pageTitle = activePage;
  const pageContext = today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' });
  const schedulePage = activePage === "课表" || activePage === "今天";
  const openTool = (tool: ScheduleTool) => {
    setToolsOpen(false);
    if (tool === 'import') setImportOpen(true);
    else if (tool === 'groups') setGroupsOpen(true);
    else if (tool === 'exams') setActivePage('考试');
    else if (tool === 'export') setExportOpen(true);
    else if (tool === 'timetable') setTimetableOpen(true);
    else setLifeOpen(tool);
  };

  if (storageBackend === 'loading') return <div className="app-shell"><BackgroundLayer /><main className="main-area" aria-busy="true"><p role="status">正在恢复本地课表…</p></main></div>;
  if (!storageReady) return <div className="app-shell"><BackgroundLayer /><main className="main-area"><div className="storage-notice" role="alert"><span>{storageIssue}</span><button className="soft-button" onClick={() => void retryStorage()}>重新读取本地课表</button></div></main></div>;

  return (
    <div className="app-shell" data-page={activePage}>
      <BackgroundLayer />
      <InteractionFeedback />
      <Presence>{toolsOpen && <ScheduleTools onClose={() => setToolsOpen(false)} onSelect={openTool} changes={pendingSyncPlan?.changes.length ?? 0} assignments={assignments.filter(t => !t.completedAt).length} />}</Presence>
      <Presence>{groupsOpen && <Suspense fallback={null}><GroupsDialog ref={groupsRef} controller={groups} own={snapshot} onClose={() => setGroupsOpen(false)} /></Suspense>}</Presence>

      <Sidebar
        active={settingsOpen ? "设置" : activePage === '考试' ? '今天' : activePage}
        schoolName={snapshot.schoolName}
        onNavigate={(item) => {
          if (item === "设置") setSettingsOpen(true);
          else if (item === "课表" || item === "今天" || item === "成绩" || item === "考试") {
            setSelectedId(undefined);
            setEditingGrade(undefined);
            setActivePage(item as PrimaryPage);
          } else setToast(`${item}模块已加入开发路线图`);
        }}
      />

      <main className="main-area">
        {storageIssue && <div className="storage-notice" role="alert"><span>{storageIssue}</span><button className="soft-button" onClick={() => void retryStorage()}>重试保存</button><button className="soft-button" onClick={() => setExportOpen(true)}>导出备份</button></div>}
        <header className="topbar">
          <div className="topbar-heading">
            <div className="breadcrumb">{pageContext}</div>
            <div className="title-row">
              <h1>{pageTitle}</h1>
            </div>
          </div>
          <div className="top-actions">
            {schedulePage && <button className={`icon-button manual-schedule-update ${syncing ? 'syncing' : ''}`} disabled={syncing} aria-label="一键更新课表" aria-busy={syncing} title="更新课表" onClick={() => void handleSync()}><Icon name="refresh" /></button>}
            {schedulePage && <button className="icon-button create-action" aria-label="新建课程" title="添加课程" onClick={() => openNewCourse()}><Icon name="plus" /></button>}
            <button className="icon-button schedule-tools-launch" aria-label="课表工具" title="课表工具" aria-haspopup="dialog" onClick={() => setToolsOpen(true)}><Icon name="more" />{(pendingSyncPlan?.changes.length ?? 0) > 0 && <i className="tools-notice-dot" />}</button>
          </div>
        </header>

        {releaseCheck.newRelease && <button className="release-available-banner soft-button" onClick={() => setUpdateOpen(true)}><Icon name="download" />课织 {releaseCheck.newRelease.version} 可更新 · 查看说明</button>}

        {schedulePage && syncing && <p className="refresh-progress life-note" role="status">{syncStage}</p>}

        <MotionRegion className="page-transition" motionKey={activePage}>
        {activePage === "课表" ? (
          <div className="view-stage schedule-view-stage" key="schedule">
            <section className="calendar-toolbar">
              <div className="week-control">
                <button className="icon-button" onClick={() => changeWeek(week - 1)} aria-label="上一周"><Icon name="chevron-left" /></button>
                <button className="today-button" onClick={() => changeWeek(currentAcademicWeek)}>本周</button>
                <button className="icon-button" onClick={() => changeWeek(week + 1)} aria-label="下一周"><Icon name="chevron-right" /></button>
              </div>
              <button className="week-date" onClick={() => setTimetableOpen(true)} aria-label="调整第1周日期"><strong>第 {week} 周</strong><span>{formatWeekRange(view)}</span></button>
              <div className="view-options">
                <button className="preset-button" aria-label={`调整作息 · ${preset.name}`} onClick={() => setTimetableOpen(true)}><Icon name="clock" /><span>{preset.name}</span><Icon name="chevron-right" /></button>
              </div>
            </section>

            <div className="workspace">
              <section className="calendar-panel">
                <WeekCalendar
                  today={today}
                  view={view}
                  previousView={previousView}
                  nextView={nextView}
                  preset={preset}
                  selectedId={selectedId}
                  canGoPrevious={week > 1}
                  canGoNext={week < MAX_ACADEMIC_WEEK}
                  onSelect={(meeting: CourseMeeting) => { setSelectedId(meeting.id); setSelectedDate(occurrenceDateKey(dateForCourse(calendar, week, meeting.day))); }}
                  onMove={handleMove}
                  ref={weekCalendarRef}
                  onCreate={(day, startPeriod, endPeriod) => openNewCourse({ day, startPeriod, endPeriod })}
                  onChangeWeek={(delta) => changeWeek(week + delta)}
                />
                {!hasCourses && <EmptySchedule onImport={() => setImportOpen(true)} onCreate={() => openNewCourse()} />}
                <div className="calendar-hint">左右滑动切周 · 长按空白添加</div>
              </section>
              <CourseDetails meeting={selected} preset={preset} reminderSettings={reminderSettings} onClose={() => setSelectedId(undefined)} onEdit={() => selectedBase && setEditingCourse(selectedBase)} onOccurrence={openSelectedOccurrence} onReminderChange={(minutes) => selectedBase && updateCourseReminder(selectedBase.id, minutes)} onOpenReminderSettings={() => setSettingsOpen(true)} onLocation={openCourseLocation} onAssignment={course => setEditingAssignment({ course })} />
            </div>
          </div>
        ) : activePage === "今天" ? (
          <div className="view-stage today-view-stage" key="today">
            <div className="workspace today-workspace">
              <TodayAgenda exams={exams} assignments={assignments} onOpenAssignments={() => setLifeOpen('assignments')} onOpenExams={() => { setSelectedId(undefined); setActivePage('考试'); }} onEditExam={setEditingExam} courses={effectiveCourses} preset={preset} calendar={calendar} onSelect={(meeting, date) => { setSelectedId(meeting.id); setSelectedDate(occurrenceDateKey(date)); }} onCreate={(day, startPeriod) => openNewCourse({ day, startPeriod })} onOpenWeek={(nextWeek) => { changeWeek(nextWeek); setActivePage("课表"); }} />
              <CourseDetails meeting={selected} preset={preset} reminderSettings={reminderSettings} onClose={() => setSelectedId(undefined)} onEdit={() => selectedBase && setEditingCourse(selectedBase)} onOccurrence={openSelectedOccurrence} onReminderChange={(minutes) => selectedBase && updateCourseReminder(selectedBase.id, minutes)} onOpenReminderSettings={() => setSettingsOpen(true)} onLocation={openCourseLocation} onAssignment={course => setEditingAssignment({ course })} />
            </div>
          </div>
        ) : activePage === "考试" ? (
          <ExamsPage exams={exams} onImport={()=>setExamImportOpen(true)} onToast={setToast} onEdit={exam => setEditingExam(exam ?? 'new')} onBack={() => setActivePage('今天')} onSettings={() => setSettingsOpen(true)} deleted={deletedExam} onUndo={() => {
            if (!deletedExam) return;
            try { const next = parseExams([...exams.filter(item => item.id !== deletedExam.id), deletedExam]); setSnapshot(current => ({ ...current, exams: next })); setDeletedExam(undefined); setToast('已恢复考试'); } catch (error) { setToast(String(error)); }
          }} />
        ) : (
          <GradesPage
            records={grades}
            defaultYear={snapshot.academicYear ?? new Date().getFullYear()}
            defaultSemester={snapshot.semester ?? 1}
            onChange={(next) => setSnapshot((current) => ({ ...current, grades: next }))}
            onEdit={(grade) => setEditingGrade(grade ?? "new")}
            onToast={setToast}
          />
        )}
        </MotionRegion>
      </main>

      <Presence>
      {settingsOpen && (
        <SettingsDialog
          theme={theme}
          onThemeChange={setTheme}
          onPinWidget={capabilities.platform === 'android' ? courseWidget.pin : undefined}
          widgetStatus={courseWidget.status}
          onRefreshWidget={capabilities.platform === 'android' ? courseWidget.refresh : undefined}
          onCheckUpdate={() => setUpdateOpen(true)}
          onOpenExams={() => { setSettingsOpen(false); setSelectedId(undefined); setActivePage('考试'); }}
          onOpenChanges={() => setChangesOpen(true)}
          onOpenBackup={() => setBackupOpen(true)}
          onOpenExport={() => { setSettingsOpen(false); setExportOpen(true); }}
          settings={reminderSettings}
          scheduledCount={scheduledReminderCount}
          nativeNotifications={capabilities.native}
          onToggleReminders={toggleReminders}
          onDefaultMinutesChange={(defaultMinutes) => setSnapshot((current) => ({ ...current, reminderSettings: { ...normalizeReminderSettings(current.reminderSettings), defaultMinutes } }))}
          onTestNotification={testReminder}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      </Presence>

      <Presence>{updateOpen && <UpdateDialog releaseCheck={releaseCheck} onClose={() => setUpdateOpen(false)} />}</Presence>
      <Presence>{lifeOpen === 'departure' && <DepartureDialog courses={effectiveCourses} preset={preset} calendar={calendar} tasks={assignments} schoolId={snapshot.schoolId} onClose={() => setLifeOpen(undefined)} onAssignments={() => setLifeOpen('assignments')} onLocation={course => {
        if (snapshot.schoolId === 'ndnu') openCourseLocation(course);
        else setToast(`当前学校地图尚未收录 · 教室：${course.location}`);
      }} />}</Presence>
      <Presence>{lifeOpen === 'assignments' && <AssignmentsDialog tasks={assignments} onClose={() => setLifeOpen(undefined)} onEdit={task => setEditingAssignment({ task })} onToggle={id => setSnapshot(current => ({ ...current, studentLife: { ...current.studentLife, assignments: (current.studentLife?.assignments ?? []).map(t => t.id === id ? { ...t, completedAt: t.completedAt ? undefined : new Date().toISOString() } : t) } }))} />}</Presence>
      <Presence>{lifeOpen === 'updates' && <UpdatesDialog connection={<SchoolConnectionCard snapshot={snapshot} busy={syncing} onManage={() => { setLifeOpen(undefined); setImportOpen(true); }} />} autoRefresh={autoScheduleRefresh} onAutoRefresh={value => { setAutoScheduleRefresh(value); try { localStorage.setItem('kezhi.schedule.auto-refresh', String(value)); } catch { setToast('自动刷新偏好未能写入本机，重启后可能恢复默认'); } }} updates={syncUpdates} count={pendingSyncPlan?.changes.length ?? 0} syncing={syncing} onClose={() => setLifeOpen(undefined)} onReview={() => setSyncPlan(pendingSyncPlan)} onCheck={() => { setLifeOpen(undefined); void handleSync(); }} />}</Presence>
      <Presence>{editingAssignment && <AssignmentEditor task={editingAssignment.task} course={editingAssignment.course} courses={snapshot.courses} remindersEnabled={reminderSettings.enabled} onClose={() => setEditingAssignment(undefined)} onSave={task => {
        try { const tasks = parseAssignments([...assignments.filter(t => t.id !== task.id), task]); setSnapshot(current => ({ ...current, studentLife: { ...current.studentLife, assignments: tasks } })); setEditingAssignment(undefined); setToast('作业已保存到本机'); }
        catch (error) { setToast(error instanceof Error ? error.message : '作业保存失败'); }
      }} onDelete={id => { setSnapshot(current => ({ ...current, studentLife: { ...current.studentLife, assignments: (current.studentLife?.assignments ?? []).filter(t => t.id !== id) } })); setEditingAssignment(undefined); setToast('作业已删除'); }} />}</Presence>
      <Presence>{examImportOpen && <ExamCalendarImportDialog exams={exams} onClose={()=>setExamImportOpen(false)} onImport={incoming=>{
        try { const next=mergeExams(exams,incoming); setSnapshot(current=>({...current,exams:next}));setExamImportOpen(false);setToast(`已添加 ${next.length-exams.length} 场考试，未覆盖原有记录`); } catch(error){setToast(error instanceof Error?error.message:'导入失败');}
      }} />}</Presence>
      <Presence>{campusTarget && <CampusMapDialog location={campusTarget.location} courseTitle={campusTarget.courseTitle} onClose={() => setCampusTarget(undefined)} />}</Presence>
      <Presence>{editingExam && <ExamEditorDialog courses={snapshot.courses} grades={snapshot.grades} exam={editingExam === 'new' ? undefined : editingExam} exams={exams} remindersEnabled={reminderSettings.enabled} onClose={() => setEditingExam(undefined)} onSave={exam => {
        try { const next = parseExams([...exams.filter(item => item.id !== exam.id), exam]); setSnapshot(current => ({ ...current, exams: next })); setEditingExam(undefined); setToast('考试已保存'); } catch (error) { setToast(String(error)); }
      }} onDelete={id => { setDeletedExam(exams.find(item => item.id === id)); setSnapshot(current => ({ ...current, exams: current.exams?.filter(item => item.id !== id) })); setEditingExam(undefined); setActivePage('考试'); setToast('考试已删除，可在考试中心撤销'); }} />}</Presence>
      <Presence>{changesOpen && <CourseChangesDialog courses={snapshot.courses} changes={snapshot.courseExceptions ?? []} calendar={calendar}
        onClose={() => setChangesOpen(false)}
        onEdit={change => { const course = snapshot.courses.find(item => item.id === change.courseId); if (course) setOccurrenceOpen({ course, date: change.originalDate }); }}
        onUndo={change => { setSnapshot(current => ({ ...current, courseExceptions: current.courseExceptions?.filter(item => item.courseId !== change.courseId || item.originalDate !== change.originalDate) })); setToast("已撤销这条记录"); }} />}</Presence>
      <Presence>{backupOpen && <ImportBackupDialog snapshot={snapshot} onClose={() => setBackupOpen(false)} onRestore={() => {
        try { const restored = normalizeSnapshot(restoreImportSafetyBackup(snapshot)); setSnapshot(restored); setBackupOpen(false); setSettingsOpen(false); setSelectedId(undefined); setWeek(visibleAcademicWeek(new Date(), resolveAcademicCalendar(normalizeAcademicCalendar(restored)))); setToast("已恢复导入前课表；当前课表已保留为新的回退副本"); }
        catch (error) { setToast(error instanceof Error ? error.message : "恢复失败，未更改课表"); }
      }} />}</Presence>

      <Presence>
      {timetableOpen && (
        <TimetableDialog
          saveState={storageIssue ? 'error' : storageSaving ? 'saving' : 'saved'}
          presets={snapshot.presets}
          activeId={snapshot.activePresetId}
          termStartsOn={snapshot.termStartsOn ?? DEFAULT_TERM_START_KEY}
          teachingStartsOn={snapshot.teachingStartsOn ?? snapshot.termStartsOn ?? DEFAULT_TERM_START_KEY}
          studentGrade={snapshot.studentGrade ?? 1}
          onStudentGradeChange={(studentGrade) => setSnapshot((current) => {
            const suggestion = suggestAcademicCalendar({
              schoolId: current.schoolId,
              academicYear: current.academicYear ?? 2026,
              semester: current.semester ?? 1,
              studentGrade,
            });
            return { ...current, studentGrade, termStartsOn: suggestion.termStartsOn, teachingStartsOn: suggestion.teachingStartsOn };
          })}
          onTermStartChange={(value) => setSnapshot((current) => {
            const termStartsOn = normalizeTermStartKey(value);
            return { ...current, termStartsOn, teachingStartsOn: normalizeTeachingStartKey(current.teachingStartsOn, termStartsOn) };
          })}
          onTeachingStartChange={(value) => setSnapshot((current) => ({
            ...current,
            teachingStartsOn: normalizeTeachingStartKey(value, current.termStartsOn),
          }))}
          onActivate={(id) => setSnapshot((current) => ({ ...current, activePresetId: id }))}
          onChange={updatePreset}
          onCreate={createPreset}
          onClose={() => setTimetableOpen(false)}
        />
      )}
      </Presence>

      <Presence>
      {editingCourse && (
        <CourseEditorDialog
          meeting={editingCourse === "new" ? undefined : editingCourse}
          initialSlot={editingCourse === "new" ? newCourseSlot : undefined}
          maxPeriod={preset.periods.length}
          onSave={saveCourse}
          onDelete={editingCourse === "new" ? undefined : deleteCourse}
          onClose={() => {
            setEditingCourse(undefined);
            setNewCourseSlot(undefined);
          }}
        />
      )}
      </Presence>

      <Presence>{occurrenceOpen && <CourseOccurrenceDialog course={occurrenceOpen.course} date={occurrenceOpen.date} calendar={calendar} preset={preset}
        courses={snapshot.courses} changes={snapshot.courseExceptions}
        existing={snapshot.courseExceptions?.find(change => change.courseId === occurrenceOpen.course.id && change.originalDate === occurrenceOpen.date)}
        onClose={() => setOccurrenceOpen(undefined)}
        onSave={change => {
          setSnapshot(current => ({ ...current, courseExceptions: normalizeCourseExceptions([...(current.courseExceptions ?? []).filter(entry => entry.courseId !== change.courseId || entry.originalDate !== change.originalDate), change]) }));
          setOccurrenceOpen(undefined); setSelectedId(undefined); setToast("已保存本次变更 · 再次点课程可撤销");
        }}
        onUndo={() => {
          setSnapshot(current => ({ ...current, courseExceptions: (current.courseExceptions ?? []).filter(entry => entry.courseId !== occurrenceOpen.course.id || entry.originalDate !== occurrenceOpen.date) }));
          setOccurrenceOpen(undefined); setSelectedId(undefined); setToast("已撤销本次变更，其他周未改变");
        }} />}</Presence>

      <Presence>
      {editingGrade && (
        <GradeEditorDialog
          grade={editingGrade === "new" ? undefined : editingGrade}
          defaultYear={snapshot.academicYear ?? new Date().getFullYear()}
          defaultSemester={snapshot.semester ?? 1}
          onSave={saveGrade}
          onDelete={editingGrade === "new" ? undefined : deleteGrade}
          onClose={() => setEditingGrade(undefined)}
        />
      )}
      </Presence>

      <Presence>
      {importOpen && (
        <ImportWizard
          initialTerm={snapshot.academicYear && snapshot.semester ? { academicYear: snapshot.academicYear, semester: snapshot.semester, studentGrade: snapshot.studentGrade ?? 1, termStartsOn: snapshot.termStartsOn ?? DEFAULT_TERM_START_KEY, teachingStartsOn: snapshot.teachingStartsOn ?? snapshot.termStartsOn ?? DEFAULT_TEACHING_START_KEY } : undefined}
          ref={importWizardRef}
          activeAccountId={snapshot.accountId}
          onClose={() => setImportOpen(false)}
          onStartManual={() => {
            setImportOpen(false);
            openNewCourse();
          }}
          onRestore={(restored) => {
            if (!importWithRecovery("JSON 备份导入前", current => normalizeSnapshot({ ...restored, exams: restored.exams ?? current.exams, studentLife: restored.studentLife ?? current.studentLife }))) return;
            setImportOpen(false);
            setToast(`已恢复 ${restored.courses.length} 条课程记录`);
          }}
          onStartCalendarImport={() => {
            setImportOpen(false);
            setCalendarImportOpen(true);
          }}
          onImported={(school, account, importedCourses, keepLocal, term) => {
            const current = snapshotRef.current;
            const sameScope = current.accountId === account.id && current.schoolId === school.id && current.academicYear === term.academicYear && current.semester === term.semester;
            const sameCalendar = current.termStartsOn === normalizeTermStartKey(term.termStartsOn) && current.teachingStartsOn === normalizeTeachingStartKey(term.teachingStartsOn, term.termStartsOn) && current.studentGrade === term.studentGrade;
            if (sameScope && sameCalendar && current.courses.some(c => c.source === 'school' || c.id.startsWith('zf-'))) {
              if (!importedCourses.length) { setToast('未读取到课程，已保留原课表'); return; }
              const updates = recordSchoolCheck(current, importedCourses, new Date(), true);
              try {
                const studentLife = parseStudentLife({ assignments: current.studentLife?.assignments ?? [], updates });
                setSnapshot(s => ({ ...s, studentLife, lastSyncAt: updates.checkedAt }));
                if (updates.pending) {
                  setSyncPlan(createScheduleSyncPlan(current.courses, studentLife.updates!.pending!.courses, new Date(updates.pending.checkedAt)));
                  setToast('发现课表变化，请确认后应用；原课表仍保留');
                } else {
                  // An unchanged import is a check, not a replacement. Keep local
                  // IDs, assignment links, overrides, colors and reminder choices.
                  setToast(`课表已是最新 · ${importedCourses.length} 条课程无变化`);
                }
                setImportOpen(false); return;
              } catch (error) { setToast(error instanceof Error ? error.message : '课表变更读取失败'); return; }
            }
            const imported = importWithRecovery("教务课表导入前", (current) => {
              const importedIds = new Set(importedCourses.map((course) => course.id));
              const localCourses = keepLocal ? current.courses.filter((course) => !importedIds.has(course.id)) : [];
              const sameContext = current.accountId === account.id && current.schoolId === school.id && current.academicYear === term.academicYear && current.semester === term.semester;
              const courseIds = new Set([...localCourses, ...importedCourses].map(course => course.id));
              const courseExceptions = sameContext ? current.courseExceptions?.filter(change => courseIds.has(change.courseId)) : [];
              return { ...current, studentLife: { assignments: (current.studentLife?.assignments ?? []).map(t => sameContext ? t : { ...t, courseId: undefined }) }, courseExceptions, schoolName: school.name, schoolId: school.id, accountId: account.id, academicYear: term.academicYear, semester: term.semester, studentGrade: term.studentGrade, termStartsOn: normalizeTermStartKey(term.termStartsOn), teachingStartsOn: normalizeTeachingStartKey(term.teachingStartsOn, term.termStartsOn), lastSyncAt: new Date().toISOString(), courses: [...localCourses, ...importedCourses] };
            });
            if (!imported) return;
            setImportOpen(false);
            setToast(`已从${school.name}导入 ${importedCourses.length} 条课程`);
          }}
        />
      )}
      </Presence>

      <Presence>
      {calendarImportOpen && (
        <CalendarImportDialog
          preset={preset}
          currentTermStartsOn={snapshot.termStartsOn ?? DEFAULT_TERM_START_KEY}
          hasExistingCourses={hasCourses}
          onClose={() => setCalendarImportOpen(false)}
          onImport={(courses, termStartsOn, mode) => {
            const imported = importWithRecovery("日历文件导入前", (current) => {
              const replace = mode === "replace";
              return {
                ...current,
                schoolName: replace || !current.schoolName ? "日历导入" : current.schoolName,
                termStartsOn,
                teachingStartsOn: replace || current.courses.length === 0 ? termStartsOn : current.teachingStartsOn,
                courses: replace ? courses : mergeIcsCourses(current.courses, courses),
                courseExceptions: replace ? [] : current.courseExceptions,
              };
            });
            if (!imported) return;
            setCalendarImportOpen(false);
            setActivePage("课表");
            setSelectedId(undefined);
            setToast(`已从日历${mode === "replace" ? "导入" : "合并"} ${courses.length} 门课程`);
          }}
        />
      )}
      </Presence>

      <Presence>{exportOpen && (
        <ExportDialog
          snapshot={snapshot}
          preset={preset}
          calendar={calendar}
          week={week}
          onClose={() => setExportOpen(false)}
          onExported={(message) => setToast(message)}
          onPrint={() => {
            setExportOpen(false);
            window.setTimeout(() => window.print(), 240);
          }}
        />
      )}

      </Presence>
      <Presence>{syncPlan && <SyncReviewDialog key={JSON.stringify(syncPlan)} plan={syncPlan} onClose={() => setSyncPlan(undefined)} onApply={applySyncChoices} />}</Presence>

      <Presence>{toast && <Snackbar message={toast} onClose={() => setToast(undefined)} />}</Presence>
    </div>
  );
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}
