import type { CourseMeeting } from "../domain/schedule";
import { normalizeWeeks } from "../domain/courseWeeks";

export type SyncChoice = "local" | "official";
export type SyncChangeKind = "added" | "removed" | "modified";

export interface ScheduleSyncChange {
  id: string;
  kind: SyncChangeKind;
  title: string;
  local?: CourseMeeting;
  official?: CourseMeeting;
  changedFields: string[];
}

export interface ScheduleSyncPlan {
  changes: ScheduleSyncChange[];
  unchangedCount: number;
  checkedAt: string;
}

// Field order is persisted via officialFingerprint. Exclude local IDs, colors and reminders.
const comparableFields = [
  { key: "courseCode", label: "课程编号" },
  { key: "title", label: "课程名称" },
  { key: "teacher", label: "教师" },
  { key: "day", label: "星期" },
  { key: "startPeriod", label: "开始节次" },
  { key: "endPeriod", label: "结束节次" },
  { key: "weeks", label: "周次" },
  { key: "location", label: "教室" },
  { key: "note", label: "备注" },
] as const;

export function createScheduleSyncPlan(localCourses: CourseMeeting[], officialCourses: CourseMeeting[], now = new Date()): ScheduleSyncPlan {
  const localSchoolCourses = localCourses.filter(isSchoolCourse);
  const officialSchoolCourses = officialCourses.map((course) => ({ ...course, source: "school" as const }));
  const unmatchedOfficial = new Map(officialSchoolCourses.map((course) => [course.id, course]));
  const matches: Array<{ local: CourseMeeting; official: CourseMeeting }> = [];

  // Resolve each stronger kind of match for every local meeting first. Otherwise
  // an earlier course can steal another section's exact match via the fallback.
  // Content can still match when a previous sync preserved a local ID.
  let remaining = localSchoolCourses;
  for (const keyOf of matchKeys) {
    if (!remaining.length || !unmatchedOfficial.size) break;
    const groups = new Map<string, CourseMeeting[]>();
    for (const official of unmatchedOfficial.values()) {
      const key = keyOf(official);
      if (!key) continue;
      const group = groups.get(key) ?? [];
      group.push(official);
      groups.set(key, group);
    }
    remaining = remaining.filter(local => {
      const key = keyOf(local);
      const candidates = key ? groups.get(key) : undefined;
      if (!candidates?.length) return true;
      let closest = 0;
      for (let i = 1; i < candidates.length; i++) {
        if (similarity(candidates[i], local) > similarity(candidates[closest], local)) closest = i;
      }
      const [official] = candidates.splice(closest, 1);
      matches.push({ local, official });
      unmatchedOfficial.delete(official.id);
      return false;
    });
  }


  const changes: ScheduleSyncChange[] = [];
  let unchangedCount = 0;
  for (const pair of matches) {
    const changedFields = findChangedFields(pair.local, pair.official);
    if (changedFields.length === 0) {
      unchangedCount += 1;
      continue;
    }
    changes.push({
      id: changeId("modified", pair.local.id, pair.official.id),
      kind: "modified",
      title: pair.official.title,
      local: pair.local,
      official: pair.official,
      changedFields,
    });
  }
  for (const local of remaining) {
    changes.push({
      id: changeId("removed", local.id),
      kind: "removed",
      title: local.title,
      local,
      changedFields: [],
    });
  }
  for (const official of unmatchedOfficial.values()) {
    changes.push({
      id: changeId("added", official.id),
      kind: "added",
      title: official.title,
      official,
      changedFields: [],
    });
  }

  return { changes, unchangedCount, checkedAt: now.toISOString() };
}

export function applyScheduleSyncPlan(
  localCourses: CourseMeeting[],
  plan: ScheduleSyncPlan,
  choices: Record<string, SyncChoice>,
): CourseMeeting[] {
  const result = [...localCourses];
  for (const change of plan.changes) {
    if (choices[change.id] !== "official") continue;

    if (change.kind === "added" && change.official) {
      if (!result.some((course) => course.id === change.official?.id)) result.push(change.official);
      continue;
    }
    if (change.kind === "removed" && change.local) {
      const index = result.findIndex((course) => course.id === change.local?.id);
      if (index >= 0) result.splice(index, 1);
      continue;
    }
    if (change.kind === "modified" && change.local && change.official) {
      const index = result.findIndex((course) => course.id === change.local?.id);
      if (index >= 0) {
        // Keep stable local identity so linked assignments and occurrence overrides survive.
        result.splice(index, 1, { ...change.official, id: change.local.id, color: change.local.color, reminderMinutes: change.local.reminderMinutes, status: "normal" });
      }
    }
  }
  return result;
}

function findChangedFields(local: CourseMeeting, official: CourseMeeting): string[] {
  return comparableFields
    .filter(({ key }) => !sameValue(local[key], official[key]))
    .map(({ label }) => label);
}

export function officialCourseFields(c: CourseMeeting) {
  return comparableFields.map(({ key }) => key === "weeks" ? normalizeWeeks(c.weeks) : c[key] ?? "");
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) return normalizeWeeks(left).join(",") === normalizeWeeks(right).join(",");
  return (left ?? "") === (right ?? "");
}

function isSchoolCourse(course: CourseMeeting): boolean {
  return course.source === "school" || (course.source === undefined && /^(zf|portal)-/.test(course.id));
}

const matchKeys: Array<(course: CourseMeeting) => string | undefined> = [
  course => course.id,
  course => JSON.stringify(officialCourseFields(course)),
  course => course.sourceKey?.trim().toLowerCase(),
  course => JSON.stringify([course.courseCode, course.title, course.teacher].map(value => value.trim().toLowerCase())),
];

function similarity(left: CourseMeeting, right: CourseMeeting): number {
  let score = 0;
  if (left.day === right.day) score += 4;
  if (left.startPeriod === right.startPeriod && left.endPeriod === right.endPeriod) score += 4;
  if (sameValue(left.weeks, right.weeks)) score += 3;
  if (left.location === right.location) score += 2;
  if (left.teacher === right.teacher) score += 1;
  return score;
}

function changeId(kind: SyncChangeKind, ...ids: string[]): string {
  return `${kind}:${ids.join(":")}`;
}
