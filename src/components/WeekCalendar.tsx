import {
  forwardRef,
  useImperativeHandle,
  memo,
  useMemo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { sameLocalDate } from "../domain/dayAgenda";
import type { CourseMeeting, DayOfWeek, TimetablePreset, WeekView } from "../domain/schedule";
import { alternatingWeekLabel } from "../domain/weekPattern";
import {
  LONG_PRESS_DELAY_MS,
  LONG_PRESS_FEEDBACK_MS,
  shouldCancelLongPress,
} from "../interaction/longPress";
import { resistedWeekOffset, resolveWeekSwipe, weekSettleDuration, releaseVelocity, type WeekDelta } from "../interaction/weekPaging";
import { Icon } from "../ui/Icon";
import { Presence, reducedMotion } from "../ui/Motion";
import { DialogSurface } from "../ui/DialogSurface";
import { groupWeekCards, type WeekCardGroup } from "../domain/weekCardGroups";

const dayNames = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
const shortDayNames = ["一", "二", "三", "四", "五", "六", "日"];

export interface WeekCalendarHandle { cancelDraft: () => boolean; }
interface DraftRange { day: DayOfWeek; startPeriod: number; endPeriod: number; }

interface WeekCalendarProps {
  today: Date;
  view: WeekView;
  previousView: WeekView;
  nextView: WeekView;
  preset: TimetablePreset;
  selectedId?: string;
  canGoPrevious: boolean;
  canGoNext: boolean;
  onSelect: (meeting: CourseMeeting) => void;
  onMove: (id: string, day: DayOfWeek, period: number) => void;
  onCreate: (day: DayOfWeek, period: number, endPeriod?: number) => void;
  onChangeWeek: (delta: -1 | 1) => void;
}

export const WeekCalendar = forwardRef<WeekCalendarHandle, WeekCalendarProps>(function WeekCalendar({
  today,
  view,
  previousView,
  nextView,
  preset,
  selectedId,
  canGoPrevious,
  canGoNext,
  onSelect,
  onMove,
  onCreate,
  onChangeWeek,
}: WeekCalendarProps, ref) {
  const [draft, setDraft] = useState<DraftRange>();
  const suppressSwipeClick = useRef(false);
  const [overlap, setOverlap] = useState<WeekCardGroup>();
  useImperativeHandle(ref, () => ({
    cancelDraft: () => { if (!draft) return false; setDraft(undefined); return true; },
  }), [draft]);
  useEffect(() => { setOverlap(undefined); }, [view.week]);
  useEffect(() => { setDraft(undefined); }, [view.week, preset]);
  useEffect(() => {
    if (!draft) return;
    const dismiss = (event: KeyboardEvent) => { if (event.key === "Escape") { setDraft(undefined); event.preventDefault(); } };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, [draft]);
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const previousPageRef = useRef<HTMLDivElement>(null);
  const activePageRef = useRef<HTMLDivElement>(null);
  const nextPageRef = useRef<HTMLDivElement>(null);
  const animationFrameRef = useRef<number | undefined>(undefined);
  const transitionTimerRef = useRef<number | undefined>(undefined);
  const settleAnimationRef = useRef<Animation | undefined>(undefined);
  const transitioningRef = useRef(false);
  const committedBySwipe = useRef(false);
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastAt: number;
    velocity: number;
    horizontal: boolean;
    width: number;
  } | undefined>(undefined);
  const settlingDelta = useRef<WeekDelta>(0);
  const dragOffsetRef = useRef(0);
  const previousWeek = useRef(view.week);

  const markSwiping = (active: boolean) => {
    viewportRef.current?.classList.toggle("swiping", active);
  };

  const cancelAnimationFrame = () => {
    if (animationFrameRef.current !== undefined) window.cancelAnimationFrame(animationFrameRef.current);
    animationFrameRef.current = undefined;
  };

  const writeTrackOffset = (offset: number) => {
    // Updating an inherited CSS custom property invalidates styles throughout
    // all three calendar pages on every frame. Touch only the compositor track.
    if (trackRef.current) trackRef.current.style.transform = `translate3d(calc(-100% + ${offset}px),0,0)`;
  };

  const scheduleTrackOffset = (offset: number) => {
    dragOffsetRef.current = offset;
    if (animationFrameRef.current !== undefined) return;
    animationFrameRef.current = window.requestAnimationFrame(() => {
      animationFrameRef.current = undefined;
      writeTrackOffset(dragOffsetRef.current);
    });
  };

  const completeTransition = () => {
    if (!transitioningRef.current) return;
    transitioningRef.current = false;
    if (transitionTimerRef.current !== undefined) window.clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = undefined;
    cancelAnimationFrame();
    const delta = settlingDelta.current;
    settlingDelta.current = 0;
    const track = trackRef.current;
    if (delta !== 0) {
      // Keep the final animation frame until React has replaced all three pages.
      // The layout effect recenters before paint, so the old page never flashes.
      committedBySwipe.current = true;
      flushSync(() => onChangeWeek(delta));
      committedBySwipe.current = false;
      return;
    }
    settleAnimationRef.current?.cancel();
    settleAnimationRef.current = undefined;
    track?.classList.remove("settling");
    markSwiping(false);
    dragOffsetRef.current = 0;
    writeTrackOffset(0);
  };

  useLayoutEffect(() => {
    const direction = Math.sign(view.week - previousWeek.current);
    previousWeek.current = view.week;
    const bySwipe = committedBySwipe.current;
    settleAnimationRef.current?.cancel();
    settleAnimationRef.current = undefined;
    gestureRef.current = undefined;
    settlingDelta.current = 0;
    markSwiping(false);
    transitioningRef.current = false;
    if (transitionTimerRef.current !== undefined) window.clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = undefined;
    cancelAnimationFrame();
    trackRef.current?.classList.remove("settling");
    dragOffsetRef.current = 0;
    writeTrackOffset(0);
    const page = activePageRef.current;
    if (!page || !direction || reducedMotion() || !page.animate) return;
    // After a finger swipe the preview is already in place. Give it a small
    // settling wave, never fade out or replay the incoming page transition.
    const running: Animation[] = [];
    const dates = page.querySelector(".calendar-dates");
    const courses = page.querySelector(".calendar-scroll");
    // Animate two surfaces, not one layer per date and course. A swiped page
    // is already visible, so it must start at its exact preview position.
    if (dates) running.push(dates.animate([
      { transform:"none" },
      { transform:"translate3d(0,-2px,0)", offset:.4 },
      { transform:"none" },
    ], { id:"date-wave", duration:250, easing:"ease-in-out" }));
    if (courses) running.push(courses.animate(bySwipe ? [
      { transform:"none" }, { transform:"translate3d(0,1.5px,0)", offset:.4 }, { transform:"none" },
    ] : [
      { transform:"translate3d(" + direction * 12 + "px,4px,0)" },
      { transform:"translate3d(0,-1px,0)", offset:.7 },
      { transform:"none" },
    ], { id:"course-wave", duration:bySwipe ? 225 : 310, easing:"cubic-bezier(.18,.64,.23,1)" }));
    return () => running.forEach(animation => animation.cancel());
  }, [view.week]);

  useEffect(() => () => {
    settleAnimationRef.current?.cancel();
    cancelAnimationFrame();
    if (transitionTimerRef.current !== undefined) window.clearTimeout(transitionTimerRef.current);
  }, []);

  const beginSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.isPrimary) suppressSwipeClick.current = false;
    if (!event.isPrimary || event.pointerType === "mouse" || transitioningRef.current) return;
    if ((event.target as HTMLElement).closest(".course-range-picker, .course-draft-slot")) return;
    setDraft(undefined);
    gestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastAt: event.timeStamp,
      velocity: 0,
      horizontal: false,
      width: viewportRef.current?.clientWidth ?? window.innerWidth,
    };
  };

  const moveSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || transitioningRef.current) return;
    const deltaX = event.clientX - gesture.startX;
    const deltaY = event.clientY - gesture.startY;
    if (!gesture.horizontal) {
      if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > 8) {
        gestureRef.current = undefined;
        return;
      }
      if (Math.abs(deltaX) < 8) return;
      // Sync offscreen pages only after horizontal intent. Doing this on
      // pointerdown emits scroll events that can cancel a stationary long press.
      const scrollTop = activePageRef.current?.querySelector(".calendar-scroll")?.scrollTop ?? 0;
      for (const ref of [previousPageRef, nextPageRef]) {
        const preview = ref.current?.querySelector(".calendar-scroll");
        if (preview && preview.scrollTop !== scrollTop) preview.scrollTop = scrollTop;
      }
      gesture.horizontal = true;
      suppressSwipeClick.current = true;
      markSwiping(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
    const elapsed = Math.max(1, event.timeStamp - gesture.lastAt);
    const instantVelocity = (event.clientX - gesture.lastX) / elapsed;
    gesture.velocity = gesture.velocity === 0 ? instantVelocity : gesture.velocity * .55 + instantVelocity * .45;
    gesture.lastX = event.clientX;
    gesture.lastAt = event.timeStamp;
    const nextOffset = resistedWeekOffset(deltaX, gesture.width, canGoPrevious, canGoNext);
    scheduleTrackOffset(nextOffset);
  };

  const finishSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = undefined;
    if (!gesture.horizontal) return;
    const width = gesture.width;
    const velocity = releaseVelocity(gesture.velocity, event.timeStamp - gesture.lastAt);
    const delta = resolveWeekSwipe({
      offset: dragOffsetRef.current,
      velocity,
      width,
      canPrevious: canGoPrevious,
      canNext: canGoNext,
    });
    settleSwipe(delta, width, velocity);
  };

  const cancelSwipe = (event: ReactPointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = undefined;
    if (!gesture.horizontal) return;
    settleSwipe(0, gesture.width, 0);
  };

  const settleSwipe = (delta: WeekDelta, width: number, velocity: number) => {
    settlingDelta.current = delta;
    transitioningRef.current = true;
    cancelAnimationFrame();
    const from = dragOffsetRef.current;
    const to = -delta * width;
    const track = trackRef.current;
    const duration = reducedMotion() ? 0 : weekSettleDuration(to - from, width, velocity);
    if (!track || !duration) { completeTransition(); return; }
    track.classList.add('settling');
    // Explicit compositor keyframes avoid a forced layout and extra RAF on release.
    const transform = (offset: number) => `translate3d(calc(-100% + ${offset}px),0,0)`;
    const animation = track.animate([{transform: transform(from)}, {transform: transform(to)}], {
      duration, easing: 'cubic-bezier(.16, 1, .3, 1)', fill: 'forwards',
    });
    settleAnimationRef.current = animation;
    animation.onfinish = completeTransition;
    transitionTimerRef.current = window.setTimeout(completeTransition, duration + 100);
  };

  return (
    <div
      ref={viewportRef}
      className="week-swipe-viewport calendar-glass-view"
      onClickCapture={event => {
        if (event.detail && (suppressSwipeClick.current || transitioningRef.current)) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onPointerDown={beginSwipe}
      onPointerMove={moveSwipe}
      onPointerUp={finishSwipe}
      onPointerCancel={cancelSwipe}
      onLostPointerCapture={event => { if (event.target === event.currentTarget) cancelSwipe(event); }}
    >
      <div ref={trackRef} className="week-swipe-track" onScrollCapture={event => {
        const el = event.target as HTMLElement;
        if (el.classList.contains("calendar-scroll")) el.toggleAttribute("data-scrolled", el.scrollTop > 1);
      }}>
        <div ref={previousPageRef} className="week-page" aria-hidden="true">
          <CalendarGrid today={today} view={previousView} preset={preset} interactive={false} />
        </div>
        <div ref={activePageRef} className="week-page active-page">
          <CalendarGrid
            today={today}
            view={view}
            preset={preset}
            selectedId={selectedId}
            interactive
            onSelect={onSelect}
            onMove={onMove}
            onCreate={onCreate}
            draft={draft}
            onDraft={setDraft}
            onShowOverlap={setOverlap}
          />
        </div>
        <div ref={nextPageRef} className="week-page" aria-hidden="true">
          <CalendarGrid today={today} view={nextView} preset={preset} interactive={false} />
        </div>
      </div>
      {draft && <div className="course-range-picker" role="group" aria-label="调整课程时间">
        <div className="draft-time-caption" aria-live="polite">{dayNames[draft.day - 1]} · 第 {draft.startPeriod}–{draft.endPeriod} 节
          <small>{preset.periods.find(p => p.index === draft.startPeriod)?.start}–{preset.periods.find(p => p.index === draft.endPeriod)?.end}</small>
        </div>
        <div className="draft-time-controls">
          <span>开始</span>
          <button aria-label="开始提前一节" disabled={draft.startPeriod <= 1} onClick={() => setDraft({ ...draft, startPeriod: draft.startPeriod - 1 })}>↑</button>
          <button aria-label="开始推后一节" disabled={draft.startPeriod >= draft.endPeriod} onClick={() => setDraft({ ...draft, startPeriod: draft.startPeriod + 1 })}>↓</button>
          <span>结束</span>
          <button aria-label="结束提前一节" disabled={draft.endPeriod <= draft.startPeriod} onClick={() => setDraft({ ...draft, endPeriod: draft.endPeriod - 1 })}>↑</button>
          <button aria-label="结束推后一节" disabled={draft.endPeriod >= preset.periods.length} onClick={() => setDraft({ ...draft, endPeriod: draft.endPeriod + 1 })}>↓</button>
          <button aria-label="取消时间选择" onClick={() => setDraft(undefined)}><Icon name="close" /></button>
          <button className="draft-confirm" aria-label="按选定时间添加课程" onClick={() => { onCreate(draft.day, draft.startPeriod, draft.endPeriod); setDraft(undefined); }}><Icon name="plus" /></button>
        </div>
      </div>}
      <Presence>{overlap && <DialogSurface className="overlap-courses-dialog" labelledBy="overlap-courses-title" onClose={() => setOverlap(undefined)}>
        <header className="dialog-header">
          <div><span className="eyebrow">{dayNames[overlap.day - 1]} · 第 {overlap.startPeriod}–{overlap.endPeriod} 节</span><h2 id="overlap-courses-title">此时段共 {overlap.entries.length} 门课程</h2><p className="dialog-description">本周课程排在前面，点击查看课程详情</p></div>
          <button className="icon-button" aria-label="关闭课程列表" onClick={() => setOverlap(undefined)}><Icon name="close" /></button>
        </header>
        <div className="overlap-course-list">
          {overlap.entries.map(({ meeting, inactive, beforeTeaching }) => <button key={meeting.id} className={`overlap-course-item color-${meeting.color}`} onClick={() => { setOverlap(undefined); onSelect(meeting); }}>
            <strong>{meeting.title}</strong>
            <span>第 {meeting.startPeriod}–{meeting.endPeriod} 节 · {meeting.location}</span>
            <span>{meeting.teacher}</span>
            <small>{meeting.status === "cancelled" ? (meeting.occurrence?.kind === "move" ? "本次已调走" : "本次停课") : inactive ? "非本周" : beforeTeaching ? "本周 · 未开课" : "本周上课"}{alternatingWeekLabel(meeting.weeks) ? ` · ${alternatingWeekLabel(meeting.weeks)}` : ""} · 第 {meeting.weeks.join("、")} 周</small>
          </button>)}
        </div>
      </DialogSurface>}</Presence>
    </div>
  );
});

