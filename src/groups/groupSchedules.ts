import type { ScheduleSnapshot } from '../domain/schedule';
import { parseScheduleBackup } from '../importing/backupImport';
import { dateForCourse, isTeachingDate, normalizeAcademicCalendar, resolveAcademicCalendar } from '../domain/academicCalendar';
import { dateFromOccurrenceKey, occurrenceDateKey, resolveCourseOccurrences } from '../domain/courseExceptions';
import { activePreset } from '../domain/scheduleEngine';
import { isDateKey } from '../domain/termDate';

export interface MemberBinding { schoolId: string; accountId: string; loginUrl: string }
export interface MemberSchedule {
  id: string; name: string; color: string; snapshot: ScheduleSnapshot;
  from: string; through: string; updatedAt: string; binding?: MemberBinding;
  daily: boolean; checkedAt?: string; successAt?: string; syncMessage?: string;
  previous?: ScheduleSnapshot;
  previousCoverage?: { from: string; through: string };
}
export interface ScheduleGroup { id: string; name: string; members: MemberSchedule[] }
export interface GroupActivity { id: string; title: string; date: string; start: number; end: number; participants: string[]; participantIds?: string[] }
export interface GroupState { version: 1; groups: ScheduleGroup[]; activities: GroupActivity[] }
export interface BusySlot { start: number; end: number; title: string; location: string; teacher: string }
export interface MemberDay { memberId: string; known: boolean; slots: BusySlot[] }
export interface CommonSlot { date: string; start: number; end: number; free: string[]; busy: string[]; unknown: string[] }
export const MEMBER_COLORS = ['#536dce', '#258578', '#af657c', '#9b7426', '#8b68bd', '#bd6847'];
export const emptyGroups = (): GroupState => ({ version: 1, groups: [], activities: [] });
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const validId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v);
function text(v: unknown, max = 80): string { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error('名称或标识无效'); return v.trim(); }
function date(v: unknown): string {
  if (!isDateKey(v) || occurrenceDateKey(dateFromOccurrenceKey(v)) !== v) throw new Error('日期无效');
  return v;
}
function timestamp(v: unknown): string | undefined { return typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : undefined; }
export const minuteOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const timeOf = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Whitelist only scheduling data. Credentials, account IDs, grades and private notes never cross this seam. */
export function shareableSchedule(snapshot: ScheduleSnapshot, busyOnly = false): ScheduleSnapshot {
  date(snapshot.termStartsOn); date(snapshot.teachingStartsOn);
  if (dateFromOccurrenceKey(snapshot.termStartsOn!).getDay() !== 1 || snapshot.teachingStartsOn! < snapshot.termStartsOn! || daysBetween(snapshot.termStartsOn!, snapshot.teachingStartsOn!) > 209) throw new Error('第 1 周必须为周一，正式开课日必须在该学期内');
  if (!Array.isArray(snapshot.courses) || snapshot.courses.length > 1000 || !Array.isArray(snapshot.presets) || snapshot.presets.length > 20) throw new Error('课程或作息方案数量超过限制');
  if (snapshot.courses.some(c => !Array.isArray(c.weeks) || !c.weeks.length || c.weeks.some(w => !Number.isInteger(w) || w < 1 || w > 30))) throw new Error('存在无效或缺失周次，请先核对课表');
  const parsed = parseScheduleBackup(JSON.stringify({ ...snapshot, format: 'kezhi-schedule', version: 1,
    selectionAssistant: undefined, grades: undefined, exams: undefined, importBackup: undefined, studentLife: undefined }));
  const calendar = normalizeAcademicCalendar(parsed);
  const sharedIds = new Map(parsed.courses.map((c, index) => [c.id, busyOnly ? `busy-${index}` : c.id]));
  return {
    courses: parsed.courses.map(c => ({ id: sharedIds.get(c.id)!, courseCode: busyOnly ? 'BUSY' : c.courseCode,
      title: busyOnly ? '忙碌' : c.title, teacher: busyOnly ? '' : c.teacher, location: busyOnly ? '' : c.location,
      day: c.day, startPeriod: c.startPeriod, endPeriod: c.endPeriod, weeks: c.weeks, color: c.color, status: c.status, source: c.source, sourceKey: busyOnly ? undefined : c.sourceKey })),
    presets: parsed.presets.map(p => busyOnly ? { ...p, name: '共享作息' } : p), activePresetId: parsed.activePresetId,
    schoolName: busyOnly ? undefined : parsed.schoolName, schoolId: busyOnly ? undefined : parsed.schoolId,
    academicYear: parsed.academicYear, semester: parsed.semester, ...calendar,
    courseExceptions: parsed.courseExceptions?.filter(change => sharedIds.has(change.courseId)).map(change => ({ ...change, courseId: sharedIds.get(change.courseId)!, location: busyOnly && change.kind === 'move' ? '忙碌' : change.location })),
  };
}

