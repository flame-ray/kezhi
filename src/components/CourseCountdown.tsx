import { useLayoutEffect, useMemo, useRef } from 'react';
import { useMinuteClock } from '../ui/useMinuteClock';
import { reducedMotion } from '../ui/Motion';
import { courseCountdown } from '../domain/courseCountdown';
import { sameLocalDate } from '../domain/dayAgenda';
import type { ResolvedAcademicCalendar } from '../domain/academicCalendar';
import type { CourseMeeting, TimetablePreset } from '../domain/schedule';
import { Icon } from '../ui/Icon';
import './course-countdown.css';

function durationParts(minutes: number) {
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  const parts: [number, string][] = [];
  if (days) parts.push([days, '天']);
  if (hours || days) parts.push([hours, '小时']);
  if (!days || minutes % 60) parts.push([minutes % 60, '分钟']);
  return parts;
}

/** The actual digit stays in the DOM. The outgoing face exists only during the turn. */
function Roller({ digit, order }: { digit: string; order: number }) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const reel = element.current;
    if (!reel) return;
    const old = previous.current;
    if (reducedMotion() || document.hidden || !reel.animate) {
      previous.current = digit;
      return;
    }
    const direction = old === undefined ? 1 : -1;
    const delay = order * 32;
    const before = reel.querySelector<HTMLElement>('.roller-previous')!;
    const face = reel.querySelector<HTMLElement>('.roller-current')!;
    before.dataset.digit = old ?? String((Number(digit) + 9) % 10);
    const timing = { duration: 440, easing: 'cubic-bezier(.18,.76,.26,1.12)', fill: 'both' as const, delay };
    const enter = face.animate([
      { transform: 'translateY(' + direction * 86 + '%) rotateX(' + -direction * 77 + 'deg)', opacity: .08, filter:'blur(3px)' },
      { transform: 'translateY(' + direction * 32 + '%) rotateX(' + -direction * 24 + 'deg)', opacity: .78, filter:'blur(1.6px)', offset:.55 },
      { transform: 'translateY(0) rotateX(0)', opacity: 1, filter:'blur(0)' }
    ], timing);
    const exit = before.animate([
      { transform: 'translateY(0) rotateX(0)', opacity: old === undefined ? 0 : 1, filter:'blur(0)' },
      { transform: 'translateY(' + -direction * 88 + '%) rotateX(' + direction * 77 + 'deg)', opacity: 0, filter:'blur(3px)' }
    ], timing);
    enter.onfinish = () => {
      previous.current = digit;
      enter.cancel();
      exit.cancel();
    };
    return () => { enter.cancel(); exit.cancel(); };
  }, [digit, order]);
  return <span className="countdown-roller" ref={element}>
    <span aria-hidden="true" className="roller-previous" />
    <span className="roller-current">{digit}</span>
  </span>;
}

export function CourseCountdown({ courses, calendar, preset, onOpen }: {
  courses: CourseMeeting[]; calendar: ResolvedAcademicCalendar; preset: TimetablePreset;
  onOpen?: (course: CourseMeeting, date: Date) => void;
}) {
  const now = useMinuteClock();
  const state = useMemo(() => courseCountdown(courses, calendar, preset, now), [courses, calendar, preset, now]);
  if (state.kind === 'empty') {
    return <div className="course-countdown course-countdown-empty">
      <span className="countdown-caption">本学期</span>
      <strong>{courses.length ? '已无后续课程' : '还没有课程'}</strong>
    </div>;
  }
  const date = sameLocalDate(state.date, now) ? '今天' : state.date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
  const time = state.target.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  const active = state.kind === 'active';
  const parts = durationParts(state.minutes);
  const label = active ? '距下课' : '距上课';
  const summary = [date + ' ' + time + (active ? ' 下课' : ' 上课'), state.course.location].filter(Boolean).join(' · ');
  const display = <>
    <span className="countdown-caption"><i aria-hidden="true" />{label}</span>
    <strong className="countdown-value" data-units={parts.length}>
      {parts.map(([value, unit], index) => <span key={unit} className="countdown-part">
        {String(value).split('').map((digit, i) => <Roller key={String(value).length - i} order={index * 2 + i} digit={digit} />)}
        <small>{unit}</small>
      </span>)}
    </strong>
    <span className="countdown-title"><b>{state.course.title}</b>{onOpen && <Icon name="chevron-right" />}</span>
    <span className="countdown-place">{summary}</span>
  </>;
  return onOpen
    ? <button type="button" className="course-countdown" data-active={active} data-feedback="none"
        aria-label={[label, parts.map(p => p.join('')).join(''), state.course.title, summary, '查看课程'].join(' ')}
        onClick={() => onOpen(state.course, state.date)}>{display}</button>
    : <div className="course-countdown">{display}</div>;
}
