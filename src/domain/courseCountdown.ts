import { academicPositionForDate, sameLocalDate } from './dayAgenda';
import type { ResolvedAcademicCalendar } from './academicCalendar';
import { MAX_ACADEMIC_WEEK, type CourseMeeting, type TimetablePreset } from './schedule';

export type CourseCountdown =
  | { kind: 'active' | 'upcoming'; course: CourseMeeting; date: Date; target: Date; minutes: number }
  | { kind: 'empty' };

export interface Departure { course: CourseMeeting; start: Date; end: Date }

function timeMinutes(value: string): number | undefined {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return;
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

// Imported weeks can be unordered or repeated. Usually the first possible week
// is present, so we can stop there without sorting or copying the whole array.
function firstScheduledWeek(weeks: number[], minimum: number): number | undefined {
  let next = Infinity;
  for (const week of weeks) {
    if (week === minimum) return week;
    if (Number.isInteger(week) && week > minimum && week < next) next = week;
  }
  return next <= MAX_ACADEMIC_WEEK ? next : undefined;
}

function coversPeriods(periods: ReadonlyMap<number, unknown>, course: CourseMeeting): boolean {
  const length = course.endPeriod - course.startPeriod + 1;
  if (length < 1 || length > periods.size) return false;
  for (let i = 1; i < length - 1; i++) {
    if (!periods.has(course.startPeriod + i)) return false;
  }
  return true;
}

/** Resolved occurrences include moves. Return all active classes, otherwise the earliest simultaneous starts. */
export function nextDeparture(courses: CourseMeeting[], preset: TimetablePreset, calendar: ResolvedAcademicCalendar, now = new Date()): Departure[] {
  if (!courses.length || !preset.periods.length) return [];
  const first = new Date(Math.max(now.getTime(), calendar.weekOneStartsOn.getTime(), calendar.teachingStartsOn.getTime()));
  const { week: firstWeek, day: firstDay } = academicPositionForDate(first, calendar);
  if (!Number.isFinite(firstWeek) || firstWeek > MAX_ACADEMIC_WEEK) return [];

  const periods = new Map<number, { start: number; end: number }>();
  for (const period of preset.periods) {
    const start = timeMinutes(period.start), end = timeMinutes(period.end);
    if (start !== undefined && end !== undefined && start < end) periods.set(period.index, { start, end });
  }
  if (!periods.size) return [];
  const weekStart = calendar.weekOneStartsOn.getDay();
  const dayOffset = (day: number) => (day - weekStart + 7) % 7;
  const firstOffset = dayOffset(firstDay);
  const currentMinutes = sameLocalDate(now, first) ? now.getHours() * 60 + now.getMinutes() : -1;
  const departures: Departure[] = [];
  let nearestDay = Infinity;
  let nearestMinute = Infinity;
  for (const course of courses) {
    if (course.status === 'cancelled' || course.occurrence?.marker) continue;
    const offset = dayOffset(course.day) - firstOffset;
    if ((offset + 7) % 7 > nearestDay) continue;
    const from = periods.get(course.startPeriod)?.start;
    const to = periods.get(course.endPeriod)?.end;
    if (from === undefined || to === undefined || to <= from || !coversPeriods(periods, course)) continue;

    // Visit only scheduled weeks. Local date arithmetic keeps wall time across clock changes.
    const passed = offset < 0 || (offset === 0 && to <= currentMinutes);
    const minimum = passed ? firstWeek + 1 : firstWeek;
    if (minimum > MAX_ACADEMIC_WEEK) continue;
    const week = firstScheduledWeek(course.weeks, minimum);
    if (week === undefined) continue;
    const days = (week - firstWeek) * 7 + offset;
    if (days > nearestDay) continue;
    // All classes in progress have the same priority, regardless of start time.
    const minute = days === 0 ? Math.max(from, currentMinutes) : from;
    if (days === nearestDay && minute > nearestMinute) continue;
    const end = new Date(first.getFullYear(), first.getMonth(), first.getDate() + days, 0, to);
    const start = new Date(first.getFullYear(), first.getMonth(), first.getDate() + days, 0, from);
    if (end <= start || end <= now) continue;
    if (days < nearestDay || minute < nearestMinute) {
      departures.length = 0;
      nearestDay = days;
      nearestMinute = minute;
    }
    departures.push({ course, start, end });
  }
  return departures.sort((a, b) => a.start.getTime() - b.start.getTime() || a.end.getTime() - b.end.getTime());
}

export function courseCountdown(courses: CourseMeeting[], calendar: ResolvedAcademicCalendar, preset: TimetablePreset, now: Date): CourseCountdown {
  const next = nextDeparture(courses, preset, calendar, now)[0];
  if (!next) return { kind: 'empty' };
  const active = next.start <= now;
  const target = active ? next.end : next.start;
  const date = new Date(next.start.getFullYear(), next.start.getMonth(), next.start.getDate());
  return { kind: active ? 'active' : 'upcoming', course: next.course, date, target, minutes: Math.ceil((target.getTime() - now.getTime()) / 60_000) };
}
