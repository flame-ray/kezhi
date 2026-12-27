import { detectCourseWeekRule } from "./courseWeeks";

export type AlternatingWeekLabel = "单周" | "双周";

export function alternatingWeekLabel(weeks: number[]): AlternatingWeekLabel | undefined {
  const rule = detectCourseWeekRule(weeks);
  if (rule === "odd") return "单周";
  if (rule === "even") return "双周";
}
