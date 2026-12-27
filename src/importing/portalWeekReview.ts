import type { CourseMeeting } from "../domain/schedule";
import { parseSchoolWeeks as parseConfirmedPortalWeeks } from "./schoolSchedule";
export { parseConfirmedPortalWeeks };

export interface PortalWeekReview {
  course: Omit<CourseMeeting, "weeks">;
  sourceText: string;
  parity?: "odd" | "even";
}
export interface PortalWeekDecision { text: string; skip?: boolean; }

export function resolvePortalWeekReview(review: PortalWeekReview, text: string): CourseMeeting | undefined {
  const weeks = parseConfirmedPortalWeeks(text).filter(week => !review.parity || week % 2 === (review.parity === "odd" ? 1 : 0));
  if (!weeks.length) return undefined;
  return { ...review.course, weeks };
}
