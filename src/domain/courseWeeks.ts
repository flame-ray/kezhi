import { MAX_ACADEMIC_WEEK, MIN_ACADEMIC_WEEK } from "./schedule";

export type CourseWeekRule = "continuous" | "odd" | "even" | "custom";

export function detectCourseWeekRule(weeks: number[]): CourseWeekRule {
  const normalized = normalizeWeeks(weeks);
  if (normalized.length < 2) return "continuous";
  const step = normalized[1] - normalized[0];
  if (!normalized.every((week, index) => week === normalized[0] + step * index)) return "custom";
  if (step === 1) return "continuous";
  if (step === 2) return normalized[0] % 2 === 1 ? "odd" : "even";
  return "custom";
}

export function formatCourseWeeks(weeks: number[]): string {
  const sorted = normalizeWeeks(weeks);
  if (!sorted.length) return "未设置周次";
  if (sorted.length === 1) return `第 ${sorted[0]} 周`;
  const rule = detectCourseWeekRule(sorted);
  if (rule === "custom") return `第 ${sorted.join("、")} 周`;
  const range = `${sorted[0]}–${sorted.at(-1)}周`;
  return rule === "continuous" ? range : `${range} · ${rule === "odd" ? "单周" : "双周"}`;
}

export function resolveCourseWeeks(
  rule: CourseWeekRule,
  start: number,
  end: number,
  expression: string,
): number[] {
  if (rule === "custom") return parseWeekExpression(expression);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return [];
  const lower = clampWeek(Math.min(Math.round(start), Math.round(end)));
  const upper = clampWeek(Math.max(Math.round(start), Math.round(end)));
  return Array.from({ length: upper - lower + 1 }, (_, index) => lower + index)
    .filter((week) => rule === "continuous" || (rule === "odd" ? week % 2 === 1 : week % 2 === 0));
}

export function parseWeekExpression(expression: string): number[] {
  const result = new Set<number>();
  expression.replace(/，/g, ",").split(",").forEach((part) => {
    const value = part.trim();
    if (!value) return;
    const range = value.match(/^(\d+)\s*[-–—~至]\s*(\d+)$/);
    if (range) {
      const rawStart = Number(range[1]);
      const rawEnd = Number(range[2]);
      const lower = Math.max(MIN_ACADEMIC_WEEK, Math.min(rawStart, rawEnd));
      const upper = Math.min(MAX_ACADEMIC_WEEK, Math.max(rawStart, rawEnd));
      for (let week = lower; week <= upper; week += 1) result.add(week);
    } else if (/^\d+$/.test(value)) {
      const week = Number(value);
      if (week >= MIN_ACADEMIC_WEEK && week <= MAX_ACADEMIC_WEEK) result.add(week);
    }
  });
  return [...result].sort((a, b) => a - b);
}

export function formatCourseWeekExpression(weeks: number[]): string {
  const normalized = normalizeWeeks(weeks);
  return normalized.length ? normalized.join(", ") : "1-18";
}

export function normalizeWeeks(weeks: number[]): number[] {
  return [...new Set(weeks.filter((week) => Number.isInteger(week) && week >= MIN_ACADEMIC_WEEK && week <= MAX_ACADEMIC_WEEK))]
    .sort((left, right) => left - right);
}

function clampWeek(week: number): number {
  return Math.min(MAX_ACADEMIC_WEEK, Math.max(MIN_ACADEMIC_WEEK, week));
}
