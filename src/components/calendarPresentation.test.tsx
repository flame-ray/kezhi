import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultPresets, demoCourses } from "../data/demo";
import type { CourseMeeting } from "../domain/schedule";
import { buildWeekView } from "../domain/scheduleEngine";
import { EmptySchedule } from "./EmptySchedule";
import { TodayAgenda } from "./TodayAgenda";
import { WeekCalendar } from "./WeekCalendar";

const calendar = { weekOneStartsOn: new Date(2026, 8, 14, 12), teachingStartsOn: new Date(2026, 8, 17, 12) };
const today = new Date(2026, 8, 17, 12);
const noop = () => {};

function renderWeek(courses: CourseMeeting[]) {
  return renderToStaticMarkup(<WeekCalendar
    today={today}
    view={buildWeekView(courses, calendar, 1)}
    previousView={buildWeekView(courses, calendar, 0)}
    nextView={buildWeekView(courses, calendar, 2)}
    preset={defaultPresets[0]}
    canGoPrevious={false}
    canGoNext
    onSelect={noop} onMove={noop} onCreate={noop} onChangeWeek={noop}
  />);
}

afterEach(() => vi.useRealTimers());

describe("calendar presentation", () => {
  it("keeps seven dated columns per page and identifies today accessibly", () => {
    const html = renderWeek([]);
    expect(html.match(/class="day-heading /g)).toHaveLength(21);
    expect(html.match(/aria-current="date"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="9 月 17 日 今天"');
    expect(html).toContain("calendar-glass-view");
    expect(html).toContain("按住约 0.8 秒添加课程");
  });

  it("retains non-current and pre-opening lessons without exposing overlapping titles", () => {
    const courses: CourseMeeting[] = [
      { ...demoCourses[0], id: "odd", day: 2, weeks: [1, 3], title: "单周课程" },
      { ...demoCourses[0], id: "even", day: 2, weeks: [2, 4], title: "双周课程" },
    ];
    const before = JSON.stringify(courses);
    const html = renderWeek(courses);
    expect(html).toContain("before-teaching");
    expect(html).toContain("not-this-week");
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain("此时段共 2 门课程");
    expect(html).toContain("共 2 门 ›");
    expect(JSON.stringify(courses)).toBe(before);
  });

  it("keeps cancellation and teacher information in the accessible card name", () => {
    const html = renderWeek([{ ...demoCourses[0], day: 4, location: "", teacher: "林老师", status: "cancelled" }]);
    expect(html).toMatch(/aria-label="[^"]*教室待定，林老师[^"]*本次停课/);
    expect(html).toContain("occurrence-cancelled");
  });

  it("renders the new daily hierarchy while keeping date navigation and course information", () => {
    vi.useFakeTimers();
    vi.setSystemTime(today);
    const html = renderToStaticMarkup(<TodayAgenda
      courses={[{ ...demoCourses[0], day: 4, location: "", teacher: "" }]}
      calendar={calendar} preset={defaultPresets[0]}
      onSelect={noop} onCreate={noop} onOpenWeek={noop}
    />);
    expect(html).toContain("agenda-glass-view");
    expect(html).toContain("今天的安排");
    expect(html).toContain("当天安排");
    expect(html).toContain("1 门课程");
    expect(html).toContain("教室待定");
    expect(html).toContain('aria-label="可左右滑动的日期选择"');
    expect(html).toContain('aria-current="date"');
    expect(html).toContain("周课表");
  });

  it("starts empty with import and manual actions, without sample lessons", () => {
    const html = renderToStaticMarkup(<EmptySchedule onImport={noop} onCreate={noop} />);
    expect(html).toContain("导入你的第一张课表");
    expect(html).toContain("导入教务课表");
    expect(html).toContain("手动添加课程");
    expect(html).not.toContain("大学英语");
    expect(html).toContain('class="empty-calendar-mark" aria-hidden="true"');
  });
});
