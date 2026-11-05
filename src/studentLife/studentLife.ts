import type { CourseMeeting, ScheduleSnapshot, TimetablePreset } from '../domain/schedule';
import { isDateKey } from '../domain/termDate';
import type { ResolvedAcademicCalendar } from '../domain/academicCalendar';
import { coursesForAcademicDate } from '../domain/dayAgenda';
import type { ScheduledCourseReminder } from '../reminders/reminderSchedule';
import { createScheduleSyncPlan, type ScheduleSyncPlan, type SyncChoice } from '../sync/scheduleSync';

export interface Assignment {
  id: string; title: string; courseId?: string; courseTitle: string;
  dueAt: string; note: string; reminderMinutes: number; completedAt?: string;
}
export interface SyncReceipt {
  id: string; at: string; items: Array<{ title: string; before: string; after: string; choice: SyncChoice }>;
}
export interface SyncUpdates {
  scope: string; checkedAt?: string; error?: string; acknowledged?: string;
  pending?: { checkedAt: string; fingerprint: string; courses: CourseMeeting[] };
  history: SyncReceipt[];
}
export interface StudentLifeState { assignments: Assignment[]; updates?: SyncUpdates }
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max;
const iso = (value: unknown): value is string => typeof value === 'string' && value.length < 40 && Number.isFinite(Date.parse(value));