export function suggestedCoverage(snapshot: ScheduleSnapshot): { from: string; through: string } {
  const calendar = resolveAcademicCalendar(normalizeAcademicCalendar(snapshot));
  const maxWeek = Math.max(1, ...snapshot.courses.flatMap(c => c.weeks));
  const last = occurrenceDateKey(dateForCourse(calendar, maxWeek, 7));
  const moved = snapshot.courseExceptions?.flatMap(c => c.targetDate ? [c.targetDate] : []) ?? [];
  return { from: occurrenceDateKey(calendar.teachingStartsOn), through: [last, ...moved].sort().at(-1)! };
}
export function createMember(name: string, snapshot: ScheduleSnapshot): MemberSchedule {
  if (!snapshot.termStartsOn || !snapshot.teachingStartsOn) throw new Error('请先确认该成员的第 1 周日期和正式开课日');
  const clean = shareableSchedule(snapshot);
  return { id: crypto.randomUUID(), name: text(name, 40), color: MEMBER_COLORS[0], snapshot: clean,
    ...suggestedCoverage(clean), updatedAt: new Date().toISOString(), daily: false };
}
export function encodeMemberShare(member: MemberSchedule, busyOnly = false): string {
  return JSON.stringify({ format: 'kezhi-member-schedule', version: 1, name: member.name, from: member.from,
    through: member.through, snapshot: shareableSchedule(member.snapshot, busyOnly) }, null, 2);
}
export function decodeMemberShare(contents: string, name?: string): MemberSchedule {
  if (new TextEncoder().encode(contents).length > 4 * 1024 * 1024) throw new Error('文件超过 4 MB');
  const raw: unknown = JSON.parse(contents);
  if (!record(raw)) throw new Error('课表文件格式无效');
  if (raw.format === 'kezhi-schedule') {
    const snap = parseScheduleBackup(contents);
    return createMember(name || '新成员', snap);
  }
  if (raw.format !== 'kezhi-member-schedule' || raw.version !== 1 || !record(raw.snapshot)) throw new Error('请选择课织分享文件或 JSON 课表备份');
  const member = createMember(name || text(raw.name, 40), raw.snapshot as unknown as ScheduleSnapshot);
  const from = date(raw.from), through = date(raw.through);
  if (from > through || daysBetween(from, through) > 366) throw new Error('课表有效日期范围无效');
  return { ...member, from, through };
}

