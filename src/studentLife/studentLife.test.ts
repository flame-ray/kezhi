import { describe, expect, it } from 'vitest';
import { assignmentDue, assignmentState, buildAssignmentReminders, nextDeparture, parseStudentLife, parseAssignments, recordSchoolCheck, recordSyncReceipt, syncScope, officialFingerprint, type Assignment } from './studentLife';
import { defaultPresets, demoCourses } from '../data/demo';
import { createScheduleSyncPlan, applyScheduleSyncPlan } from '../sync/scheduleSync';
import { resolveCourseOccurrences } from '../domain/courseExceptions';
import { buildScheduleJson } from '../exporting/scheduleExport';
import { parseScheduleBackup } from '../importing/backupImport';
import { createImportSafetyBackup, restoreImportSafetyBackup } from '../importing/importSafetyBackup';
import { isCourseReminderNotificationId } from '../reminders/reminderSchedule';
import { shareableSchedule } from '../groups/groupSchedules';
import type { CourseMeeting, ScheduleSnapshot } from '../domain/schedule';
const calendar = { weekOneStartsOn: new Date(2026,8,14,12), teachingStartsOn: new Date(2026,8,17,12) };
const course: CourseMeeting = { ...demoCourses[0], id: 'stable', source: 'school', sourceKey: 'class-one', day: 4, startPeriod: 1, endPeriod: 2, weeks: [1,3] };
const task: Assignment = { id: 'task', title: '习题', courseId: course.id, courseTitle: course.title, note: '带作业本', dueAt: '2026-10-20T19:00', reminderMinutes: 60 };
const snapshot = (): ScheduleSnapshot => ({ courses: [course], presets: defaultPresets, activePresetId: 'summer', schoolId: 'ndnu', accountId: 'local', academicYear: 2026, semester: 1, termStartsOn: '2026-09-14', teachingStartsOn: '2026-09-17', studentLife: { assignments: [task] } });
describe('assignments', () => {
  it('validates dates, duplicate IDs, text limits and reminders', () => {
    expect(parseAssignments([task])).toEqual([task]);
    for (const dueAt of ['2026-02-30T12:00','2026-10-20T24:00','2026-10-20','2026-10-20T10:61']) expect(() => parseAssignments([{ ...task, dueAt }])).toThrow();
    expect(() => parseAssignments([task,task])).toThrow();
    expect(() => parseAssignments([{ ...task, title: ' ' }])).toThrow();
    expect(() => parseAssignments([{ ...task, reminderMinutes: -1 }])).toThrow();
    expect(() => parseAssignments([{ ...task, completedAt: 'bad' }])).toThrow();
    expect(assignmentDue(task.dueAt).getHours()).toBe(19);
  });
  it('marks overdue exactly at the deadline; completion wins', () => {
    const at = assignmentDue(task.dueAt);
    expect(assignmentState(task, at)).toBe('overdue');
    expect(assignmentState(task, new Date(at.getTime()-1))).toBe('pending');
    expect(assignmentState({ ...task, completedAt: at.toISOString() },at)).toBe('done');
  });
  it('cancels completed/disabled/past reminders without touching selection IDs', () => {
    const now = new Date(2026,9,20,16);
    const notices = buildAssignmentReminders([task],true,now);
    expect(notices).toHaveLength(1); expect(notices[0].at.getHours()).toBe(18);
    expect(isCourseReminderNotificationId(notices[0].id)).toBe(true);
    expect(isCourseReminderNotificationId(700000001)).toBe(false);
    expect(isCourseReminderNotificationId(2000000001)).toBe(false);
    expect(buildAssignmentReminders([{ ...task, completedAt: now.toISOString() }],true,now)).toEqual([]);
    expect(buildAssignmentReminders([task],false,now)).toEqual([]);
    expect(buildAssignmentReminders([task],true,new Date(2026,9,20,18))).toEqual([]);
  });
  it('roundtrips JSON, preserves tasks through schedule recovery and excludes member sharing', () => {
    const s = snapshot(), json = buildScheduleJson({ snapshot:s, preset:defaultPresets[0], calendar, termName:'test' });
    expect(parseScheduleBackup(json).studentLife?.assignments).toEqual([task]);
    const restored = restoreImportSafetyBackup({ ...s, importBackup:createImportSafetyBackup(s,'test') });
    expect(restored.studentLife?.assignments).toEqual([task]);
    expect(shareableSchedule(s).studentLife).toBeUndefined();
    expect(parseStudentLife(undefined)).toEqual({ assignments:[] });
  });
});
describe('real-date departure', () => {
  it('covers the end of week 30 even when checking well before the semester', () => {
    const last = { ...course, day: 7 as const, weeks: [31, 30, 30] };
    const result = nextDeparture([last], defaultPresets[0], calendar, new Date(2026, 0, 1));
    expect(result).toHaveLength(1);
    expect(result[0].start).toEqual(new Date(2027, 3, 11, 8, 20));
    expect(nextDeparture([last], defaultPresets[0], calendar, result[0].end)).toEqual([]);
  });
  it('returns all active classes or only the earliest simultaneous starts', () => {
    const same = { ...course, id:'same', endPeriod:1 };
    const later = { ...course, id:'later', startPeriod:2 };
    const lessons = [course, same, later];
    const ids = (hour: number, minute: number) => nextDeparture(lessons, defaultPresets[0], calendar, new Date(2026,8,17,hour,minute)).map(item => item.course.id);
    expect(ids(8, 19)).toEqual(['same', 'stable']);
    expect(ids(9, 5)).toEqual(['stable']);
    expect(ids(9, 10)).toEqual(['stable', 'later']);
  });
  it('refuses missing, reversed, malformed or out-of-day times and moved-away markers', () => {
    const now = new Date(2026,8,17,7);
    const single = { ...course, endPeriod:1 };
    for (const [start, end] of [['08:30','08:30'], ['09:00','08:00'], ['08:10','09:60'], ['24:00','25:00'], ['8:20','09:00']]) {
      const preset = { ...defaultPresets[0], periods:[{ index:1, start, end }] };
      expect(nextDeparture([single], preset, calendar, now)).toEqual([]);
    }
    const occurrence = { courseId: 'stable', originalDate: '2026-09-17', originalWeek: 1, kind: 'move' as const, marker: true };
    expect(nextDeparture([{ ...course, occurrence }], defaultPresets[0], calendar, now)).toEqual([]);
  });
  it('ignores pre-teaching dates and inactive weeks', () => {
    const before = nextDeparture([{ ...course, day:1 }, course],defaultPresets[0],calendar,new Date(2026,8,14,7));
    expect(before[0].start.getDate()).toBe(17);
    const evenWeek = nextDeparture([course],defaultPresets[0],calendar,new Date(2026,8,21,7));
    expect(evenWeek[0].start.getDate()).toBe(1); expect(evenWeek[0].start.getMonth()).toBe(9);
  });
  it('excludes cancelled/ended lessons and follows one-time moves', () => {
    expect(nextDeparture([{ ...course, status:'cancelled' }],defaultPresets[0],calendar,new Date(2026,8,17,7))).toEqual([]);
    const effective = resolveCourseOccurrences([course],[{ courseId:course.id, originalDate:'2026-09-17', kind:'move', targetDate:'2026-09-18', startPeriod:3,endPeriod:4,location:'新教室' }],calendar);
    const result = nextDeparture(effective,defaultPresets[0],calendar,new Date(2026,8,17,7));
    expect(result[0].start.getDate()).toBe(18); expect(result[0].course.location).toBe('新教室');
    expect(nextDeparture([course],defaultPresets[0],calendar,new Date(2026,8,17,12))[0].start.getMonth()).toBe(9);
  });
  it('shows conflicts and active class; never guesses missing period time', () => {
    expect(nextDeparture([course,{ ...course,id:'conflict' }],defaultPresets[0],calendar,new Date(2026,8,17,9))).toHaveLength(2);
    expect(nextDeparture([course],{ ...defaultPresets[0], periods:[] },calendar,new Date(2026,8,17,7))).toEqual([]);
  });
});
describe('persistent schedule update inbox', () => {
  const official = [{ ...course,id:'server-new-id', location:'新教室',weeks:[1,3,5] }];
  it('persists pending changes and rebases them against latest local data', () => {
    const s = snapshot(); const updates = recordSchoolCheck(s,official);
    expect(parseStudentLife(JSON.parse(JSON.stringify({ assignments:[],updates }))).updates?.pending?.courses[0].location).toBe('新教室');
    const plan = createScheduleSyncPlan(s.courses,official);
    const choices = Object.fromEntries(plan.changes.map(c => [c.id,'official' as const]));
    const applied = applyScheduleSyncPlan(s.courses,plan,choices);
    expect(applied[0].id).toBe(course.id); expect(applied[0].location).toBe('新教室');
    expect(createScheduleSyncPlan(applied,official).changes).toEqual([]);
  });
  it('acknowledges local choice without repeatedly prompting; new official changes notify again', () => {
    const s = snapshot(), updates = recordSchoolCheck(s,official), plan = createScheduleSyncPlan(s.courses,official);
    const handled = recordSyncReceipt(updates,plan,{});
    expect(handled.history[0].items[0].choice).toBe('local');
    const next = { ...s,studentLife:{ assignments:[],updates:handled } };
    expect(recordSchoolCheck(next,official).pending).toBeUndefined();
    expect(recordSchoolCheck(next,[{ ...official[0], weeks: [5,3,1,3], note: '' }]).pending).toBeUndefined();
    expect(recordSchoolCheck(next,official,new Date(),true).pending).toBeDefined();
    expect(recordSchoolCheck(next,[{ ...official[0],location:'又换教室' }]).pending).toBeDefined();
  });
  it('isolates accounts and caps history; invalid pending courses are rejected', () => {
    const s = snapshot(), updates = recordSchoolCheck(s,official);
    expect(syncScope({ ...s,accountId:'other' })).not.toBe(syncScope(s));
    expect(recordSchoolCheck({ ...s,accountId:'other',studentLife:{assignments:[],updates} },s.courses).history).toEqual([]);
    let state = updates;
    for (let i=0;i<25;i++) state = recordSyncReceipt(state,createScheduleSyncPlan(s.courses,official),{},new Date(2026,9,20,0,0,i));
    expect(state.history).toHaveLength(20);
    expect(() => parseStudentLife({assignments:[],updates:{...updates,pending:{...updates.pending,courses:[{...course,day:9}]}}})).toThrow();
    expect(officialFingerprint([course,{...course,id:'b',day:2}])).toBe(officialFingerprint([{...course,id:'b',day:2},course]));
  });
  it('invalidates pending aligned weeks after changing grade or calendar', () => {
    const s = snapshot(), updates = recordSchoolCheck(s,official);
    for (const changed of [{ ...s, studentGrade: 2 as const }, { ...s, termStartsOn:'2026-09-21' }, { ...s, teachingStartsOn:'2026-09-18' }]) {
      expect(syncScope(changed)).not.toBe(updates.scope);
      const fresh = recordSchoolCheck({ ...changed, studentLife:{assignments:[task],updates} },changed.courses);
      expect(fresh.pending).toBeUndefined();
      expect(fresh.history).toEqual([]);
    }
  });
  it('keeps receipts on identical rechecks and reloads maximum valid text lengths', () => {
    const s = snapshot(), longCourse = { ...course, title:'课'.repeat(200), teacher:'师'.repeat(500), location:'室'.repeat(500), note:'注'.repeat(4000) };
    const longSnapshot = { ...s, courses:[longCourse] };
    const changed = [{ ...longCourse, location:'楼'.repeat(500) }];
    const updates = recordSchoolCheck(longSnapshot,changed);
    const plan = createScheduleSyncPlan(longSnapshot.courses,changed);
    const choices = Object.fromEntries(plan.changes.map(c => [c.id,'official' as const]));
    const receipt = recordSyncReceipt(updates,plan,choices);
    const checked = recordSchoolCheck({ ...longSnapshot, courses:changed, studentLife:{assignments:[task],updates:receipt} },changed);
    expect(checked.pending).toBeUndefined();
    expect(checked.history).toEqual(receipt.history);
    expect(parseStudentLife({assignments:[task],updates:checked}).updates?.history).toEqual(receipt.history);
  });
});