/** Local wall time, deliberately not UTC: datetime-local retains the chosen date. */
export function assignmentDue(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !isDateKey(value.slice(0, 10))) throw new Error('请选择有效的截止日期和时间');
  const [h, m] = value.slice(11).split(':').map(Number);
  if (h > 23 || m > 59) throw new Error('截止时间无效');
  const [y, month, d] = value.slice(0, 10).split('-').map(Number);
  const date = new Date(y, month - 1, d, h, m);
  if (date.getHours() !== h || date.getMinutes() !== m) throw new Error('此时间在本机时区不存在，请重新选择');
  return date;
}
export function parseAssignments(value: unknown): Assignment[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000) throw new Error('作业数据无效或超过 1000 条');
  const seen = new Set<string>();
  return value.map(item => {
    if (!record(item) || !text(item.id, 120) || !item.id || seen.has(item.id as string)
      || !text(item.title, 120) || !(item.title as string).trim() || !text(item.courseTitle, 160)
      || !text(item.note, 4000) || (item.courseId !== undefined && !text(item.courseId, 160))
      || typeof item.dueAt !== 'string' || ![0, 15, 60, 1440].includes(item.reminderMinutes as number)
      || (item.completedAt !== undefined && !iso(item.completedAt))) throw new Error('作业记录格式不正确');
    assignmentDue(item.dueAt);
    seen.add(item.id as string);
    return { id: item.id as string, title: (item.title as string).trim(), courseId: item.courseId as string | undefined,
      courseTitle: item.courseTitle as string, dueAt: item.dueAt, note: item.note as string,
      reminderMinutes: item.reminderMinutes as number, completedAt: item.completedAt as string | undefined };
  });
}
export function parseStudentLife(value: unknown): StudentLifeState {
  if (value === undefined || value === null) return { assignments: [] };
  if (!record(value)) throw new Error('学习安排数据格式不正确');
  const assignments = parseAssignments(value.assignments);
  if (value.updates === undefined) return { assignments };
  const u = value.updates;
  if (!record(u) || !text(u.scope, 1000) || (u.checkedAt !== undefined && !iso(u.checkedAt))
    || (u.error !== undefined && !text(u.error, 500)) || (u.acknowledged !== undefined && !text(u.acknowledged, 100))
    || !Array.isArray(u.history) || u.history.length > 20) throw new Error('课表变更记录格式不正确');
  const history = u.history.map(r => {
    if (!record(r) || !text(r.id, 100) || !iso(r.at) || !Array.isArray(r.items) || r.items.length > 2000) throw new Error('课表处理记录格式不正确');
    const items = r.items.map(i => {
      if (!record(i) || !text(i.title, 200) || !text(i.before, 6000) || !text(i.after, 6000) || !['local', 'official'].includes(i.choice as string)) throw new Error('课表处理明细格式不正确');
      return { title: i.title as string, before: i.before as string, after: i.after as string, choice: i.choice as SyncChoice };
    });
    return { id: r.id as string, at: r.at, items };
  });
  let pending: SyncUpdates['pending'];
  if (u.pending !== undefined) {
    const p = u.pending;
    if (!record(p) || !iso(p.checkedAt) || !text(p.fingerprint, 100) || !Array.isArray(p.courses) || p.courses.length > 1000) throw new Error('待确认课表格式不正确');
    const ids = new Set<string>();
    for (const c of p.courses) {
      if (!record(c) || !text(c.id, 160) || !c.id || ids.has(c.id as string) || !text(c.title, 200) || !text(c.teacher, 500)
        || !text(c.courseCode, 160) || !text(c.location, 500) || !Number.isInteger(c.day) || Number(c.day) < 1 || Number(c.day) > 7
        || !Number.isInteger(c.startPeriod) || Number(c.startPeriod) < 1 || !Number.isInteger(c.endPeriod) || Number(c.endPeriod) < Number(c.startPeriod) || Number(c.endPeriod) > 30
        || !Array.isArray(c.weeks) || !c.weeks.length || c.weeks.length > 30 || c.weeks.some(w => !Number.isInteger(w) || w < 1 || w > 30)
        || !['blue','teal','coral','violet','rose','amber','indigo'].includes(c.color as string)
        || (c.note !== undefined && !text(c.note, 4000)) || (c.sourceKey !== undefined && !text(c.sourceKey, 1000))) throw new Error('待确认课程内容无效');
      ids.add(c.id as string);
    }
    pending = { checkedAt: p.checkedAt, fingerprint: p.fingerprint as string, courses: (p.courses as CourseMeeting[]).map(c => ({ id: c.id, title: c.title, teacher: c.teacher, courseCode: c.courseCode, location: c.location, day: c.day, startPeriod: c.startPeriod, endPeriod: c.endPeriod, weeks: [...c.weeks], color: c.color, note: c.note, sourceKey: c.sourceKey, source: 'school' })) };
  }
  return { assignments, updates: { scope: u.scope as string, checkedAt: u.checkedAt as string | undefined, error: u.error as string | undefined, acknowledged: u.acknowledged as string | undefined, pending, history } };
}
export function syncScope(snapshot: ScheduleSnapshot): string {
  // Pending official weeks were aligned for this calendar and grade. Never apply
  // them after the user changes that context, even when the account is unchanged.
  return JSON.stringify([snapshot.schoolId ?? '', snapshot.accountId ?? '', snapshot.academicYear ?? '', snapshot.semester ?? '', snapshot.studentGrade ?? '', snapshot.termStartsOn ?? '', snapshot.teachingStartsOn ?? '']);
}
export function summarizeMeeting(c?: CourseMeeting): string {
  return c ? `${c.title} · 周${'一二三四五六日'[c.day - 1]} 第${c.startPeriod}–${c.endPeriod}节 · ${c.location || '教室待定'} · ${c.teacher || '教师待定'} · ${c.weeks.join('、')}周${c.note ? ` · ${c.note}` : ''}` : '无此课程';
}
export function officialFingerprint(courses: CourseMeeting[]): string {
  const value = JSON.stringify(courses.map(c => [c.courseCode, c.title, c.teacher, c.day, c.startPeriod, c.endPeriod, [...c.weeks].sort((a,b)=>a-b), c.location, c.note ?? '']).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
  let hash = 2166136261;
  for (const c of value) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return `${value.length}-${hash >>> 0}`;
}
export function recordSchoolCheck(snapshot: ScheduleSnapshot, official: CourseMeeting[], at = new Date(), interactive = false): SyncUpdates {
  const scope = syncScope(snapshot), previous = snapshot.studentLife?.updates;
  const old = previous?.scope === scope ? previous : { scope, history: [] };
  const plan = createScheduleSyncPlan(snapshot.courses, official, at), fingerprint = officialFingerprint(official);
  return { ...old, checkedAt: at.toISOString(), error: undefined,
    pending: plan.changes.length && (interactive || fingerprint !== old.acknowledged) ? { checkedAt: plan.checkedAt, courses: official, fingerprint } : undefined };
}
export function recordSyncReceipt(updates: SyncUpdates, plan: ScheduleSyncPlan, choices: Record<string, SyncChoice>, now = new Date()): SyncUpdates {
  const receipt: SyncReceipt = { id: `${now.getTime()}-${updates.pending?.fingerprint ?? 'manual'}`, at: now.toISOString(),
    items: plan.changes.map(c => ({ title: c.title, before: summarizeMeeting(c.local), after: summarizeMeeting(c.official), choice: choices[c.id] === 'official' ? 'official' : 'local' })) };
  return { ...updates, pending: undefined, acknowledged: updates.pending?.fingerprint, history: [receipt, ...updates.history].slice(0,20) };
}
export function assignmentState(task: Assignment, now = new Date()): 'done' | 'overdue' | 'pending' {
  return task.completedAt ? 'done' : assignmentDue(task.dueAt).getTime() <= now.getTime() ? 'overdue' : 'pending';
}
export function buildAssignmentReminders(tasks: Assignment[], enabled: boolean, now = new Date()): ScheduledCourseReminder[] {
  if (!enabled) return [];
  const ids = new Set<number>();
  return tasks.flatMap(task => {
    if (task.completedAt || task.reminderMinutes <= 0) return [];
    const at = new Date(assignmentDue(task.dueAt).getTime() - task.reminderMinutes * 60000);
    if (at <= now) return [];
    const key = `assignment:${task.id}:${task.dueAt}:${task.reminderMinutes}`;
    let hash = 2166136261;
    for (const c of key) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
    let id = 600000000 + ((hash >>> 0) % 100000000);
    while (ids.has(id)) id = id === 699999999 ? 600000000 : id + 1;
    ids.add(id);
    return [{ id, key, courseId: task.courseId ?? '', assignmentId: task.id, week: 0, minutesBefore: task.reminderMinutes, at,
      title: `作业即将截止 · ${task.title}`, body: `${task.courseTitle || '独立任务'} · ${task.dueAt.replace('T', ' ')} 截止` }];
  }).sort((a,b) => a.at.getTime() - b.at.getTime());
}
export interface Departure { course: CourseMeeting; start: Date; end: Date }
/** Already-resolved occurrences include single-class moves; never use the viewed week. */
export function nextDeparture(courses: CourseMeeting[], preset: TimetablePreset, calendar: ResolvedAcademicCalendar, now = new Date()): Departure[] {
  for (let offset = 0; offset < 211; offset++) {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
    const items = coursesForAcademicDate(courses, calendar, date).flatMap(course => {
      if (course.status === 'cancelled') return [];
      const from = preset.periods.find(p => p.index === course.startPeriod)?.start, to = preset.periods.find(p => p.index === course.endPeriod)?.end;
      if (!from || !to) return [];
      const [h, m] = from.split(':').map(Number), [eh, em] = to.split(':').map(Number);
      const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, m), end = new Date(date.getFullYear(), date.getMonth(), date.getDate(), eh, em);
      return end > now ? [{ course, start, end }] : [];
    }).sort((a,b) => a.start.getTime() - b.start.getTime());
    if (items.length) return items.filter(item => item.start <= now || item.start.getTime() === items[0].start.getTime());
  }
  return [];
}
