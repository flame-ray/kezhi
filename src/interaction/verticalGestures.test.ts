import { describe, expect, it } from "vitest";
import { dragSample, pullThreshold, shouldExpandWeek, snapSheet } from "./verticalGestures";

describe("course sheet detents", () => {
  it("ignores tap jitter, holds and reversed short flicks", () => {
    expect(snapSheet("middle", 844, 10, 1)).toBe("middle");
    expect(snapSheet("middle", 844, 37, 0)).toBe("middle");
    expect(snapSheet("middle", 844, 44, -.9)).toBe("middle");
  });
  it("projects quick swipes without skipping the middle stop", () => {
    expect(snapSheet("middle", 844, -35, -.85)).toBe("full");
    expect(snapSheet("full", 844, 32, 1.8)).toBe("middle");
    expect(snapSheet("peek", 620, -28, -1.3)).toBe("middle");
  });
  it("crosses two stops on a continuous long drag", () => {
    expect(snapSheet("peek", 844, -501, 0)).toBe("full");
    expect(snapSheet("full", 844, 470, 0)).toBe("peek");
  });
  it("dismisses only when pulled past the last stop or flicked down at peek", () => {
    expect(snapSheet("peek", 844, 45, 0)).toBe("peek");
    expect(snapSheet("peek", 844, 45, 1)).toBe("dismiss");
    expect(snapSheet("middle", 844, 334, 0)).toBe("peek");
    expect(snapSheet("middle", 844, 420, 0)).toBe("dismiss");
  });
  it("resets velocity after a pause", () => {
    const sample = { y: 20, time: 32, velocity: 2 };
    expect(dragSample(sample, 22, 170).velocity).toBe(0);
    expect(dragSample(sample, 30, 40).velocity).toBeGreaterThan(1);
  });
});

describe("pull to focus", () => {
  it("keeps the distance reachable on short and tall screens", () => {
    expect(pullThreshold(360)).toBe(58);
    expect(pullThreshold(1400)).toBe(84);
  });
  it("rejects accidental pulls and deliberate reversals", () => {
    expect(shouldExpandWeek(33, 2, 80)).toBe(false);
    expect(shouldExpandWeek(81, -.55, 80)).toBe(false);
    expect(shouldExpandWeek(79, .1, 80)).toBe(false);
    expect(shouldExpandWeek(52, .95, 80)).toBe(true);
    expect(shouldExpandWeek(81, 0, 80)).toBe(true);
  });
});
