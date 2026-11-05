import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CourseDetails } from "./components/CourseDetails";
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
import { ExamEditorDialog } from "./components/ExamEditorDialog";
import { ExamsPage } from "./components/ExamsPage";
import { ExamCalendarImportDialog } from './components/ExamCalendarImportDialog';
import { mergeExams, parseExams, type ExamRecord } from "./exams/exams";
import { buildExamReminders } from "./exams/examReminders";
import "./exams/exams.css";
import { SelectionAssistantPage } from "./components/SelectionAssistantPage";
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
import { resolveSchoolLoginUrl } from "./importing/schoolCatalog";
import { resolveAppBackDestination } from "./navigation/backNavigation";
import { installAndroidBackHandler, returnToAndroidHome } from "./platform/androidBack";
import { createRootBackGate, ROOT_BACK_HINT, ROOT_BACK_WINDOW_MS } from './navigation/rootBack';
import { fetchPortalResource, fetchSchoolSchedule, getSchoolLoginStatus, isTauriRuntime, loadScheduleSnapshot, openSchoolLogin, prepareSchoolSession, probePortalClock, readPortalPageSnapshot, saveScheduleSnapshot, submitPortalRequest, type SchoolLoginRequest } from "./platform/tauriBridge";
import { clearScheduledCourseNotifications, clearScheduledSelectionNotifications, ensureNotificationPermission, replaceScheduledCourseNotifications, replaceScheduledSelectionNotifications, sendReminderTestNotification } from "./platform/notifications";
import { getRuntimeCapabilities } from "./platform/runtime";
import { buildReminderSchedule, normalizeReminderSettings } from "./reminders/reminderSchedule";
import { applySeatPayload, expireSelectionSchedule, markSelectionScheduleTriggered, nextMonitorDelaySeconds, normalizeSelectionAssistant, recordMonitorFailure, selectionSchedulePhase } from "./selection/selectionAssistant";
import { defaultAutoGrabConfig, emptyGrabRun, renderSubmitBody, type GrabRunState } from "./selection/autoGrab";
import { startAutoGrab, type GrabRunnerHandle, type GrabTransport } from "./selection/autoGrabRunner";
import { calibrateClock, formatSkew, type ClockProbeResult } from "./selection/clockSync";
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

const STORAGE_KEY = "kezhi.schedule.prototype.v2";
const THEME_KEY = "kezhi.appearance.theme";
function normalizeSnapshot(snapshot: ScheduleSnapshot): ScheduleSnapshot {
  return { ...snapshot, studentLife: parseStudentLife(snapshot.studentLife), exams: parseExams(snapshot.exams), courseExceptions: normalizeCourseExceptions(snapshot.courseExceptions), ...normalizeAcademicCalendar(snapshot), reminderSettings: normalizeReminderSettings(snapshot.reminderSettings), selectionAssistant: normalizeSelectionAssistant(snapshot.selectionAssistant), grades: normalizeGrades(snapshot.grades) };
}

function saveCompatibilitySnapshot(snapshot: ScheduleSnapshot): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}
type AppTheme = "light" | "dark";
type PrimaryPage = "课表" | "今天" | "选课" | "成绩" | "考试";