export function parseGroupState(value: unknown): GroupState {
  if (new TextEncoder().encode(JSON.stringify(value)).length > 16 * 1024 * 1024) throw new Error('多人课表超过 16 MB');
  if (!record(value) || value.version !== 1 || !Array.isArray(value.groups) || value.groups.length > 20 || !Array.isArray(value.activities) || value.activities.length > 200) throw new Error('多人课表数据无效，已停止写入，请保留原数据');
  const ids = new Set<string>();
  const unique = (v: unknown): string => { if (!validId(v) || ids.has(v)) throw new Error('成员或小组标识重复'); ids.add(v); return v; };
  const groups = value.groups.map(g => {
    if (!record(g) || !Array.isArray(g.members) || g.members.length > 20) throw new Error('每组最多 20 位成员');
    return { id: unique(g.id), name: text(g.name, 40), members: g.members.map(m => {
      if (!record(m) || !record(m.snapshot)) throw new Error('成员课表无效');
      const member = decodeMemberShare(JSON.stringify({ ...m, format: 'kezhi-member-schedule', version: 1 }));
      let binding: MemberBinding | undefined;
      if (record(m.binding)) {
        const { schoolId, accountId, loginUrl } = m.binding;
        if (!validId(schoolId) || !validId(accountId) || typeof loginUrl !== 'string') throw new Error('账号绑定无效');
        const url = new URL(loginUrl);
        if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) throw new Error('账号网址必须为 HTTPS');
        binding = { schoolId, accountId, loginUrl };
      }
      return { ...member, id: unique(m.id), color: MEMBER_COLORS.includes(String(m.color)) ? String(m.color) : MEMBER_COLORS[0],
        updatedAt: timestamp(m.updatedAt) ?? member.updatedAt, binding, daily: !!binding && m.daily === true,
        checkedAt: timestamp(m.checkedAt), successAt: timestamp(m.successAt),
        syncMessage: typeof m.syncMessage === 'string' ? m.syncMessage.slice(0, 300) : undefined,
        previous: record(m.previous) ? shareableSchedule(m.previous as unknown as ScheduleSnapshot) : undefined,
        previousCoverage: record(m.previousCoverage) ? { from: date(m.previousCoverage.from), through: date(m.previousCoverage.through) } : undefined };
    }) };
  });
  const activities = value.activities.map(a => {
    if (!record(a) || !Number.isInteger(a.start) || !Number.isInteger(a.end) || Number(a.start) < 0 || Number(a.end) > 1440 || Number(a.end) <= Number(a.start) || !Array.isArray(a.participants) || a.participants.length > 21) throw new Error('活动时间无效');
    const participantIds = Array.isArray(a.participantIds) && a.participantIds.length <= 21 ? a.participantIds.map(p => { if (!validId(p)) throw new Error('活动参与人无效'); return p; }) : undefined;
    return { id: unique(a.id), title: text(a.title), date: date(a.date), start: Number(a.start), end: Number(a.end), participants: a.participants.map(p => text(p, 40)), participantIds };
  });
  return { version: 1, groups, activities };
}

export function memberDay(member: MemberSchedule, dateKey: string): MemberDay {
  const unknown: MemberDay = { memberId: member.id, known: false, slots: [] };
  if (dateKey < member.from || dateKey > member.through) return unknown;
  const calendar = resolveAcademicCalendar(normalizeAcademicCalendar(member.snapshot));
  const preset = activePreset(member.snapshot);
  const courses = resolveCourseOccurrences(member.snapshot.courses, member.snapshot.courseExceptions, calendar);
  const slots: BusySlot[] = [];
  for (const course of courses) {
    if (course.status === 'cancelled') continue;
    const occurs = course.weeks.some(week => { const d = dateForCourse(calendar, week, course.day); return occurrenceDateKey(d) === dateKey && isTeachingDate(calendar, d); });
    if (!occurs) continue;
    const start = preset.periods.find(p => p.index === course.startPeriod)?.start;
    const end = preset.periods.find(p => p.index === course.endPeriod)?.end;
    if (!start || !end) return unknown;
    slots.push({ start: minuteOf(start), end: minuteOf(end), title: course.title, location: course.location, teacher: course.teacher });
  }
  return { memberId: member.id, known: true, slots: slots.sort((a, b) => a.start - b.start) };
}

export function commonCourseCandidates(members: MemberSchedule[], key: string): Array<{ title: string; memberIds: string[]; matchingDetails: boolean }> {
  const titles = new Map<string, { title: string; entries: Array<{ memberId: string; slot: BusySlot }> }>();
  for (const member of members) {
    for (const slot of memberDay(member, key).slots) {
      if (slot.title === '忙碌') continue;
      const titleKey = slot.title.replace(/\s+/g, '').toLowerCase();
      const group = titles.get(titleKey) ?? { title: slot.title, entries: [] };
      group.entries.push({ memberId: member.id, slot }); titles.set(titleKey, group);
    }
  }
  return [...titles.values()].filter(g => new Set(g.entries.map(e => e.memberId)).size > 1).map(g => {
    const s = g.entries[0].slot;
    return { title: g.title, memberIds: [...new Set(g.entries.map(e => e.memberId))],
      matchingDetails: !!s.teacher && !!s.location && !s.teacher.startsWith('未设置') && !s.location.startsWith('未设置') && g.entries.every(e => e.slot.start === s.start && e.slot.end === s.end && e.slot.location === s.location && e.slot.teacher === s.teacher) };
  });
}

