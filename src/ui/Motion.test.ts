import { describe, expect, it } from "vitest";
import { buttonReleaseKeyframes, MOTION, navigationSpringKeyframes, reducedMotion } from "./Motion";
import { feedbackExclusions } from "./Feedback";

function pose(frame: Keyframe) {
  const values = String(frame.transform).match(/translate3d\(([-\d.]+)px,0,0\) scale\(([-\d.]+),([-\d.]+)\)/);
  if (!values) throw new Error(`Invalid spring pose: ${frame.transform}`);
  return { x: Number(values[1]), scaleX: Number(values[2]), scaleY: Number(values[3]) };
}

describe("bounded liquid interaction motion", () => {
  it("starts exactly at the visible interrupted position and shape", () => {
    const current = { x: 151.5, scaleX: 1.13, scaleY: .96 };
    const frames = navigationSpringKeyframes(current, 70, 280);
    expect(pose(frames[0])).toEqual(current);
    expect(pose(frames.at(-1)!)).toEqual({ x: 70, scaleX: 1, scaleY: 1 });
  });
  it("has a visible squash/stretch and capped overshoot", () => {
    const frames = navigationSpringKeyframes({ x: 0, scaleX: 1, scaleY: 1 }, 140, 280).map(pose);
    expect(Math.max(...frames.map(frame => frame.scaleX))).toBeGreaterThan(1.12);
    expect(Math.min(...frames.map(frame => frame.scaleY))).toBeLessThan(.94);
    expect(Math.max(...frames.map(frame => frame.x))).toBeGreaterThan(140);
    expect(Math.max(...frames.map(frame => frame.x))).toBeLessThanOrEqual(147);
  });
  it.each([0, 280])("never shoots past the navigation edges on tab %s", target => {
    const frames = navigationSpringKeyframes({ x: 140, scaleX: 1, scaleY: 1 }, target, 280).map(pose);
    expect(frames.every(frame => frame.x >= 0 && frame.x <= 280)).toBe(true);
  });
  it("uses monotonically timed keyframes with an identity endpoint", () => {
    const frames = navigationSpringKeyframes({ x: 3, scaleX: .98, scaleY: 1.02 }, 65, 280);
    expect(frames[0].offset).toBe(0);
    expect(frames.at(-1)?.offset).toBe(1);
    expect(frames.every((frame, i) => i === 0 || Number(frame.offset) > Number(frames[i - 1].offset))).toBe(true);
    expect(buttonReleaseKeyframes(.93, .94).at(-1)?.transform).toBe("scale(1,1)");
  });
  it("reduces the rebound for large setting rows", () => {
    expect(buttonReleaseKeyframes(.98, .98, true)[1].transform).toBe("scale(1.022,0.989)");
  });
  it("preserves the exit lifecycle and excludes timetable gesture targets", () => {
    expect(MOTION.exit).toBe(200);
    for (const target of [".course-card", ".calendar-cell", ".agenda-course", ".sheet-handle", ".course-draft-slot", "[draggable=true]"]) expect(feedbackExclusions).toContain(target);
    expect(reducedMotion()).toBe(false);
  });
});
