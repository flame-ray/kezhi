import { alignImportedWeeks, suggestAcademicCalendar } from '../domain/academicCalendar';
import { occurrenceDateKey } from '../domain/courseExceptions';
import { parseZhengfangSchedule } from '../importing/zhengfangAdapter';
import { applyScheduleSyncPlan, createScheduleSyncPlan } from '../sync/scheduleSync';
import { shareableSchedule, type MemberSchedule } from './groupSchedules';

export function memberCheckDue(member: MemberSchedule, now = new Date()): boolean {
  if (!member.daily || !member.binding || member.binding.schoolId !== 'ndnu') return false;
  return !member.checkedAt || occurrenceDateKey(new Date(member.checkedAt)) < occurrenceDateKey(now);
}
export function applyMemberPayload(member: MemberSchedule, rows: unknown, now = new Date()): MemberSchedule {
  const official = parseZhengfangSchedule(rows);
  const suggestion = suggestAcademicCalendar({ schoolId: member.binding?.schoolId, academicYear: member.snapshot.academicYear!, semester: member.snapshot.semester!, studentGrade: member.snapshot.studentGrade });
  const aligned = alignImportedWeeks(official.courses, suggestion.importWeekOffset);
  const checkedAt = now.toISOString();
  if (official.warnings.length || !official.courses.length || !aligned.courses.length) return { ...member, checkedAt, syncMessage: '官方数据为空或不完整，已保留旧课表，请重新登录核对导入' };
  const plan = createScheduleSyncPlan(member.snapshot.courses, aligned.courses.map(c => ({ ...c, note: undefined })), now);
  const removed = plan.changes.filter(c => c.kind === 'removed').length;
  const oldCount = member.snapshot.courses.filter(c => c.source === 'school').length;
  if (removed >= Math.max(2, Math.ceil(oldCount / 2)) || (plan.changes.length > 0 && member.snapshot.courseExceptions?.length)) {
    return { ...member, checkedAt, syncMessage: '检测到大量删课或与单次调课有关的变化，已保留旧课表，请人工核对导入' };
  }
  if (!plan.changes.length) return { ...member, checkedAt, successAt: checkedAt, syncMessage: '检查成功，课表无变化' };
  const courses = applyScheduleSyncPlan(member.snapshot.courses, plan, Object.fromEntries(plan.changes.map(c => [c.id, 'official' as const])));
  return { ...member, previous: member.snapshot, previousCoverage: { from: member.from, through: member.through }, snapshot: shareableSchedule({ ...member.snapshot, courses }), checkedAt, successAt: checkedAt, updatedAt: checkedAt,
    syncMessage: `已更新 ${plan.changes.length} 项课程变化，可撤销本次更新` };
}
