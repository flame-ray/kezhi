import { describe, expect, it } from 'vitest';
import { courseCountdown } from './courseCountdown';
import { resolveCourseOccurrences } from './courseExceptions';
import type { CourseMeeting, TimetablePreset } from './schedule';

const calendar = { weekOneStartsOn: new Date(2026, 8, 14), teachingStartsOn: new Date(2026, 8, 17) };
const preset: TimetablePreset = { id: 'winter', name: '冬季', periods: [{ index: 1, start: '08:00', end: '08:45' }, { index: 2, start: '08:50', end: '09:35' }] };
const base: CourseMeeting = { id: 'a', title: '数学', courseCode: '', teacher: '', location: 'A301', day: 4, startPeriod: 1, endPeriod: 2, weeks: [1, 2], color: 'blue' };
const find = (courses: CourseMeeting[], now: Date) => courseCountdown(courses, calendar, preset, now);

describe('course countdown', () => {
  it('counts down to start using the selected timetable preset', () => {
    expect(find([base], new Date(2026, 8, 17, 7, 30))).toMatchObject({ kind: 'upcoming', minutes: 30, course: { id: 'a' } });
  });
  it('counts down to the end while a class is in progress, including breaks between periods', () => {
    expect(find([base], new Date(2026, 8, 17, 8, 47))).toMatchObject({ kind: 'active', minutes: 48 });
    expect(find([base], new Date(2026, 8, 17, 9, 35))).toMatchObject({ kind: 'upcoming', minutes: 7 * 1440 - 95 });
  });
  it('skips cancelled and moved-away occurrences', () => {
    const cancelled = { ...base, status: 'cancelled' as const };
    const marker = { ...base, occurrence: { courseId: 'a', originalDate: '2026-09-17', originalWeek: 1, kind: 'move' as const, marker: true } };
    expect(find([cancelled, marker], new Date(2026, 8, 17, 7))).toEqual({ kind: 'empty' });
  });
  it('finds the next teaching occurrence after a finished day and skips pre-teaching dates', () => {
    const monday = { ...base, id: 'b', day: 1 as const, weeks: [1, 2] };
    expect(find([monday], new Date(2026, 8, 14, 7))).toMatchObject({ kind: 'upcoming', date: new Date(2026, 8, 21), course: { id: 'b' } });
  });
  it('returns empty after the semester or when no valid period exists', () => {
    expect(find([base], new Date(2027, 7, 1))).toEqual({ kind: 'empty' });
    expect(find([{ ...base, endPeriod: 12 }], new Date(2026, 8, 17, 7))).toEqual({ kind: 'empty' });
    const brokenPreset = { ...preset, periods: [{ ...preset.periods[0], end: '' }, preset.periods[1]] };
    expect(courseCountdown([base], calendar, brokenPreset, new Date(2026, 8, 17, 7))).toEqual({ kind: 'empty' });
    const gap = { ...preset, periods: [preset.periods[0], { ...preset.periods[1], index: 3 }] };
    expect(courseCountdown([{ ...base, endPeriod: 3 }], calendar, gap, new Date(2026, 8, 17, 7))).toEqual({ kind: 'empty' });
  });
  it('switches at exact start and end boundaries and rounds remaining partial minutes up', () => {
    const lessons = [{ ...base, weeks: [1] }];
    expect(find(lessons, new Date(2026, 8, 17, 7, 59, 59, 999))).toMatchObject({ kind: 'upcoming', minutes: 1 });
    expect(find(lessons, new Date(2026, 8, 17, 8))).toMatchObject({ kind: 'active', minutes: 95 });
    expect(find(lessons, new Date(2026, 8, 17, 9, 34, 59, 999))).toMatchObject({ kind: 'active', minutes: 1 });
    expect(find(lessons, new Date(2026, 8, 17, 9, 35))).toEqual({ kind: 'empty' });
  });
  it('uses the actual weekday when the academic week starts on Thursday', () => {
    const thursday = new Date(2026, 8, 17, 12);
    const other = { weekOneStartsOn: thursday, teachingStartsOn: thursday };
    const monday = { ...base, day: 1 as const, weeks: [30, 2, 1, 1] };
    expect(courseCountdown([monday], other, preset, new Date(2026, 8, 15))).toMatchObject({ date: new Date(2026, 8, 21) });
    expect(courseCountdown([monday], other, preset, new Date(2026, 8, 21, 10))).toMatchObject({ date: new Date(2026, 8, 28) });
    expect(monday.weeks).toEqual([30, 2, 1, 1]);
  });
  it('follows one-time moves across weeks and skips the original date and cancellations', () => {
    const effective = resolveCourseOccurrences([base], [
      { courseId: 'a', kind: 'move', originalDate: '2026-09-17', targetDate: '2026-09-22', location: 'B101', startPeriod: 2, endPeriod: 2 },
      { courseId: 'a', kind: 'cancel', originalDate: '2026-09-24' },
    ], calendar);
    expect(find(effective, new Date(2026, 8, 17, 8))).toMatchObject({
      date: new Date(2026, 8, 22), target: new Date(2026, 8, 22, 8, 50), course: { location: 'B101' },
    });
    expect(find(effective, new Date(2026, 8, 22, 9, 35))).toEqual({ kind: 'empty' });
  });
});