interface CalendarGridProps {
  today: Date;
  view: WeekView;
  preset: TimetablePreset;
  selectedId?: string;
  interactive: boolean;
  onSelect?: (meeting: CourseMeeting) => void;
  onMove?: (id: string, day: DayOfWeek, period: number) => void;
  onCreate?: (day: DayOfWeek, period: number, endPeriod?: number) => void;
  draft?: DraftRange;
  onDraft?: (draft: DraftRange | undefined) => void;
  onShowOverlap?: (group: WeekCardGroup) => void;
}

const CalendarGrid = memo(function CalendarGrid({ today, view, preset, selectedId, interactive, onSelect, onMove, onCreate, draft, onDraft, onShowOverlap }: CalendarGridProps) {
  const draftClickArmed = useRef(false);
  useEffect(() => { draftClickArmed.current = false; }, [draft]);
  const groups = useMemo(() => groupWeekCards(view), [view]);
  const rowCount = preset.periods.length;

  return (
    <>
      <div className="calendar-grid calendar-dates">
        <div className="calendar-corner">
          <span>节次</span>
          <small>{preset.name}</small>
        </div>

        {view.days.map(({ day, date }) => {
          const isToday = sameLocalDate(today, date);
          return (
            <div
              className={`day-heading ${isToday ? "today" : ""}`}
              aria-current={isToday ? 'date' : undefined}
              aria-label={`${dateLabel(date)} ${isToday ? '今天' : dayNames[day - 1]}`}
              style={{ gridColumn: day + 1, gridRow: 1 }}
              key={day}
            >
              <span className="day-name-long">{isToday ? '今天' : dayNames[day - 1]}</span>
              <span className="day-name-short" aria-hidden="true">{isToday ? '今天' : shortDayNames[day - 1]}</span>
              <strong>{date.getMonth() + 1}/{date.getDate()}</strong>
            </div>
          );
        })}
      </div>
      <div
        className={`calendar-grid calendar-scroll ${interactive ? "" : "preview-grid"}`}
        style={{ "--period-count": rowCount } as CSSProperties}
      >
        <CalendarSlots today={today} view={view} preset={preset} interactive={interactive} onDraft={onDraft} onMove={onMove} />
        {groups.map((group) => {
          const { meeting, inactive, beforeTeaching } = group.entries[0];
          const multiple = group.entries.length > 1;
          const span = group.endPeriod - group.startPeriod + 1;
          const weekPattern = alternatingWeekLabel(meeting.weeks);
          return (
            <button
              type="button"
              draggable={interactive && !multiple && !meeting.occurrence}
              aria-haspopup={multiple ? "dialog" : undefined}
              aria-label={[
                meeting.title,
                meeting.location || "教室待定",
                meeting.teacher,
                `${dayNames[meeting.day - 1]}第 ${meeting.startPeriod} 至 ${meeting.endPeriod} 节`,
                weekPattern,
                inactive ? "非本周" : beforeTeaching ? "未开课" : "",
                meeting.status === "cancelled" ? (meeting.occurrence?.kind === "move" ? "本次已调走" : "本次停课") : "",
                meeting.status === "changed" ? (meeting.occurrence ? "仅本次调课" : "本地已修改") : "",
                !meeting.occurrence && meeting.note,
                multiple ? `此时段共 ${group.entries.length} 门课程` : "",
              ].filter(Boolean).join("，")}
              tabIndex={interactive ? 0 : -1}
              data-single={span === 1}
              className={`course-card color-${meeting.color} ${selectedId === meeting.id ? "selected" : ""} ${meeting.status === "changed" ? "changed" : ""} ${meeting.status === "cancelled" ? "occurrence-cancelled" : ""} ${inactive ? "not-this-week" : ""} ${beforeTeaching ? "before-teaching" : ""}`}
              style={{
                gridColumn: meeting.day + 1,
                gridRow: `${group.startPeriod} / span ${span}`,
              }}
              key={meeting.id}
              onClick={() => { if (!interactive) return; if (multiple) onShowOverlap?.(group); else onSelect?.(meeting); }}
              onDragStart={(event) => {
                if (!interactive || multiple || meeting.occurrence) { event.preventDefault(); return; }
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/course-id", meeting.id);
              }}
            >
              {multiple && <span className="course-stack-count">共 {group.entries.length} 门 ›</span>}
              <span className="course-title">{meeting.title}</span>
              {multiple && (meeting.startPeriod !== group.startPeriod || meeting.endPeriod !== group.endPeriod) && <span className="course-stack-period">第{meeting.startPeriod}–{meeting.endPeriod}节</span>}
              <span className="course-meta"><Icon name="location" />{meeting.location || "教室待定"}</span>
              {span > 1 && <span className="course-teacher">{meeting.teacher}</span>}
              {meeting.note && !meeting.occurrence && <span className="course-badge">{meeting.note}</span>}
              {(weekPattern || inactive || beforeTeaching) && <span className="course-week-pattern">{[weekPattern, inactive ? "非本周" : beforeTeaching ? "未开课" : ""].filter(Boolean).join(" · ")}</span>}
              {meeting.status === "cancelled" && <small className="occurrence-card-label">{meeting.occurrence?.kind === "move" ? "本次已调走" : "本次停课"}</small>}
              {meeting.status === "changed" && <span className="change-dot" title={meeting.occurrence ? "仅本次调课" : "本地已修改"} />}
            </button>
          );
        })}
        {draft && interactive && <button
          className="course-draft-slot"
          style={{ gridColumn: draft.day + 1, gridRow: `${draft.startPeriod} / span ${draft.endPeriod - draft.startPeriod + 1}` }}
          aria-label={`添加周${shortDayNames[draft.day - 1]}第${draft.startPeriod}至${draft.endPeriod}节课程`}
          onPointerDown={() => { draftClickArmed.current = true; }}
          onPointerCancel={() => { draftClickArmed.current = false; }}
          onClick={(event) => {
            // The release of the original long press may click the new overlay.
            // Only a fresh tap or a keyboard activation confirms the time range.
            if (!draftClickArmed.current && (event.detail !== 0 || (event.nativeEvent as PointerEvent).pointerType)) return;
            draftClickArmed.current = false;
            onCreate?.(draft.day, draft.startPeriod, draft.endPeriod);
            onDraft?.(undefined);
          }}
        ><Icon name="plus" /><small>{draft.startPeriod}–{draft.endPeriod}节</small></button>}
      </div>
    </>
  );
});