function daysBetween(from: string, through: string): number { return Math.round((dateFromOccurrenceKey(through).getTime() - dateFromOccurrenceKey(from).getTime()) / 86400000); }
export function dateRange(from: string, through: string): string[] {
  date(from); date(through);
  if (from > through || daysBetween(from, through) > 30) throw new Error('每次查找请选择最多 31 天');
  const result: string[] = [], d = dateFromOccurrenceKey(from);
  while (occurrenceDateKey(d) <= through) { result.push(occurrenceDateKey(d)); d.setDate(d.getDate() + 1); }
  return result;
}
export function compareDay(members: MemberSchedule[], key: string, start = 480, end = 1320, buffer = 0, lunch = false, activities: GroupActivity[] = []): CommonSlot[] {
  date(key);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > 1440 || end <= start || buffer < 0 || buffer > 120) throw new Error('可用时间或缓冲时间无效');
  const days = members.map(m => { const d = memberDay(m, key); return { ...d, slots: [...d.slots, ...activities.filter(a => a.date === key && a.participantIds?.includes(m.id)).map(a => ({ start: a.start, end: a.end, title: a.title, teacher: '', location: '' }))] }; });
  const occupied = days.map(d => ({ ...d, slots: [...d.slots.map(s => ({ start: Math.max(0, s.start - buffer), end: Math.min(1440, s.end + buffer) })), ...(lunch ? [{ start: 720, end: 840 }] : [])] }));
  const points = [...new Set([start, end, ...occupied.flatMap(d => d.slots.flatMap(s => [s.start, s.end])).filter(n => n > start && n < end)])].sort((a, b) => a - b);
  const result: CommonSlot[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const free = occupied.filter(d => d.known && !d.slots.some(s => s.start < b && s.end > a)).map(d => d.memberId);
    const busy = occupied.filter(d => d.known && !free.includes(d.memberId)).map(d => d.memberId);
    const unknown = occupied.filter(d => !d.known).map(d => d.memberId);
    const previous = result.at(-1);
    if (previous && JSON.stringify([previous.free, previous.busy, previous.unknown]) === JSON.stringify([free, busy, unknown])) previous.end = b;
    else result.push({ date: key, start: a, end: b, free, busy, unknown });
  }
  return result;
}
export function findCommonSlots(members: MemberSchedule[], options: { from: string; through: string; start: number; end: number; duration: number; buffer: number; minimum: number; lunch: boolean; activities?: GroupActivity[] }): CommonSlot[] {
  if (!members.length || !Number.isInteger(options.duration) || options.duration < 15 || options.duration > 720 || options.minimum < 1 || options.minimum > members.length) throw new Error('请选择参与成员及有效的活动时长');
  // Extend across boundaries only while enough of the SAME people remain free throughout.
  return dateRange(options.from, options.through).flatMap(key => {
    const segments = compareDay(members, key, options.start, options.end, options.buffer, options.lunch, options.activities);
    const candidates: CommonSlot[] = [];
    for (let i = 0; i < segments.length; i++) {
      let free = segments[i].free;
      const unknown = new Set<string>();
      for (let j = i; j < segments.length; j++) {
        free = free.filter(id => segments[j].free.includes(id));
        segments[j].unknown.forEach(id => unknown.add(id));
        if (free.length < options.minimum) break;
        if (segments[j].end - segments[i].start >= options.duration) candidates.push({ date: key, start: segments[i].start, end: segments[j].end, free,
          unknown: [...unknown], busy: members.map(m => m.id).filter(id => !free.includes(id) && !unknown.has(id)) });
      }
    }
    return candidates.filter((candidate, index) => !candidates.some((other, oi) => oi !== index && other.start <= candidate.start && other.end >= candidate.end
      && candidate.free.every(id => other.free.includes(id)) && (other.start < candidate.start || other.end > candidate.end || other.free.length > candidate.free.length || oi < index)));
  });
}
export function activityIcs(activity: GroupActivity): string {
  const escape = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const stamp = (minutes: number) => { const d = dateFromOccurrenceKey(activity.date); d.setHours(0, minutes, 0, 0); return `${occurrenceDateKey(d).replaceAll('-', '')}T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`; };
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kezhi//Group activity//ZH', 'BEGIN:VEVENT', `UID:${activity.id}@kezhi.local`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')}`, `DTSTART:${stamp(activity.start)}`, `DTEND:${stamp(activity.end)}`,
    `SUMMARY:${escape(activity.title)}`, `DESCRIPTION:${escape(`参与者：${activity.participants.join('、')}；请各自确认是否参加。`)}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}