function initialSnapshot(): ScheduleSnapshot {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return normalizeSnapshot(JSON.parse(saved) as ScheduleSnapshot);
  } catch {
    // A corrupt prototype snapshot should never prevent the app from opening.
  }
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
  const [snapshot, setSnapshot] = useState<ScheduleSnapshot>(initialSnapshot);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [lifeOpen, setLifeOpen] = useState<'departure' | 'assignments' | 'updates'>();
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
  const autoRefreshAttempt = useRef({ scope: '', at: 0 });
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
  const [storageBackend, setStorageBackend] = useState<"loading" | "sqlite" | "local">(() => isTauriRuntime() ? "loading" : "local");
  const [theme, setTheme] = useState<AppTheme>(initialTheme);
  const syncInFlight = useRef(false);
  const reminderSyncGeneration = useRef(0);
  const reminderSyncQueue = useRef<Promise<void>>(Promise.resolve());
  const selectionMonitorInFlight = useRef(false);
  const selectionScheduleNotificationRef = useRef("");
  const autoGrabHandleRef = useRef<GrabRunnerHandle | undefined>(undefined);
  const autoGrabArmedRef = useRef("");
  const [grabRun, setGrabRun] = useState<GrabRunState>(() => emptyGrabRun());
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
  const courseWidget = useCourseWidget(capabilities.platform === 'android' && storageBackend !== 'loading', effectiveCourses, calendar, preset);
  useWidgetNavigation(capabilities.platform === 'android' && storageBackend !== 'loading' && !editingCourse && !editingGrade && !editingExam && !importOpen && !occurrenceOpen, target => {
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
  const selectionAssistant = normalizeSelectionAssistant(snapshot.selectionAssistant);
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
  const isLocalSchedule = snapshot.schoolName === "本地课表";
  const termLabel = snapshot.academicYear && snapshot.semester
    ? `${snapshot.academicYear}–${snapshot.academicYear + 1} 第${snapshot.semester === 1 ? "一" : "二"}学期`
    : "尚未选择学期";

  appBackHandlerRef.current = () => {
    if (returningHome.current) return;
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
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // The active theme still applies even if storage is unavailable.
    }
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
    if (!isTauriRuntime()) return;

    let cancelled = false;
    const initializeStorage = async () => {
      try {
        const stored = await loadScheduleSnapshot();
        if (cancelled) return;
        if (stored) {
          setSnapshot(normalizeSnapshot(stored));
        } else {
          await saveScheduleSnapshot(snapshot);
        }
        if (!cancelled) setStorageBackend("sqlite");
      } catch (error) {
        if (cancelled) return;
        setStorageBackend("local");
        setToast(`SQLite 初始化失败，已使用兼容存储：${error instanceof Error ? error.message : String(error)}`);
      }
    };
    void initializeStorage();
    return () => { cancelled = true; };
    // Only the first in-memory snapshot is used as a migration source.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (storageBackend === "loading") return;
    const timeout = window.setTimeout(() => {
      if (storageBackend === "sqlite") {
        void saveScheduleSnapshot(snapshot).catch((error) => {
          const fallbackSaved = saveCompatibilitySnapshot(snapshot);
          setStorageBackend("local");
          setToast(fallbackSaved
            ? `SQLite 保存失败，已切换兼容存储：${error instanceof Error ? error.message : String(error)}`
            : `本地保存失败，请立即导出备份：${error instanceof Error ? error.message : String(error)}`);
        });
      } else {
        if (!saveCompatibilitySnapshot(snapshot)) setToast("本地保存失败，请立即导出 JSON 备份");
      }
    }, 220);
    return () => window.clearTimeout(timeout);
  }, [snapshot, storageBackend]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(undefined), toast === ROOT_BACK_HINT ? ROOT_BACK_WINDOW_MS : 2800);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    if (storageBackend === "loading" || !capabilities.native) return;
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
  }, [calendar, capabilities.native, preset, reminderSettings.enabled, reminderSettings.defaultMinutes, effectiveCourses, exams, assignments, storageBackend]);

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
    if (snapshot.schoolId !== 'ndnu') {
      if (interactive) {
        setImportOpen(true);
        setToast('该学校暂需在内置浏览器登录后读取课表；导入时会比较变更，原课表保持不变');
      }
      return;
    }
    syncInFlight.current = true;
    setSyncing(true);
    try {
      // Android reads a valid session first, then uses its native encrypted vault.
      // Never expose the saved password to React or open a login page automatically.
      if (capabilities.platform !== 'android') {
      const loginRequest = { schoolId: snapshot.schoolId, accountId: snapshot.accountId };
      await prepareSchoolSession(loginRequest);
      let authenticated = false;
      const attempts = capabilities.schoolLogin === "embedded-window" ? 180 : 4;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        await delay(650);
        const status = await getSchoolLoginStatus(loginRequest);
        if (status.authenticated) {
          authenticated = true;
          break;
        }
        if (!status.windowOpen) break;
      }
      if (!authenticated) {
        if (syncScope(snapshotRef.current) === requestScope) setSnapshot(current => syncScope(current) === requestScope ? { ...current, studentLife: { assignments: current.studentLife?.assignments ?? [], updates: { ...(current.studentLife?.updates?.scope === requestScope ? current.studentLife.updates : { scope: requestScope, history: [] }), error: '学校登录已过期或需要验证，请重新登录后检查。' } } } : current);
        if (interactive) {
          setImportOpen(true);
          setToast("学校登录已过期，请重新登录后导入");
        }
        return;
      }
      }
      const payload = await fetchSchoolSchedule({
        schoolId: snapshot.schoolId,
        accountId: snapshot.accountId,
        academicYear: snapshot.academicYear,
        semester: snapshot.semester,
      });
      const official = parseZhengfangSchedule(payload.rows);
      if (!official.courses.length) throw new Error('本次未读取到有效课程，为避免误删，已保留原课表。请在学校页面核对后重新导入。');
      if (official.warnings.length) throw new Error('部分官网课程无法完整识别，本次检查未覆盖课表。请在学校页面核对后重新导入。');
      const recommendation = suggestAcademicCalendar({
        schoolId: snapshot.schoolId,
        academicYear: snapshot.academicYear,
        semester: snapshot.semester,
        studentGrade: snapshot.studentGrade,
      });
      const aligned = alignImportedWeeks(official.courses, recommendation.importWeekOffset);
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
        if (/登录|会话|窗口/.test(message)) setImportOpen(true);
        setToast(message);
      }
    } finally {
      syncInFlight.current = false;
      setSyncing(false);
    }
  };

  const handleSync = () => syncFromSchool(true);

  useEffect(() => {
    if (storageBackend === "loading" || !autoScheduleRefresh || !capabilities.native || importOpen) return;
    if (snapshot.schoolId !== 'ndnu' || !snapshot.accountId || !snapshot.academicYear || !snapshot.semester) return;
    const lastSync = snapshot.lastSyncAt ? Date.parse(snapshot.lastSyncAt) : 0;
    const stale = !Number.isFinite(lastSync) || Date.now() - lastSync >= 15 * 60 * 1000;
    const check = () => {
      if (document.visibilityState !== 'visible' || syncInFlight.current) return;
      const previous = autoRefreshAttempt.current;
      if (previous.scope === currentSyncScope && Date.now() - previous.at < 30 * 60 * 1000) return;
      autoRefreshAttempt.current = { scope: currentSyncScope, at: Date.now() };
      void syncFromSchool(false);
    };
    const timeout = stale ? window.setTimeout(check, 1800) : undefined;
    const interval = window.setInterval(check, 30 * 60 * 1000);
    const resume = () => { const success = snapshotRef.current.lastSyncAt ? Date.parse(snapshotRef.current.lastSyncAt) : 0; if (!success || Date.now() - success >= 30 * 60 * 1000) check(); };
    document.addEventListener('visibilitychange', resume);
    return () => {
      if (timeout) window.clearTimeout(timeout);
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', resume);
    };
    // This startup check intentionally keys only on the persisted connection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageBackend, currentSyncScope, snapshot.lastSyncAt, autoScheduleRefresh, importOpen]);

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

  const portalRequest = (url: string): SchoolLoginRequest => {
    const school = resolveSchoolLoginUrl(url);
    if (!school?.loginUrl) throw new Error("请输入有效的 HTTPS 教务系统网址");
    return {
      schoolId: school.id,
      accountId: snapshot.accountId ?? "selection-default",
      loginUrl: school.loginUrl,
      purpose: "selection",
    };
  };

  const openSelectionPortal = async (url: string) => {
    await openSchoolLogin(portalRequest(url));
  };

  const readSelectionPortal = async (url: string) => readPortalPageSnapshot(portalRequest(url));

  const fetchSelectionResource = async (portalUrl: string, endpointUrl: string) => {
    const payload = await fetchPortalResource({ ...portalRequest(portalUrl), endpointUrl });
    return payload.body;
  };

  const grabClockEndpoint = useCallback(() => selectionAssistant.adapter?.monitorEndpoint
    ?? selectionAssistant.adapter?.entryUrl
    ?? selectionAssistant.portalUrl, [selectionAssistant.adapter?.entryUrl, selectionAssistant.adapter?.monitorEndpoint, selectionAssistant.portalUrl]);

  const handleGrabRun = useCallback((next: GrabRunState) => {
    setGrabRun(next);
    const terminal = next.status === "done" || next.status === "stopped";
    if (!terminal && !next.successIds.length) return;
    setSnapshot((current) => {
      const assistant = normalizeSelectionAssistant(current.selectionAssistant);
      const changed = next.successIds.filter((id) => assistant.targets.some((target) => target.id === id && target.status !== "submitted"));
      const shouldDisarm = terminal && assistant.autoGrab?.enabled;
      if (!changed.length && !shouldDisarm) return current;
      return {
        ...current,
        selectionAssistant: {
          ...assistant,
          targets: assistant.targets.map((target) => changed.includes(target.id) ? { ...target, status: "submitted" as const, lastMessage: "已自动抢到" } : target),
          autoGrab: shouldDisarm && assistant.autoGrab
            ? { ...assistant.autoGrab, enabled: false }
            : assistant.autoGrab,
        },
      };
    });
  }, []);

  const grabTransport = useMemo<GrabTransport>(() => ({
    submit: async (target, template) => {
      const payload = await submitPortalRequest({
        ...portalRequest(selectionAssistant.portalUrl),
        endpointUrl: template.endpointUrl,
        method: template.method,
        body: renderSubmitBody(template, target),
        contentType: template.contentType,
      });
      return { status: payload.status, body: payload.body };
    },
    probeClock: async () => {
      const result = await probePortalClock({ ...portalRequest(selectionAssistant.portalUrl), endpointUrl: grabClockEndpoint() });
      return {
        sentAt: result.localSentAt,
        receivedAt: result.localReceivedAt,
        serverTimeMs: result.serverDate ? Date.parse(result.serverDate) : undefined,
      };
    },
    prewarm: async () => {
      await prepareSchoolSession(portalRequest(selectionAssistant.portalUrl));
    },
  }), [grabClockEndpoint, selectionAssistant.portalUrl, snapshot.accountId]);

  const startAutoGrabRun = useCallback((immediate: boolean) => {
    if (!capabilities.native) {
      setToast("自动抢课需要 Windows 或 Android 原生版");
      return;
    }
    const assistant = normalizeSelectionAssistant(snapshot.selectionAssistant);
    const config = assistant.autoGrab;
    if (!config?.template?.endpointUrl) {
      setToast("请先在第 5 步填写提交接口地址和参数模板");
      return;
    }
    if (!immediate && !config.startsAt) {
      setToast("请先设置开抢时间");
      return;
    }
    if (!assistant.targets.length) {
      setToast("请先添加要抢的课程");
      return;
    }
    autoGrabHandleRef.current?.stop();
    setGrabRun(emptyGrabRun(config.clockOffsetMs));
    setSnapshot((current) => ({
      ...current,
      selectionAssistant: { ...normalizeSelectionAssistant(current.selectionAssistant), autoGrab: { ...config, enabled: !immediate } },
    }));
    autoGrabHandleRef.current = startAutoGrab({
      config,
      targets: assistant.targets,
      transport: grabTransport,
      onRun: handleGrabRun,
      onNotice: setToast,
      immediate,
    });
    setToast(immediate
      ? "正在立即试跑；本次会向学校提交真实选课请求，但不会保存为定时任务"
      : "自动抢课已部署，到点会自动提交；请保持应用在前台运行");
  }, [capabilities.native, grabTransport, handleGrabRun, snapshot.selectionAssistant]);

  const stopAutoGrabRun = useCallback(() => {
    autoGrabHandleRef.current?.stop("已手动停止");
    autoGrabHandleRef.current = undefined;
    setSnapshot((current) => {
      const assistant = normalizeSelectionAssistant(current.selectionAssistant);
      if (!assistant.autoGrab?.enabled) return current;
      return { ...current, selectionAssistant: { ...assistant, autoGrab: { ...assistant.autoGrab, enabled: false } } };
    });
  }, []);

  const calibrateGrabClock = useCallback(async () => {
    if (!capabilities.native) {
      setToast("校时需要 Windows 或 Android 原生版");
      return;
    }
    try {
      const samples: ClockProbeResult[] = [];
      for (let index = 0; index < 3; index += 1) {
        const result = await probePortalClock({ ...portalRequest(selectionAssistant.portalUrl), endpointUrl: grabClockEndpoint() });
        samples.push({
          sentAt: result.localSentAt,
          receivedAt: result.localReceivedAt,
          serverTimeMs: result.serverDate ? Date.parse(result.serverDate) : undefined,
        });
        if (index < 2) await new Promise((resolve) => setTimeout(resolve, 300));
      }
      const calibration = calibrateClock(samples);
      if (calibration.source !== "server-date") {
        setToast("没能读到学校服务器时间，请先在原生版里登录并打开选课页");
        return;
      }
      setSnapshot((current) => {
        const assistant = normalizeSelectionAssistant(current.selectionAssistant);
        return {
          ...current,
          selectionAssistant: {
            ...assistant,
            autoGrab: {
              ...(assistant.autoGrab ?? defaultAutoGrabConfig()),
              clockOffsetMs: calibration.offsetMs,
              clockCalibratedAt: calibration.calibratedAt,
              autoCalibrate: true,
            },
          },
        };
      });
      setToast(`已按学校服务器时间校准：${formatSkew(calibration.offsetMs)}（往返 ${calibration.rttMs} 毫秒）`);
    } catch (error) {
      setToast(`校时失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }, [capabilities.native, grabClockEndpoint, selectionAssistant.portalUrl]);

  useEffect(() => {
    const assistant = selectionAssistant;
    const endpoint = assistant.adapter?.monitorEndpoint;
    if (!capabilities.native || !assistant.monitorEnabled || !endpoint || !assistant.portalUrl || assistant.targets.length === 0) return;
    const wait = nextMonitorDelaySeconds(assistant.intervalSeconds, assistant.consecutiveFailures) * 1000;
    const timer = window.setTimeout(() => {
      if (selectionMonitorInFlight.current) return;
      selectionMonitorInFlight.current = true;
      void fetchSelectionResource(assistant.portalUrl, endpoint)
        .then((body) => {
          const result = applySeatPayload(assistant, body);
          setSnapshot((current) => ({ ...current, selectionAssistant: applySeatPayload(normalizeSelectionAssistant(current.selectionAssistant), body).state }));
          if (result.availableCount) setToast(`选课助手发现 ${result.availableCount} 门课程有余量，请前往官方页面确认`);
        })
        .catch((error) => {
          const message = error instanceof Error ? error.message : String(error);
          setSnapshot((current) => ({ ...current, selectionAssistant: recordMonitorFailure(normalizeSelectionAssistant(current.selectionAssistant), message) }));
        })
        .finally(() => { selectionMonitorInFlight.current = false; });
    }, wait);
    return () => window.clearTimeout(timer);
    // Polling is rescheduled whenever the persisted monitor state changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capabilities.native, selectionAssistant.adapter?.monitorEndpoint, selectionAssistant.consecutiveFailures, selectionAssistant.intervalSeconds, selectionAssistant.monitorEnabled, selectionAssistant.portalUrl, selectionAssistant.targets.length]);

  useEffect(() => {
    if (!capabilities.native) return;
    const schedule = selectionAssistant.schedule;
    const signature = schedule?.status === "scheduled" ? `${schedule.startsAt}:${schedule.preflightMinutes}` : "";
    if (selectionScheduleNotificationRef.current === signature) return;
    selectionScheduleNotificationRef.current = signature;
    const operation = schedule?.status === "scheduled"
      ? replaceScheduledSelectionNotifications(new Date(schedule.startsAt), schedule.preflightMinutes)
      : clearScheduledSelectionNotifications();
    void operation.catch((error) => setToast(`选课定时提醒设置失败：${error instanceof Error ? error.message : String(error)}`));
  }, [capabilities.native, selectionAssistant.schedule?.preflightMinutes, selectionAssistant.schedule?.startsAt, selectionAssistant.schedule?.status]);

  useEffect(() => {
    const assistant = selectionAssistant;
    const schedule = assistant.schedule;
    if (!capabilities.native || !schedule || schedule.status !== "scheduled" || !assistant.portalUrl) return;
    let cancelled = false;
    let timer: number | undefined;

    const waitForStart = () => {
      if (cancelled) return;
      const phase = selectionSchedulePhase(schedule);
      if (phase === "expired") {
        setSnapshot((current) => ({ ...current, selectionAssistant: expireSelectionSchedule(normalizeSelectionAssistant(current.selectionAssistant)) }));
        setToast("选课预约已经过期，请重新设置时间");
        return;
      }
      const remaining = Date.parse(schedule.startsAt) - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(waitForStart, Math.min(remaining, 60_000));
        return;
      }

      setSnapshot((current) => ({ ...current, selectionAssistant: markSelectionScheduleTriggered(normalizeSelectionAssistant(current.selectionAssistant)) }));
      const endpoint = assistant.adapter?.monitorEndpoint;
      const entryUrl = assistant.adapter?.entryUrl || assistant.portalUrl;
      const fetchTask = endpoint ? fetchSelectionResource(assistant.portalUrl, endpoint) : Promise.resolve<string | undefined>(undefined);
      const openTask = openSelectionPortal(entryUrl);
      void Promise.allSettled([fetchTask, openTask]).then(([checked, opened]) => {
        if (cancelled) return;
        const capturedResult = checked.status === "fulfilled" && checked.value
          ? applySeatPayload(markSelectionScheduleTriggered(assistant), checked.value)
          : undefined;
        const availableCount = capturedResult?.availableCount ?? 0;
        setSnapshot((current) => {
          let next = markSelectionScheduleTriggered(normalizeSelectionAssistant(current.selectionAssistant));
          if (checked.status === "fulfilled" && checked.value) {
            const result = applySeatPayload(next, checked.value);
            next = result.state;
          } else if (checked.status === "rejected") {
            next = recordMonitorFailure(next, checked.reason instanceof Error ? checked.reason.message : String(checked.reason));
          }
          return { ...current, selectionAssistant: next };
        });
        if (availableCount) setToast(`预约已触发：发现 ${availableCount} 门课程有余量，请立即在官网确认`);
        else if (opened.status === "fulfilled") setToast("预约已触发，已快速打开学校官方选课页面");
        else setToast(`预约已触发，但页面打开失败：${opened.reason instanceof Error ? opened.reason.message : String(opened.reason)}`);
      });
    };

    waitForStart();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
    // The timer owns its minute-by-minute wakeups until the persisted schedule changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capabilities.native, selectionAssistant.schedule?.startsAt, selectionAssistant.schedule?.status]);

  // 应用重启后仍然记得已经部署过的抢课任务，只要时间还没过就自动重新武装。
  useEffect(() => {
    if (!capabilities.native) return;
    const config = selectionAssistant.autoGrab;
    if (!config?.enabled || !config.startsAt || !config.template?.endpointUrl) return;
    if (Date.parse(config.startsAt) < Date.now() - 5 * 60_000) return;
    const signature = `${config.startsAt}:${config.prewarmMinutes}:${config.template.endpointUrl}`;
    if (autoGrabArmedRef.current === signature) return;
    autoGrabArmedRef.current = signature;
    startAutoGrabRun(false);
    // The runner owns its own timers after deployment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capabilities.native, selectionAssistant.autoGrab?.enabled, selectionAssistant.autoGrab?.startsAt, selectionAssistant.autoGrab?.prewarmMinutes, selectionAssistant.autoGrab?.template?.endpointUrl]);

  useEffect(() => () => autoGrabHandleRef.current?.stop(), []);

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

  const pageTitle = activePage === "课表" ? "我的课表" : activePage === "今天" ? "今天" : activePage === "选课" ? "选课助手" : activePage === "考试" ? "考试" : "成绩";
  const pageContext = activePage === "课表" ? (hasCourses ? `第 ${week} 周` : "等待导入") : activePage === "今天" ? "每日安排" : activePage === "选课" ? "学校页面学习" : `${activePage === '考试' ? exams.length : grades.length} 条记录`;
  const pageStatus = activePage === '考试' ? (exams.length ? '仅本机' : '待录入') : activePage === '今天' && exams.length && !hasCourses ? '本地' : activePage === "选课" ? (selectionAssistant.monitorEnabled ? "监控中" : selectionAssistant.adapter ? "已学习" : "待配置") : activePage === "成绩" ? (grades.length ? "仅本机" : "待录入") : isLocalSchedule ? "本地" : hasCourses ? "进行中" : "待导入";
  const schedulePage = activePage === "课表" || activePage === "今天";

  return (
    <div className="app-shell" data-page={activePage}>
      <BackgroundLayer />
      <InteractionFeedback />
      <Presence>{groupsOpen && <Suspense fallback={null}><GroupsDialog ref={groupsRef} controller={groups} own={snapshot} onClose={() => setGroupsOpen(false)} /></Suspense>}</Presence>

      <Sidebar
        active={settingsOpen ? "设置" : activePage === '考试' ? '今天' : activePage}
        schoolName={snapshot.schoolName}
        onNavigate={(item) => {
          if (item === "设置") setSettingsOpen(true);
          else if (item === "课表" || item === "今天" || item === "选课" || item === "成绩") {
            setSelectedId(undefined);
            setEditingGrade(undefined);
            setActivePage(item as PrimaryPage);
          } else setToast(`${item}模块已加入开发路线图`);
        }}
      />

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-heading">
            <div className="breadcrumb"><span>{isLocalSchedule ? "自定义课表" : termLabel}</span><i />{pageContext}</div>
            <div className="title-row">
              <h1>{pageTitle}</h1>
              <span className={`term-status ${(activePage === "成绩" ? grades.length : activePage === "选课" ? selectionAssistant.adapter : hasCourses) ? "" : "waiting"}`}>{pageStatus}</span>
            </div>
          </div>
          <div className="top-actions">
            {schedulePage && <button className="soft-button export-action" onClick={() => hasCourses ? setExportOpen(true) : setToast("请先导入或手动添加课程")}><Icon name="download" />导出</button>}
            {schedulePage && <button className="soft-button import-action" onClick={() => setImportOpen(true)}><Icon name="upload" /><span>导入</span></button>}
            <button className="soft-button theme-toggle" onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")} aria-label={theme === "dark" ? "切换亮色主题" : "切换暗色主题"} title={theme === "dark" ? "切换亮色主题" : "切换暗色主题"}><Icon name={theme === "dark" ? "sun" : "moon"} /><span>{theme === "dark" ? "亮色" : "暗色"}</span></button>
            {schedulePage && <button className="primary-button create-action" aria-label="新建课程" onClick={() => openNewCourse()}><Icon name="plus" /><span>新建课程</span></button>}
          </div>
        </header>

        {releaseCheck.newRelease && <button className="release-available-banner soft-button" onClick={() => setUpdateOpen(true)}><Icon name="download" />课织 {releaseCheck.newRelease.version} 可更新 · 查看说明</button>}
        {schedulePage && <nav className="student-life-launches" aria-label="学习快捷入口">
          <button className={`soft-button manual-schedule-update ${syncing ? 'syncing' : ''}`} disabled={syncing || storageBackend === 'loading'} aria-label="一键更新课表" aria-busy={syncing} title={syncUpdates?.checkedAt ? `上次成功检查：${new Date(syncUpdates.checkedAt).toLocaleString('zh-CN')}；有变化时逐项确认` : '读取官网课表，有变化时逐项确认'} onClick={() => void handleSync()}><Icon name="refresh" />{syncing ? '更新中…' : '更新课表'}</button>
          <button className="soft-button" disabled={storageBackend === 'loading'} onClick={() => setLifeOpen('departure')}><Icon name="location" />出门上课</button>
          <button className="soft-button" disabled={storageBackend === 'loading'} onClick={() => setLifeOpen('updates')}><Icon name="bell" />课表变更{pendingSyncPlan?.changes.length ? <b>{pendingSyncPlan.changes.length}</b> : syncUpdates?.error ? <b aria-label="检查未成功">!</b> : null}</button>
          <button className="soft-button" disabled={storageBackend === 'loading'} onClick={() => setLifeOpen('assignments')}><Icon name="book" />作业{assignments.some(t => !t.completedAt) && <b>{assignments.filter(t => !t.completedAt).length}</b>}</button>
        </nav>}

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
                <button className="soft-button groups-launch" onClick={() => setGroupsOpen(true)}><Icon name="person" />多人</button>
                <button className="preset-button" aria-label={`调整作息 · ${preset.name}`} onClick={() => setTimetableOpen(true)}><Icon name="clock" /><span>{preset.name}</span><Icon name="chevron-right" /></button>
                <div className="segmented"><button className="active">周</button><button onClick={() => setActivePage("今天")}>日</button></div>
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
                <div className="calendar-hint"><span className="hint-dot" />左右滑动切周 · 长按空白格，用箭头调时间后点 ＋ · 淡色为非本周或未开课</div>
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
        ) : activePage === "选课" ? (
          <SelectionAssistantPage
            state={selectionAssistant}
            nativeAvailable={capabilities.native}
            run={grabRun}
            onChange={(next) => setSnapshot((current) => ({ ...current, selectionAssistant: next }))}
            onOpenPortal={openSelectionPortal}
            onReadPortal={readSelectionPortal}
            onFetchResource={fetchSelectionResource}
            onStartAutoGrab={startAutoGrabRun}
            onStopAutoGrab={stopAutoGrabRun}
            onCalibrateClock={calibrateGrabClock}
            onToast={setToast}
          />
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
      <Presence>{lifeOpen === 'updates' && <UpdatesDialog autoRefresh={autoScheduleRefresh} onAutoRefresh={value => { setAutoScheduleRefresh(value); try { localStorage.setItem('kezhi.schedule.auto-refresh', String(value)); } catch { setToast('自动刷新偏好未能写入本机，重启后可能恢复默认'); } }} updates={syncUpdates} count={pendingSyncPlan?.changes.length ?? 0} syncing={syncing} onClose={() => setLifeOpen(undefined)} onReview={() => setSyncPlan(pendingSyncPlan)} onCheck={() => { setLifeOpen(undefined); void handleSync(); }} />}</Presence>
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
