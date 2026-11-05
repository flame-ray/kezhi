import { describe, expect, it } from 'vitest';
import type { ScheduleSnapshot } from '../domain/schedule';
import { activityIcs, commonCourseCandidates, compareDay, createMember, decodeMemberShare, emptyGroups, encodeMemberShare, findCommonSlots, memberDay, parseGroupState, shareableSchedule } from './groupSchedules';
import { applyMemberPayload, memberCheckDue } from './memberSync';

function snapshot(overrides: Partial<ScheduleSnapshot> = {}): ScheduleSnapshot {
  return { courses: [{ id: 'math', courseCode: 'M', title: '高数', teacher: '老师', location: 'A101', day: 4, startPeriod: 1, endPeriod: 2, weeks: [1, 3], color: 'blue', source: 'school', note: 'private-note' }],
    presets: [{ id: 'summer', name: '夏季', periods: [{ index: 1, start: '08:20', end: '09:05' }, { index: 2, start: '09:10', end: '09:55' }] }], activePresetId: 'summer',
    academicYear: 2026, semester: 1, studentGrade: 1, termStartsOn: '2026-09-14', teachingStartsOn: '2026-09-17', accountId: 'private-account', ...overrides };
}
const member = (name = '小林', overrides: Partial<ScheduleSnapshot> = {}) => createMember(name, snapshot(overrides));
const options = { from: '2026-09-17', through: '2026-09-17', start: 480, end: 720, duration: 60, buffer: 15, minimum: 1, lunch: false };
const row = { kcmc: '高数', kch: 'M', xqj: 4, jc: '1-2', zcd: '1-3周(单)', xm: '老师', cdmc: 'A101' };

