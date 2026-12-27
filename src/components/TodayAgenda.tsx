import { useEffect, useLayoutEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { academicPositionForDate, agendaCourseState, coursesForAcademicDate, sameLocalDate, type AgendaCourseState } from "../domain/dayAgenda";
import type { ResolvedAcademicCalendar } from "../domain/academicCalendar";
import { MAX_ACADEMIC_WEEK, MIN_ACADEMIC_WEEK, type CourseMeeting, type DayOfWeek, type TimetablePreset } from "../domain/schedule";
import { alternatingWeekLabel } from "../domain/weekPattern";
import { Icon } from "../ui/Icon";
import { useMinuteClock } from "../ui/useMinuteClock";
import { SwipePager } from "../ui/SwipePager";
import { reducedMotion } from "../ui/Motion";
import { examEnd, examStart, examState, localDateKey, type ExamRecord } from "../exams/exams";
import { DueAssignments } from '../studentLife/StudentLifeDialogs';
import type { Assignment } from '../studentLife/studentLife';
import "./native-agenda.css";

const weekNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const stateLabels = { upcoming: "待上课", active: "上课中", finished: "已结束", scheduled: "已安排", cancelled: "本次停课／已调走" } as const;

interface TodayAgendaProps {
  courses: CourseMeeting[];
  preset: TimetablePreset;
  calendar: ResolvedAcademicCalendar;
  onSelect: (course: CourseMeeting, date: Date) => void;
  onCreate: (day: DayOfWeek, period: number, week?: number) => void;
  onOpenWeek: (week: number) => void;
  exams?: ExamRecord[];
  onOpenExams?: () => void;
  onEditExam?: (exam: ExamRecord) => void;
  assignments?: Assignment[];
  onOpenAssignments?: () => void;
}

export function TodayAgenda({ courses, preset, calendar, onSelect, onCreate, onOpenWeek, exams = [], onOpenExams, onEditExam, assignments = [], onOpenAssignments }: TodayAgendaProps) {
  const now = useMinuteClock();
  // No explicit selection means follow the local day, including after a long sleep.
  const [browsedDate, setBrowsedDate] = useState<Date>();
  const selectedTime = (browsedDate ?? atNoon(now)).getTime();
  const selectedDate = useMemo(() => new Date(selectedTime), [selectedTime]);
  const dateStripRef = useRef<HTMLDivElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const slideFrom = useRef(0);
  const dateStripTimerRef = useRef<number | undefined>(undefined);
  const centerDateStripRef = useRef(true);
  const userScrolling = useRef(false);
  const position = academicPositionForDate(selectedDate, calendar);
  const dayCourses = useMemo(() => coursesForAcademicDate(courses, calendar, selectedDate), [calendar, courses, selectedDate]);
  const dateStrip = useMemo(() => buildDateStrip(calendar.weekOneStartsOn, selectedDate), [calendar.weekOneStartsOn, selectedDate]);
  const isToday = sameLocalDate(selectedDate, now);

  const goToDate = (date: Date, source: "select" | "scroll" | "swipe" = "select") => {
    if (dateStripTimerRef.current !== undefined) window.clearTimeout(dateStripTimerRef.current);
    userScrolling.current = false;
    if (!sameLocalDate(date, selectedDate)) {
      centerDateStripRef.current = source !== "scroll";
      // A swipe already moved the real page under the finger.
      slideFrom.current = source === "swipe" ? 0 : date > selectedDate ? 18 : -18;
    }
    setBrowsedDate(sameLocalDate(date, now) ? undefined : atNoon(date));
  };

  useLayoutEffect(() => {
    if (slideFrom.current && !reducedMotion()) {
      sectionRef.current?.querySelector(".day-pager-page:not([inert]) .today-agenda-list")?.animate([
        { transform: `translateX(${slideFrom.current}px)`, opacity: .45 },
        { transform: "translateX(0)", opacity: 1 },
      ], { duration: 250, easing: "cubic-bezier(.2,.75,.25,1)" });
    }
    slideFrom.current = 0;
    if (!centerDateStripRef.current) { centerDateStripRef.current = true; return; }
    const strip = dateStripRef.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="date"]');
    if (!strip || !active) return;
    userScrolling.current = false;
    strip.scrollTo({
      left: active.offsetLeft - (strip.clientWidth - active.offsetWidth) / 2,
      behavior: strip.dataset.ready === "true" && !reducedMotion() ? "smooth" : "auto",
    });
    strip.dataset.ready = "true";
  }, [selectedDate, dateStrip]);

  useEffect(() => () => {
    if (dateStripTimerRef.current !== undefined) window.clearTimeout(dateStripTimerRef.current);
  }, []);

  const selectCenteredDate = (event: UIEvent<HTMLDivElement>) => {
    // Ignore programmatic centering; otherwise smooth scrolling selects intermediate days.
    if (!userScrolling.current) return;
    if (dateStripTimerRef.current !== undefined) window.clearTimeout(dateStripTimerRef.current);
    const strip = event.currentTarget;
    dateStripTimerRef.current = window.setTimeout(() => {
      if (!userScrolling.current) return;
      const center = strip.scrollLeft + strip.clientWidth / 2;
      let closest: HTMLButtonElement | undefined;
      let distance = Infinity;
      strip.querySelectorAll<HTMLButtonElement>("button[data-date-time]").forEach((button) => {
        const next = Math.abs(button.offsetLeft + button.offsetWidth / 2 - center);
        if (next < distance) { closest = button; distance = next; }
      });
      const timestamp = Number(closest?.dataset.dateTime);
      if (Number.isFinite(timestamp)) goToDate(new Date(timestamp), "scroll");
    }, 160);
  };

  const inTerm = position.week >= MIN_ACADEMIC_WEEK && position.week <= MAX_ACADEMIC_WEEK;
  const courseCount = dayCourses.filter(course => course.status !== "cancelled").length;
  const selectedKey = localDateKey(selectedDate);
  const examCount = exams.filter(exam => exam.date === selectedKey).length;

  const renderDay = (date: Date) => {
    const key = localDateKey(date);
    const dayPosition = academicPositionForDate(date, calendar);
    const dayInTerm = dayPosition.week >= MIN_ACADEMIC_WEEK && dayPosition.week <= MAX_ACADEMIC_WEEK;
    const items: AgendaItem[] = coursesForAcademicDate(courses, calendar, date).map(course => {
      const start = preset.periods.find(period => period.index === course.startPeriod)?.start;
      const end = preset.periods.find(period => period.index === course.endPeriod)?.end;
      const state = agendaCourseState(course, preset, date, now);
      const change = state === "cancelled"
        ? course.occurrence?.kind === "move" ? "本次已调走" : "本次停课"
        : course.occurrence ? "本次调课" : undefined;
      const period = course.startPeriod === course.endPeriod
        ? `第 ${course.startPeriod} 节`
        : `第 ${course.startPeriod}–${course.endPeriod} 节`;
      return {
        id: `course-${course.id}`, title: course.title, color: course.color, start, end,
        state, status: state === "cancelled" ? change : stateLabels[state],
        detail: [state !== "cancelled" && change, period, alternatingWeekLabel(course.weeks)].filter(Boolean).join(" · "),
        place: course.location || "教室待定", teacher: course.teacher,
        open: () => onSelect(course, date),
      };
    });
    for (const exam of exams) {
      if (exam.date !== key) continue;
      const state = now >= examEnd(exam) ? "finished" : now >= examStart(exam) ? "active"
        : sameLocalDate(date, now) ? "upcoming" : "scheduled";
      items.push({
        id: `exam-${exam.id}`, title: exam.title, color: "amber", start: exam.startTime, end: exam.endTime,
        state, status: examState(exam, now), detail: state === "finished" || state === "scheduled" ? "考试" : "",
        place: `${exam.location || "考场待定"}${exam.seat ? ` · 座位 ${exam.seat}` : ""}`,
        open: () => onEditExam?.(exam),
      });
    }
    // Presets and exams use local HH:mm. Keep untimed records in their original period order.
    items.sort((left, right) => (left.start ?? "99:99").localeCompare(right.start ?? "99:99"));
    const current = items.find(item => item.state === "active") ?? items.find(item => item.state === "upcoming");

    return <div className="today-agenda-list">
      {onOpenAssignments && <DueAssignments tasks={assignments} date={key} onOpen={onOpenAssignments} />}
      {items.length ? (
        <div className="agenda-timeline" aria-label={`${formatLongDate(date)}当天安排`} role="group">
          {items.map(item => {
            const next = item === current && item.state === "upcoming";
            const status = next && item.start ? nextLabel(item.start, now) : item.status;
            return <button key={item.id} className={`agenda-course color-${item.color} state-${item.state}`}
              data-current={item === current || undefined} onClick={item.open}>
              <i className="agenda-line" aria-hidden="true" />
              <span className="agenda-course-copy">
                <strong>{item.title}</strong>
                <small>{[status, item.detail || (next ? "考试" : "")].filter(Boolean).join(" · ")}</small>
                <span className="agenda-place"><Icon name="location" />{item.place}
                  {item.teacher && <span><Icon name="person" />{item.teacher}</span>}
                </span>
              </span>
              <span className="agenda-time"><strong>{item.start || "待定"}</strong><small>{item.end}</small></span>
              <Icon name="chevron-right" />
            </button>;
          })}
        </div>
      ) : (
        <div className="today-empty">
          <span><Icon name="today" /></span>
          <h3>{dayInTerm ? "这一天没有课程" : "不在当前学期"}</h3>
          <p>留一点时间，给课表之外的生活。</p>
          <button className="primary-button" onClick={() => onCreate(dayPosition.day, 1, dayInTerm ? dayPosition.week : undefined)}>
            <Icon name="plus" />添加课程
          </button>
        </div>
      )}
      <div className="today-swipe-hint"><Icon name="chevron-left" />左右滑动切换日期<Icon name="chevron-right" /></div>
    </div>;
  };

  return <section ref={sectionRef} className="today-panel page-surface agenda-glass-view native-agenda" aria-label="每日安排">
    <header className="today-hero">
      <h2 className="today-date-title" aria-live="polite" aria-atomic="true"
        aria-label={`${formatLongDate(selectedDate)}，${courseCount} 门课程${examCount ? `，${examCount} 场考试` : ""}`}>
        <span key={selectedKey}><strong>{courseCount}</strong> 门课程</span>
        {examCount > 0 && <span><strong>{examCount}</strong> 场考试</span>}
      </h2>
      <div className="agenda-context">
        <span>{inTerm ? `第 ${position.week} 周 · ${position.week % 2 ? "单周" : "双周"}` : "学期外"}</span>
        {!isToday
          ? <button className="soft-button" onClick={() => goToDate(now)}>回到今天</button>
          : inTerm && <button className="soft-button" onClick={() => onOpenWeek(position.week)}>周课表<Icon name="chevron-right" /></button>}
      </div>
    </header>
    <div className="agenda-date-picker">
      <div ref={dateStripRef} className="date-strip" aria-label="可左右滑动的日期选择" onScroll={selectCenteredDate}
        onPointerDown={() => { userScrolling.current = true; }} onWheel={() => { userScrolling.current = true; }}
        onKeyDown={event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const target = addDays(selectedDate, event.key === "ArrowLeft" ? -1 : 1);
          goToDate(target);
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-date-time="${target.getTime()}"]`)?.focus({ preventScroll: true });
        }}>
        {dateStrip.map(date => {
          const active = sameLocalDate(date, selectedDate), today = sameLocalDate(date, now);
          return <button key={dateKey(date)} data-date-time={date.getTime()} tabIndex={active ? 0 : -1}
            aria-current={active ? "date" : undefined} aria-label={formatLongDate(date)}
            className={`${active ? "active" : ""} ${today ? "today" : ""}`} onClick={() => goToDate(date)}>
            <span>{date.getDate() === 1 ? `${date.getMonth() + 1}月` : weekNames[date.getDay()].slice(1)}</span>
            <strong>{date.getDate()}</strong><i />
          </button>;
        })}
      </div>
    </div>
    <div className="agenda-section-heading">
      <span>{isToday ? "今天的安排" : `${selectedDate.getMonth() + 1} 月 ${selectedDate.getDate()} 日 · ${weekNames[selectedDate.getDay()]}`}</span>
      <div className="today-hero-actions">
        {!isToday && inTerm && <button className="soft-button" onClick={() => onOpenWeek(position.week)}>周课表</button>}
        {onOpenAssignments && <button className="soft-button" onClick={onOpenAssignments}><Icon name="book" />作业</button>}
        {onOpenExams && <button className="soft-button" onClick={onOpenExams}><Icon name="exam" />考试中心</button>}
      </div>
    </div>
    <SwipePager pageKey={dateKey(selectedDate)} pages={[renderDay(addDays(selectedDate,-1)),renderDay(selectedDate),renderDay(addDays(selectedDate,1))]} onPage={(delta) => goToDate(addDays(selectedDate,delta), "swipe")} />
  </section>;
}

interface AgendaItem {
  id: string;
  title: string;
  color: CourseMeeting["color"];
  start?: string;
  end?: string;
  state: AgendaCourseState;
  status?: string;
  detail: string;
  place: string;
  teacher?: string;
  open: () => void;
}

function nextLabel(time: string, now: Date) {
  const [hours, minutes] = time.split(":").map(Number);
  const remaining = (hours - now.getHours()) * 60 + minutes - now.getMinutes();
  if (remaining <= 0 || !Number.isFinite(remaining)) return "下一项";
  const h = Math.floor(remaining / 60), m = remaining % 60;
  return `${h ? `${h} 小时` : ""}${m ? ` ${m} 分钟` : ""}后开始`.trim();
}

function addDays(date: Date, amount: number): Date {
  const result = atNoon(date);
  result.setDate(result.getDate() + amount);
  return result;
}
function buildDateStrip(weekOneStartsOn: Date, selectedDate: Date): Date[] {
  const termStart = addDays(weekOneStartsOn,-14), termEnd = addDays(weekOneStartsOn,MAX_ACADEMIC_WEEK * 7 + 13), selected = atNoon(selectedDate);
  const outside = selected < addDays(termStart,-60) || selected > addDays(termEnd,60);
  const start = outside ? addDays(selected,-31) : selected < termStart ? addDays(selected,-14) : termStart;
  const end = outside ? addDays(selected,31) : selected > termEnd ? addDays(selected,14) : termEnd;
  return Array.from({length: Math.round((end.getTime()-start.getTime())/86_400_000)+1},(_,index)=>addDays(start,index));
}
function atNoon(date: Date) { return new Date(date.getFullYear(),date.getMonth(),date.getDate(),12); }
function dateKey(date: Date) { return `${date.getFullYear()}-${date.getMonth()+1}-${date.getDate()}`; }
function formatLongDate(date: Date) { return `${date.getMonth()+1} 月 ${date.getDate()} 日，${weekNames[date.getDay()]}`; }
