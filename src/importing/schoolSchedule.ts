import { MAX_ACADEMIC_WEEK, MIN_ACADEMIC_WEEK, type CourseColor } from "../domain/schedule";

const colors: CourseColor[] = ["blue", "teal", "coral", "violet", "rose", "amber", "indigo"];

// Existing IDs and color choices depend on the original UTF-16 hash.
export function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

export function schoolCourseColor(key: string): CourseColor {
  return colors[stableHash(key) % colors.length];
}

/** Reject the whole expression when any part is ambiguous. A partial read could look like a deletion. */
export function parseSchoolWeeks(text: string): number[] {
  if (/\d\s+\d/.test(text)) return [];
  const normalized = text.trim().replace(/（/g, "(").replace(/）/g, ")")
    .replace(/[～~—–至－]/g, "-").replace(/[，、；;]/g, ",").replace(/\s+/g, "")
    .replace(/^周次[:：]?/, "").replace(/([单双])周(?=,|$)/g, "($1)");
  if (!normalized || normalized.length > 240) return [];
  const result = new Set<number>();
  for (const segment of normalized.split(",")) {
    const match = segment.match(/^第?(\d{1,2})(?:周?-第?(\d{1,2}))?周?(?:\(([单双])周?\))?$/);
    if (!match) return [];
    const first = Number(match[1]), last = Number(match[2] ?? match[1]);
    if (first < MIN_ACADEMIC_WEEK || last > MAX_ACADEMIC_WEEK || last < first) return [];
    for (let week = first; week <= last; week++) {
      if (!match[3] || week % 2 === (match[3] === "单" ? 1 : 0)) result.add(week);
    }
  }
  return [...result].sort((a, b) => a - b);
}

/** One meeting represents a contiguous period range, never gaps between listed periods. */
export function parseSchoolPeriods(text: string): { startPeriod: number; endPeriod: number } | undefined {
  if (/\d\s+\d/.test(text)) return undefined;
  const label = text.replace(/\s+/g, "").replace(/[～~—–至－]/g, "-");
  const match = label.match(/^第?(\d{1,2})(?:节?-第?(\d{1,2})|((?:[，、,]\d{1,2})+))?节?$/);
  if (!match) return undefined;
  const startPeriod = Number(match[1]);
  let endPeriod = Number(match[2] ?? match[1]);
  if (match[3]) {
    for (const item of match[3].slice(1).split(/[，、,]/)) {
      if (Number(item) !== endPeriod + 1) return undefined;
      endPeriod++;
    }
  }
  return startPeriod >= 1 && endPeriod >= startPeriod && endPeriod <= 30 ? { startPeriod, endPeriod } : undefined;
}