describe('independent member schedules', () => {
  it('does not share accounts, notes, grades or selection state', () => {
    const s = snapshot();
    const shared = encodeMemberShare(createMember('小林', s));
    expect(shared).not.toContain('private-account'); expect(shared).not.toContain('private-note');
    expect(shared).not.toContain('selectionAssistant'); expect(shared).not.toContain('grades');
    expect(s.accountId).toBe('private-account'); expect(s.courses[0].note).toBe('private-note');
  });
  it('busy-only sharing hides course names, room, teacher and source identifiers', () => {
    const m = member(); m.snapshot.courses[0].sourceKey = 'private-section';
    const contents = encodeMemberShare(m, true);
    expect(contents).not.toContain('高数'); expect(contents).not.toContain('A101'); expect(contents).not.toContain('老师'); expect(contents).not.toContain('private-section');
    expect(decodeMemberShare(contents).snapshot.courses[0].title).toBe('忙碌');
  });
  it('imported files cannot smuggle account bindings or enable auto checks', () => {
    const share = JSON.parse(encodeMemberShare(member()));
    share.binding = { accountId: 'secret', schoolId: 'ndnu' }; share.daily = true;
    const parsed = decodeMemberShare(JSON.stringify(share));
    expect(parsed.binding).toBeUndefined(); expect(parsed.daily).toBe(false);
  });
  it('accepts existing schedule backups without restoring private metadata', () => {
    const parsed = decodeMemberShare(JSON.stringify({ ...snapshot(), format: 'kezhi-schedule', version: 1 }));
    expect(parsed.snapshot.courses).toHaveLength(1); expect(parsed.snapshot.accountId).toBeUndefined();
  });
  it('requires explicitly specified calendars', () => {
    expect(() => createMember('测试', snapshot({ termStartsOn: undefined }))).toThrow();
    expect(() => shareableSchedule(snapshot({ termStartsOn: '2026-09-15' }))).toThrow();
    expect(() => shareableSchedule(snapshot({ teachingStartsOn: '2026-02-31' }))).toThrow();
  });
  it('preserves state on roundtrip and rejects duplicate identities', () => {
    const m = member(), value = { ...emptyGroups(), groups: [{ id: 'g', name: '宿舍', members: [m] }] };
    expect(parseGroupState(value).groups[0].members[0].id).toBe(m.id);
    expect(() => parseGroupState({ ...value, groups: [...value.groups, ...value.groups] })).toThrow();
  });
  it('invalid local data is not silently treated as empty', () => {
    expect(() => parseGroupState({ version: 1, groups: 'bad', activities: [] })).toThrow();
    expect(() => decodeMemberShare('not-json')).toThrow();
  });
  it('uses each member’s own term and actual bell times', () => {
    const a = member('甲'), b = member('乙', { termStartsOn: '2026-09-07', teachingStartsOn: '2026-09-07' });
    expect(memberDay(a, '2026-09-17').slots[0].start).toBe(500);
    expect(memberDay(b, '2026-09-17').slots).toHaveLength(0);
    const c = member('丙', { presets: [{ id: 'summer', name: '另一个学校', periods: [{ index: 1, start: '09:00', end: '09:45' }, { index: 2, start: '09:50', end: '10:35' }] }] });
    expect(memberDay(c, '2026-09-17').slots[0].start).toBe(540);
  });
  it('does not equate course names with teaching groups', () => {
    const a = member('甲'), b = member('乙');
    expect(commonCourseCandidates([a, b], '2026-09-17')[0].matchingDetails).toBe(true);
    b.snapshot.courses[0].location = '其他教室';
    expect(commonCourseCandidates([a, b], '2026-09-17')[0].matchingDetails).toBe(false);
    b.snapshot.courses[0].title = '另一门课';
    expect(commonCourseCandidates([a, b], '2026-09-17')).toEqual([]);
  });
  it('does not call dates before/after coverage free', () => {
    const m = member();
    expect(memberDay(m, '2026-09-14').known).toBe(false);
    expect(memberDay(m, '2026-10-20').known).toBe(false);
    expect(findCommonSlots([m], { ...options, from: '2026-10-20', through: '2026-10-20' })).toEqual([]);
  });
  it('treats missing period mappings as unknown', () => {
    const m = member(); m.snapshot.courses[0].endPeriod = 3;
    expect(memberDay(m, '2026-09-17').known).toBe(false);
  });
  it('respects odd weeks and explicit cancellation', () => {
    const m = member();
    expect(memberDay(m, '2026-09-24').slots).toEqual([]);
    m.snapshot.courseExceptions = [{ courseId: 'math', originalDate: '2026-09-17', kind: 'cancel' }];
    expect(memberDay(m, '2026-09-17').slots).toEqual([]);
  });
  it('moves only one occurrence to the actual new day', () => {
    const m = member(); m.snapshot.courseExceptions = [{ courseId: 'math', originalDate: '2026-09-17', kind: 'move', targetDate: '2026-09-18', startPeriod: 1, endPeriod: 2, location: 'B202' }];
    expect(memberDay(m, '2026-09-17').slots).toEqual([]);
    expect(memberDay(m, '2026-09-18').slots[0].location).toBe('B202');
    expect(memberDay(m, '2026-10-01').slots).toHaveLength(1);
  });
  it('uses buffers and duration without rounding to lesson numbers', () => {
    const m = member(); const slots = findCommonSlots([m], options);
    expect(slots).toHaveLength(1); expect(slots[0].start).toBe(610); expect(slots[0].end).toBe(720);
  });
  it('shows all busy, mixed and all free states', () => {
    const a = member('甲'), b = member('乙', { courses: [] }); b.through = '2026-10-01';
    const busy = compareDay([a, b], '2026-09-17').find(s => s.start === 500)!;
    expect(busy.free).toEqual([b.id]); expect(busy.busy).toEqual([a.id]);
  });
  it('does not splice rotating participants into a false continuous activity', () => {
    const a = member('甲'), b = member('乙');
    a.snapshot.presets[0].periods = [{ index: 1, start: '09:00', end: '09:30' }, { index: 2, start: '09:30', end: '10:00' }];
    b.snapshot.presets[0].periods = [{ index: 1, start: '08:00', end: '08:30' }, { index: 2, start: '08:30', end: '09:00' }];
    expect(findCommonSlots([a, b], { ...options, start: 480, end: 600, buffer: 0, duration: 90 })).toEqual([]);
  });
  it('honors local activities as occupied time for their participants', () => {
    const m = member();
    const slots = findCommonSlots([m], { ...options, buffer: 0, activities: [{ id: 'activity', title: '讨论', date: options.from, start: 595, end: 720, participants: [m.name], participantIds: [m.id] }] });
    expect(slots).toEqual([]);
  });
  it('keeps a continuous free person across other people’s changing schedules', () => {
    const a = member('甲', { courses: [] }); a.through = '2026-10-01';
    const b = member('乙');
    const slots = findCommonSlots([a, b], { ...options, duration: 180, minimum: 1, buffer: 0 });
    expect(slots.some(s => s.start === 480 && s.end === 720 && s.free.includes(a.id))).toBe(true);
  });
  it('rejects invalid ranges and empty selection', () => {
    expect(() => findCommonSlots([member()], { ...options, through: '2027-02-01' })).toThrow();
    expect(() => findCommonSlots([], options)).toThrow();
    expect(() => compareDay([member()], '2026-09-17', 1000, 900)).toThrow();
  });
  it('ICS uses the actual selected local time, escapes text and handles midnight', () => {
    const text = activityIcs({ id: 'activity', date: '2026-09-17', start: 600, end: 1440, title: '学习,讨论\n继续', participants: ['甲'] });
    expect(text).toContain('DTSTART:20260917T100000'); expect(text).toContain('DTEND:20260918T000000');
    expect(text).toContain('SUMMARY:学习\\,讨论\\n继续');
  });
});

