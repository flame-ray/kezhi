import { useSchoolExams } from "./exams/useSchoolExams";
import { UpdateNotice, UpdatePrompt } from "./components/UpdateNotice";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CourseDetails } from "./components/CourseDetails";
import { ScheduleTools, type ScheduleTool } from './components/ScheduleTools';
import { ShareCardDialog } from './components/ShareCardDialog';
import { MorningSky, WeekToolbar } from './components/WeekToolbar';
import { CourseCountdown } from './components/CourseCountdown';
import { BackgroundLayer } from "./backgrounds/BackgroundLayer";
import { AssignmentEditor, AssignmentsDialog, DepartureDialog, UpdatesDialog } from './studentLife/StudentLifeDialogs';
import { parseAssignments, parseStudentLife, syncScope, type Assignment } from './studentLife/studentLife';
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
import { EmptySchedule } from "./components/EmptySchedule";
import { ExportDialog } from "./components/ExportDialog";
import { ImportWizard } from "./components/ImportWizard";
import { SettingsDialog } from "./components/SettingsDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import { useUpdateDialog } from './updates/useUpdateDialog';
import { SchoolConnectionCard } from './components/SchoolConnectionCard';
import { ExamEditorDialog } from "./components/ExamEditorDialog";
import { ExamCalendarImportDialog } from './components/ExamCalendarImportDialog';
import { mergeExams, parseExams, type ExamRecord } from "./exams/exams";
import { useScheduleReminders } from "./reminders/useScheduleReminders";
import "./exams/exams.css";
import { Sidebar } from "./components/Sidebar";
import { SyncReviewDialog } from "./components/SyncReviewDialog";
import { TimetableDialog } from "./components/TimetableDialog";
import { TodayAgenda } from "./components/TodayAgenda";
import { WeekCalendar, type WeekCalendarHandle } from "./components/WeekCalendar";
import { defaultPresets } from "./data/demo";
import { dateForCourse, normalizeAcademicCalendar, resolveAcademicCalendar, suggestAcademicCalendar } from "./domain/academicCalendar";
import { sameLocalDate, visibleAcademicWeek } from "./domain/dayAgenda";
import { MAX_ACADEMIC_WEEK, MIN_ACADEMIC_WEEK, type CourseMeeting, type DayOfWeek, type ScheduleSnapshot, type TimetablePreset } from "./domain/schedule";
import { mergeGrades, normalizeGrades, type GradeRecord } from "./grades/gradeCenter";
import { activePreset, buildWeekView, moveMeeting } from "./domain/scheduleEngine";
import { validateTimetablePreset } from "./domain/timetable";
import { DEFAULT_TEACHING_START_KEY, DEFAULT_TERM_START_KEY, normalizeTeachingStartKey, normalizeTermStartKey } from "./domain/termDate";
import { mergeIcsCourses } from "./importing/icsImport";
import { goBackInDialog } from "./navigation/backNavigation";
import { installAndroidBackHandler, returnToAndroidHome } from "./platform/androidBack";
import { createRootBackGate, ROOT_BACK_HINT, ROOT_BACK_WINDOW_MS } from './navigation/rootBack';
import { useSchoolSync } from './sync/useSchoolSync';
import { useSchedulePersistence } from './persistence/useSchedulePersistence';
import { StorageRecoveryPanel } from './persistence/StorageRecoveryPanel';
import { clearScheduledSelectionNotifications } from "./platform/notifications";
import { getRuntimeCapabilities } from "./platform/runtime";
import { normalizeReminderSettings } from "./reminders/reminderSchedule";
import { normalizeSelectionAssistant } from "./selection/selectionAssistant";
import { Icon } from "./ui/Icon";
import { MotionRegion, Presence } from "./ui/Motion";
import { useWeekFocus } from "./ui/useWeekFocus";
import { InteractionFeedback, Snackbar } from "./ui/Feedback";
import { useCourseWidget } from "./widgets/useCourseWidget";
import { useWidgetNavigation } from "./widgets/useWidgetNavigation";
import { resolveWidgetCourse } from "./widgets/widgetNavigation";
import { dateFromOccurrenceKey } from "./domain/courseExceptions";
import { useGroups } from './groups/useGroups';
const ExamsPage = lazy(() => import('./components/ExamsPage').then(module => ({ default: module.ExamsPage })));
const GradesPage = lazy(() => import('./components/GradesPage').then(module => ({ default: module.GradesPage })));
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
  const { snapshot, setSnapshot, backend: storageBackend, issue: storageIssue, saving: storageSaving, editable: storageReady, canRecoverFromNative, retry: retryStorage, recoverFromNative } = useSchedulePersistence(initialSnapshot, normalizeSnapshot);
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
  const [shareOpen, setShareOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { releaseCheck, updateOpen, setUpdateOpen } = useUpdateDialog(storageReady);
  const [editingExam, setEditingExam] = useState<ExamRecord | 'new'>();
  const [examImportOpen, setExamImportOpen] = useState(false);
  const [deletedExam, setDeletedExam] = useState<ExamRecord>();
  const [changesOpen, setChangesOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const assignments = useMemo(() => snapshot.studentLife?.assignments ?? [], [snapshot.studentLife?.assignments]);
  const [toast, setToast] = useState<string | { message: string; undo: () => void }>();
  useEffect(() => { if (groups.notice) setToast(groups.notice.text); }, [groups.notice]);
  const [theme, setThemeState] = useState<AppTheme>(initialTheme);
  const setTheme = (value: AppTheme | ((current: AppTheme) => AppTheme)) => {
    const next = typeof value === 'function' ? value(theme) : value;
    try { localStorage.setItem(THEME_KEY, next); setThemeState(next); }
    catch { setToast('主题未能保存，请检查本机存储空间后重试'); }
  };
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
    setSettingsOpen(false); setUpdateOpen(undefined); setCampusTarget(undefined);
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
  const grades = useMemo(() => normalizeGrades(snapshot.grades), [snapshot.grades]);
  const exams = useMemo(() => parseExams(snapshot.exams), [snapshot.exams]);
  const {
    currentSyncScope, syncUpdates, pendingSyncPlan, syncPlan, setSyncPlan, reviewKey,
    syncing, syncStage, autoScheduleRefresh, changeAutoRefresh, handleSync, applySyncChoices, reviewImport,
  } = useSchoolSync({
    snapshotRef, setSnapshot, storageReady, importOpen, today, setToast,
    onNeedConnection: () => setImportOpen(true), onSyncError: () => setLifeOpen('updates'),
  });

  const examSync = useSchoolExams({
    snapshotRef, setSnapshot, ready: storageReady, today, autoScheduleRefresh,
    blocked: syncing || importOpen || !!editingExam || examImportOpen || !!updateOpen,
    onConnect: () => setImportOpen(true), notify: setToast,
  });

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
  const reminderSettings = useMemo(() => normalizeReminderSettings(snapshot.reminderSettings), [snapshot.reminderSettings]);
  const hasCourses = snapshot.courses.length > 0;
  const { stage: scheduleStage, expanded: fullWeek, toggle: toggleFullWeek } =
    useWeekFocus(storageReady && hasCourses && activePage === "课表");
  useEffect(() => { rootBackGate.current.reset(); }, [fullWeek]);

  appBackHandlerRef.current = () => {
    if (returningHome.current) return;
    if (goBackInDialog() || weekCalendarRef.current?.cancelDraft()) {
      rootBackGate.current.reset();
      return;
    }
    if (selected) {
      rootBackGate.current.reset();
      setSelectedId(undefined);
    } else if (activePage !== '课表') {
      rootBackGate.current.reset();
      setActivePage(activePage === '考试' ? '今天' : '课表');
    } else if (groupsOpen) {
      // The lazy-loaded dialog may still be mounting.
      setGroupsOpen(false);
    } else if (fullWeek) {
      toggleFullWeek();
    }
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
    const duration = typeof toast === 'object' ? 7000 : toast === ROOT_BACK_HINT ? ROOT_BACK_WINDOW_MS : 2800;
    const timeout = window.setTimeout(() => setToast(undefined), duration);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  const { scheduledReminderCount, toggleReminders, updateCourseReminder, testReminder, changeReminderMinutes } = useScheduleReminders({
    ready: storageReady && capabilities.native,
    courses: effectiveCourses, preset, calendar, reminderSettings, exams, assignments, today, setSnapshot, setToast,
  });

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

  const handleMove = useCallback((id: string, day: DayOfWeek, period: number) => {
    setSnapshot((current) => ({ ...current, courses: moveMeeting(current.courses, id, day, period, preset.periods.length) }));
    setSelectedId(id);
    setSelectedDate(occurrenceDateKey(dateForCourse(calendar, week, day)));
    setToast("课程已移动 · 下次同步时会询问如何合并");
  }, [calendar, week, preset.periods.length, setSnapshot]);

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
    const viewedWeek = editingCourse !== 'new' && selectedDate
      ? visibleAcademicWeek(dateFromOccurrenceKey(selectedDate), calendar)
      : newCourseSlot?.week ?? week;
    const courseWeek = meeting.weeks.includes(viewedWeek) ? viewedWeek : meeting.weeks[0];
    setSelectedDate(occurrenceDateKey(dateForCourse(calendar, courseWeek, meeting.day)));
    setToast("课程已保存到本机");
  };

  const deleteCourse = (id: string) => {
    const { courses, courseExceptions } = snapshot;
    const remaining = courses.filter(course => course.id !== id);
    const exceptions = courseExceptions?.filter(change => change.courseId !== id);
    setSnapshot(current => ({ ...current, courses: remaining, courseExceptions: exceptions }));
    setEditingCourse(undefined);
    setNewCourseSlot(undefined);
    setSelectedId(undefined);
    setToast({ message: "课程已删除", undo: () => {
      const current = snapshotRef.current;
      // Only roll back this deletion. An import, switch or newer course edit invalidates undo.
      if (syncScope(current) !== currentSyncScope || current.courses !== remaining || current.courseExceptions !== exceptions) {
        setToast("课表已变更，无法撤销这次删除");
        return;
      }
      setSnapshot(latest => ({ ...latest, courses, courseExceptions }));
      setToast("已恢复课程和调停课记录");
    } });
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

  const openNewCourse = useCallback((slot?: CourseDraftSlot) => {
    setSelectedId(undefined);
    setNewCourseSlot(slot);
    setEditingCourse("new");
  }, []);

  const selectWeekCourse = useCallback((meeting: CourseMeeting) => {
    setSelectedId(meeting.id);
    setSelectedDate(occurrenceDateKey(dateForCourse(calendar, week, meeting.day)));
  }, [calendar, week]);
  const createWeekCourse = useCallback((day: DayOfWeek, startPeriod: number, endPeriod?: number) => {
    openNewCourse({ day, startPeriod, endPeriod, week });
  }, [openNewCourse, week]);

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

  const pageContext = today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).replace('周', ' 周');
  const schedulePage = activePage === "课表" || activePage === "今天";
  const openTool = (tool: ScheduleTool) => {
    setToolsOpen(false);
    if (tool === 'import') setImportOpen(true);
    else if (tool === 'groups') setGroupsOpen(true);
    else if (tool === 'exams') setActivePage('考试');
    else if (tool === 'export') setExportOpen(true);
    else if (tool === 'share') setShareOpen(true);
    else if (tool === 'timetable') setTimetableOpen(true);
    else setLifeOpen(tool);
  };

  if (storageBackend === 'loading') return <div className="app-shell"><BackgroundLayer /><main className="main-area" aria-busy="true"><p role="status">正在恢复本地课表…</p></main></div>;
  if (!storageReady) return <div className="app-shell"><BackgroundLayer /><main className="main-area"><StorageRecoveryPanel issue={storageIssue} busy={storageSaving} canRecover={canRecoverFromNative} retry={retryStorage} recover={recoverFromNative} /></main></div>;

  const courseDetails = (
    <CourseDetails
      meeting={selected} preset={preset} reminderSettings={reminderSettings}
      onClose={() => setSelectedId(undefined)}
      onEdit={() => selectedBase && setEditingCourse(selectedBase)}
      onOccurrence={openSelectedOccurrence}
      onReminderChange={minutes => selectedBase && updateCourseReminder(selectedBase.id, minutes)}
      onOpenReminderSettings={() => setSettingsOpen(true)}
      onLocation={openCourseLocation}
      onAssignment={course => setEditingAssignment({ course })}
    />
  );

  return (
    <div className="app-shell" data-page={activePage} data-expanded={fullWeek}>
      <MorningSky />
      <BackgroundLayer />
      <InteractionFeedback />
      <Presence>{toolsOpen && <ScheduleTools onClose={() => setToolsOpen(false)} onSelect={openTool} changes={pendingSyncPlan?.changes.length ?? 0} assignments={assignments.filter(t => !t.completedAt).length} />}</Presence>
      <Presence>{shareOpen && <ShareCardDialog snapshot={snapshot} preset={preset} calendar={calendar} week={week} onClose={() => setShareOpen(false)} />}</Presence>
      <Presence>{groupsOpen && <Suspense fallback={null}><GroupsDialog controller={groups} own={snapshot} onClose={() => setGroupsOpen(false)} /></Suspense>}</Presence>

      <Sidebar
        active={activePage === '考试' ? '今天' : activePage}
        settingsOpen={settingsOpen}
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
          <h1 className="page-accessible-title">{activePage}</h1>
          <button className="native-date" aria-label={'回到本周 · ' + pageContext} onClick={() => {
            setActivePage('课表'); changeWeek(currentAcademicWeek);
          }}>
            <Icon name="calendar" /><span>{pageContext}</span>
          </button>
          <div className="top-actions">
            {schedulePage && <button className={`icon-button manual-schedule-update ${syncing ? 'syncing' : ''}`} disabled={syncing || examSync.busy} aria-label="一键更新课表" aria-busy={syncing} title="更新课表" onClick={() => void handleSync()}><Icon name="refresh" /></button>}
            {schedulePage && <button className="icon-button create-action" aria-label="新建课程" title="添加课程" onClick={() => openNewCourse()}><Icon name="plus" /></button>}
            <button className="icon-button schedule-tools-launch" aria-label="课表工具" title="课表工具" aria-haspopup="dialog" onClick={() => setToolsOpen(true)}><Icon name="more" />{(pendingSyncPlan?.changes.length ?? 0) > 0 && <i className="tools-notice-dot" />}</button>
          </div>
        </header>

        {updateOpen !== 'prompt' && releaseCheck.newRelease && <UpdateNotice release={releaseCheck.newRelease}
          onDetails={() => setUpdateOpen('details')} onInstall={capabilities.platform === 'android' ? () => setUpdateOpen('install') : undefined} />}

        {schedulePage && syncing && <p className="refresh-progress life-note" role="status">{syncStage}</p>}
        {schedulePage && examSync.busy && !syncing && (
          <button className="refresh-progress life-note exam-fetch-progress" onClick={() => setActivePage('考试')}>
            <Icon name="refresh" />正在获取教务考试安排<Icon name="chevron-right" />
          </button>
        )}

        <MotionRegion className="page-transition" motionKey={activePage}>
        <Suspense fallback={<p role="status">正在加载…</p>}>
        {activePage === "课表" ? (
          <div ref={scheduleStage} className="view-stage schedule-view-stage" key="schedule">
            {hasCourses && <div className="hero-fold" aria-hidden={fullWeek} inert={fullWeek}>
              <div className="hero-clip">
                <CourseCountdown courses={effectiveCourses} calendar={calendar} preset={preset} onOpen={(course, date) => {
                  changeWeek(visibleAcademicWeek(date, calendar));
                  setSelectedId(course.id);
                  setSelectedDate(occurrenceDateKey(date));
                }} />
              </div>
            </div>}
            <div className="workspace">
              {hasCourses && <div className="focus-hint" aria-hidden="true">
                <i className="focus-bead">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5" />
                  </svg>
                </i>
                <span>下拉全屏</span><strong>松开进入全屏</strong>
              </div>}
              <section className="calendar-panel" data-empty={!hasCourses}>
                <WeekToolbar week={week} view={view} current={currentAcademicWeek} presetName={preset.name}
                  onChange={changeWeek} onCalendar={() => setTimetableOpen(true)} expanded={fullWeek}
                  onExpand={hasCourses ? toggleFullWeek : undefined} />
                <WeekCalendar
                  today={today}
                  view={view}
                  previousView={previousView}
                  nextView={nextView}
                  preset={preset}
                  selectedId={selectedId}
                  canGoPrevious={week > 1}
                  canGoNext={week < MAX_ACADEMIC_WEEK}
                  onSelect={selectWeekCourse}
                  onMove={handleMove}
                  ref={weekCalendarRef}
                  onCreate={createWeekCourse}
                  onChangeWeek={(delta) => changeWeek(week + delta)}
                />
                {!hasCourses && <EmptySchedule onImport={() => setImportOpen(true)} onCreate={() => openNewCourse()} />}
                <p className="page-accessible-title">左右滑动切周，长按空白格添加课程</p>
              </section>
              {courseDetails}
            </div>
          </div>
        ) : activePage === "今天" ? (
          <div className="view-stage today-view-stage" key="today">
            <div className="workspace today-workspace">
              <TodayAgenda exams={exams} assignments={assignments} onOpenAssignments={() => setLifeOpen('assignments')} onOpenExams={() => { setSelectedId(undefined); setActivePage('考试'); }} onEditExam={setEditingExam} courses={effectiveCourses} preset={preset} calendar={calendar} onSelect={(meeting, date) => { setSelectedId(meeting.id); setSelectedDate(occurrenceDateKey(date)); }} onCreate={(day, startPeriod, dateWeek) => openNewCourse({ day, startPeriod, week: dateWeek })} onOpenWeek={(nextWeek) => { changeWeek(nextWeek); setActivePage("课表"); }} />
              {courseDetails}
            </div>
          </div>
        ) : activePage === "考试" ? (
          <ExamsPage examSync={examSync} exams={exams} onImport={()=>setExamImportOpen(true)} onToast={setToast} onEdit={exam => setEditingExam(exam ?? 'new')} onBack={() => setActivePage('今天')} onSettings={() => setSettingsOpen(true)} deleted={deletedExam} onUndo={() => {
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
        </Suspense>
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
          onCheckUpdate={() => setUpdateOpen('details')}
          onOpenExams={() => { setSettingsOpen(false); setSelectedId(undefined); setActivePage('考试'); }}
          onOpenChanges={() => setChangesOpen(true)}
          onOpenBackup={() => setBackupOpen(true)}
          onOpenExport={() => { setSettingsOpen(false); setExportOpen(true); }}
          settings={reminderSettings}
          scheduledCount={scheduledReminderCount}
          nativeNotifications={capabilities.native}
          onToggleReminders={toggleReminders}
          onDefaultMinutesChange={changeReminderMinutes}
          onTestNotification={testReminder}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      </Presence>

      <Presence>
        {updateOpen === 'prompt'
          ? releaseCheck.newRelease && <UpdatePrompt release={releaseCheck.newRelease} onLater={() => setUpdateOpen(undefined)}
              onDetails={() => setUpdateOpen('details')} onInstall={() => setUpdateOpen('install')} />
          : updateOpen && <UpdateDialog releaseCheck={releaseCheck} startImmediately={updateOpen === 'install'} onClose={() => setUpdateOpen(undefined)} />}
      </Presence>
      <Presence>{lifeOpen === 'departure' && <DepartureDialog courses={effectiveCourses} preset={preset} calendar={calendar} tasks={assignments} schoolId={snapshot.schoolId} onClose={() => setLifeOpen(undefined)} onAssignments={() => setLifeOpen('assignments')} onLocation={course => {
        if (snapshot.schoolId === 'ndnu') openCourseLocation(course);
        else setToast(`当前学校地图尚未收录 · 教室：${course.location}`);
      }} />}</Presence>
      <Presence>{lifeOpen === 'assignments' && <AssignmentsDialog tasks={assignments} onClose={() => setLifeOpen(undefined)} onEdit={task => setEditingAssignment({ task })} onToggle={id => setSnapshot(current => ({ ...current, studentLife: { ...current.studentLife, assignments: (current.studentLife?.assignments ?? []).map(t => t.id === id ? { ...t, completedAt: t.completedAt ? undefined : new Date().toISOString() } : t) } }))} />}</Presence>
      <Presence>{lifeOpen === 'updates' && <UpdatesDialog connection={<SchoolConnectionCard snapshot={snapshot} busy={syncing} onManage={() => { setLifeOpen(undefined); setImportOpen(true); }} />} autoRefresh={autoScheduleRefresh} onAutoRefresh={changeAutoRefresh} updates={syncUpdates} count={pendingSyncPlan?.changes.length ?? 0} syncing={syncing} onClose={() => setLifeOpen(undefined)} onReview={() => setSyncPlan(pendingSyncPlan)} onCheck={() => { setLifeOpen(undefined); void handleSync(); }} />}</Presence>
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
          onImported={(school, account, importedCourses, keepLocal, term, autoExams) => {
            const finishImport = () => {
              setImportOpen(false);
              examSync.afterImport({
                schoolId: school.id, accountId: account.id, academicYear: term.academicYear, semester: term.semester,
              }, autoExams);
            };
            const current = snapshotRef.current;
            const sameScope = current.accountId === account.id && current.schoolId === school.id && current.academicYear === term.academicYear && current.semester === term.semester;
            const sameCalendar = current.termStartsOn === normalizeTermStartKey(term.termStartsOn) && current.teachingStartsOn === normalizeTeachingStartKey(term.teachingStartsOn, term.termStartsOn) && current.studentGrade === term.studentGrade;
            if (sameScope && sameCalendar && current.courses.some(c => c.source === 'school' || c.id.startsWith('zf-'))) {
              if (!importedCourses.length) { setToast('未读取到课程，已保留原课表'); return; }
              try { reviewImport(importedCourses); }
              catch (error) { setToast(error instanceof Error ? error.message : '课表变更读取失败'); return; }
              finishImport(); return;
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
            finishImport();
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
      <Presence>{syncPlan && <SyncReviewDialog key={reviewKey} plan={syncPlan} onClose={() => setSyncPlan(undefined)} onApply={applySyncChoices} />}</Presence>

      <Presence>{toast && <Snackbar message={typeof toast === 'string' ? toast : toast.message}
        onUndo={typeof toast === 'object' ? toast.undo : undefined} onClose={() => setToast(undefined)} />}</Presence>
    </div>
  );
}