// Selecting a card or moving the draft arrows never changes the time slots.
const CalendarSlots = memo(function CalendarSlots({ today, view, preset, interactive, onDraft, onMove }:
  Pick<CalendarGridProps, "today" | "view" | "preset" | "interactive" | "onDraft" | "onMove">) {
  return (
    <>
      {preset.periods.map((period) => (
        <div
          className="period-label"
          style={{ gridColumn: 1, gridRow: period.index }}
          key={period.index}
        >
          <strong>{period.index}</strong>
          <span>{period.start}</span>
          <small>{period.end}</small>
        </div>
      ))}

      {view.days.flatMap(({ day, date }) =>
        preset.periods.map((period) => {
          const style = { gridColumn: day + 1, gridRow: period.index };
          const isToday = sameLocalDate(today, date);
          if (!interactive) return <span className={`calendar-cell preview-cell ${isToday ? 'today-cell' : ''}`} style={style} key={`${day}-${period.index}`} />;
          return (
            <CalendarCell
              isToday={isToday}
              style={style}
              key={`${day}-${period.index}`}
              label={`${dayNames[day - 1]} ${dateLabel(date)} 第 ${period.index} 节`}
              onCreate={() => onDraft?.({ day, startPeriod: period.index, endPeriod: period.index })}
              onMove={(id) => onMove?.(id, day, period.index)}
            />
          );
        }),
      )}
    </>
  );
});

