import type { CourseMeeting, DayOfWeek } from "../domain/schedule";
import { parseSchoolPeriods, parseSchoolWeeks as parseWeeks, schoolCourseColor, stableHash } from "./schoolSchedule";
export { parseWeeks };

export interface ScheduleAdapterResult {
  courses: CourseMeeting[];
  sourceRows: number;
  warnings: string[];
}

export function parseZhengfangSchedule(rows: unknown): ScheduleAdapterResult {
  if (!Array.isArray(rows)) throw new Error("课表数据不是有效的课程列表");

  const courses = new Map<string, CourseMeeting>();
  const warnings: string[] = [];
  rows.forEach((value, index) => {
    if (!isRecord(value)) {
      warnings.push(`第 ${index + 1} 条记录格式无效，已跳过`);
      return;
    }

    const title = readText(value, "kcmc");
    const day = parseDay(value.xqj, value.xqjmc);
    const periods = parseSchoolPeriods(readField(value, "jc", "jcs"));
    const weeks = parseWeeks(readField(value, "zcd", "zcdmc"));
    if (!title || !day || !periods || weeks.length === 0) {
      warnings.push(`第 ${index + 1} 条记录缺少课程名称、星期、节次或周次，已跳过`);
      return;
    }

    const courseCode = readText(value, "kch_id", "kch") || "ZF-COURSE";
    const teacher = readText(value, "xm", "jsxm", "jsxx") || "未设置教师";
    const location = readText(value, "cdmc", "jxdd") || "未设置教室";
    const className = readText(value, "jxbmc");
    const sourceKey = readText(value, "jxb_id", "do_jxb_id") || [courseCode, title, teacher].join("|");
    const identity = [courseCode, title, day, periods.startPeriod, periods.endPeriod, weeks.join("."), location, teacher].join("|");
    const hash = stableHash(identity);
    const id = `zf-${hash.toString(36)}`;
    courses.set(id, {
      id,
      courseCode,
      title,
      teacher,
      location,
      day,
      ...periods,
      weeks,
      color: schoolCourseColor(sourceKey),
      status: "normal",
      note: className ? `教学班：${className}` : undefined,
      source: "school",
      sourceKey,
    });
  });

  return { courses: [...courses.values()], sourceRows: rows.length, warnings };
}

function parseDay(rawDay: unknown, rawLabel: unknown): DayOfWeek | undefined {
  for (const value of [rawDay, rawLabel]) {
    const day = String(value ?? "").trim().match(/^(?:星期|周|礼拜)?(0?[1-7]|[一二三四五六日天])$/)?.[1];
    if (day) return (Number(day) || "一二三四五六日".indexOf(day === "天" ? "日" : day) + 1) as DayOfWeek;
  }
  return undefined;
}

function readText(record: Record<string, unknown>, ...keys: string[]): string {
  return readField(record, ...keys).slice(0, 200);
}

// Parse complete time expressions. Truncating a bad suffix can create a valid-looking range.
function readField(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