describe('member daily check safety', () => {
  function bound() { return { ...member(), binding: { schoolId: 'ndnu', accountId: 'account', loginUrl: 'https://jwgl.ndnu.edu.cn/' }, daily: true }; }
  it('is opt-in and at most once per local date', () => {
    const m = bound(), now = new Date(2026, 9, 15, 9);
    expect(memberCheckDue(m, now)).toBe(true);
    expect(memberCheckDue({ ...m, checkedAt: now.toISOString() }, now)).toBe(false);
    expect(memberCheckDue({ ...m, daily: false }, now)).toBe(false);
    expect(memberCheckDue({ ...m, binding: undefined }, now)).toBe(false);
  });
  it('retains the old snapshot on empty or partially invalid responses', () => {
    const m = bound();
    expect(applyMemberPayload(m, []).snapshot).toEqual(m.snapshot);
    expect(applyMemberPayload(m, [row, {}]).successAt).toBeUndefined();
  });
  it('updates official lessons while keeping local ones and an undo snapshot', () => {
    const m = bound(); m.snapshot.courses.push({ ...m.snapshot.courses[0], id: 'manual', source: 'local', title: '自主学习' });
    const next = applyMemberPayload(m, [{ ...row, cdmc: '新教室' }]);
    expect(next.previous).toEqual(m.snapshot); expect(next.snapshot.courses.some(c => c.title === '自主学习')).toBe(true);
    expect(next.snapshot.courses.some(c => c.location === '新教室')).toBe(true); expect(m.snapshot.courses[0].location).toBe('A101');
  });
  it('does not automatically rewrite date-specific exceptions', () => {
    const m = bound(); m.snapshot.courseExceptions = [{ courseId: 'math', originalDate: '2026-09-17', kind: 'cancel' }];
    expect(applyMemberPayload(m, [{ ...row, cdmc: '新教室' }]).snapshot).toEqual(m.snapshot);
  });
  it('holds mass removals for review', () => {
    const m = bound(); m.snapshot.courses = Array.from({ length: 5 }, (_, i) => ({ ...m.snapshot.courses[0], id: `s${i}`, title: `旧课${i}`, courseCode: `old${i}` }));
    const next = applyMemberPayload(m, [row]); expect(next.snapshot).toEqual(m.snapshot); expect(next.syncMessage).toContain('大量删课');
  });
});