interface CalendarCellProps {
  isToday: boolean;
  style: CSSProperties;
  label: string;
  onCreate?: () => void;
  onMove?: (id: string) => void;
}

function CalendarCell({ isToday, style, label, onCreate, onMove }: CalendarCellProps) {
  const timerRef = useRef<number | undefined>(undefined);
  const feedbackTimerRef = useRef<number | undefined>(undefined);
  const originRef = useRef<{ x: number; y: number } | undefined>(undefined);
  const pointerRef = useRef<number | undefined>(undefined);
  const firedRef = useRef(false);
  const cleanupPressRef = useRef<(() => void) | undefined>(undefined);
  const [pressing, setPressing] = useState(false);

  const cancelPress = () => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    if (feedbackTimerRef.current !== undefined) window.clearTimeout(feedbackTimerRef.current);
    timerRef.current = undefined;
    feedbackTimerRef.current = undefined;
    originRef.current = undefined;
    pointerRef.current = undefined;
    cleanupPressRef.current?.();
    cleanupPressRef.current = undefined;
    setPressing(false);
  };

  useEffect(() => () => {
    if (timerRef.current !== undefined) window.clearTimeout(timerRef.current);
    if (feedbackTimerRef.current !== undefined) window.clearTimeout(feedbackTimerRef.current);
    cleanupPressRef.current?.();
  }, []);

  const triggerCreate = () => {
    if (!onCreate || firedRef.current) return;
    firedRef.current = true;
    cancelPress();
    navigator.vibrate?.(24);
    onCreate();
  };

  return (
    <button
      type="button"
      tabIndex={onCreate ? 0 : -1}
      className={`calendar-cell ${isToday ? 'today-cell' : ''} ${pressing ? "long-pressing" : ""}`}
      style={style}
      aria-label={onCreate ? `${label}，按住约 0.8 秒添加课程` : label}
      onPointerDown={(event) => {
        if (!onCreate || !event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
        if ((event.target as HTMLElement).closest(".week-swipe-viewport")?.querySelector(".settling")) return;
        cancelPress();
        firedRef.current = false;
        pointerRef.current = event.pointerId;
        originRef.current = { x: event.clientX, y: event.clientY };
        // Capture-phase listeners survive the pager taking pointer capture.
        const move = (e: PointerEvent) => {
          if (e.pointerId === pointerRef.current && originRef.current && shouldCancelLongPress(originRef.current, { x: e.clientX, y: e.clientY })) cancelPress();
        };
        const end = (e: PointerEvent) => { if (e.pointerId === pointerRef.current) cancelPress(); };
        const anotherPointer = (e: PointerEvent) => { if (e.pointerId !== pointerRef.current) cancelPress(); };
        window.addEventListener("pointermove", move, true);
        window.addEventListener("pointerup", end, true);
        window.addEventListener("pointercancel", end, true);
        window.addEventListener("pointerdown", anotherPointer, true);
        window.addEventListener("scroll", cancelPress, true);
        window.addEventListener("blur", cancelPress);
        cleanupPressRef.current = () => {
          window.removeEventListener("pointermove", move, true);
          window.removeEventListener("pointerup", end, true);
          window.removeEventListener("pointercancel", end, true);
          window.removeEventListener("pointerdown", anotherPointer, true);
          window.removeEventListener("scroll", cancelPress, true);
          window.removeEventListener("blur", cancelPress);
        };
        feedbackTimerRef.current = window.setTimeout(() => setPressing(true), LONG_PRESS_FEEDBACK_MS);
        timerRef.current = window.setTimeout(triggerCreate, LONG_PRESS_DELAY_MS);
      }}
      onPointerMove={(event) => {
        const origin = originRef.current;
        if (!origin || pointerRef.current !== event.pointerId) return;
        if (shouldCancelLongPress(origin, { x: event.clientX, y: event.clientY })) cancelPress();
      }}
      onPointerUp={cancelPress}
      onPointerCancel={cancelPress}
      onLostPointerCapture={cancelPress}
      onPointerLeave={(event) => { if (event.pointerType === "mouse") cancelPress(); }}
      onContextMenu={(event) => {
        event.preventDefault();
      }}
      onClick={(event) => {
        if (event.detail === 0 && !(event.nativeEvent as PointerEvent).pointerType) {
          firedRef.current = false;
          triggerCreate();
        }
      }}
      onDragOver={(event) => { if (onMove) event.preventDefault(); }}
      onDrop={(event) => {
        if (!onMove) return;
        event.preventDefault();
        const id = event.dataTransfer.getData("text/course-id");
        if (id) onMove(id);
      }}
    />
  );
}

function dateLabel(date: Date): string {
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}
