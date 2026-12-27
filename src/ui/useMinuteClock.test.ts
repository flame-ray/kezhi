import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribeMinuteClock } from "./useMinuteClock";

let page: EventTarget & { hidden: boolean };
const unsubscribe: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 8, 20, 23, 59, 58, 750));
  page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
});

afterEach(() => {
  for (const stop of unsubscribe.splice(0)) stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("minute clock", () => {
  it("shares one timer, ticks at the next whole minute and stops with the last subscriber", () => {
    const agenda = vi.fn(), dialog = vi.fn();
    const stopAgenda = subscribeMinuteClock(agenda);
    const stopDialog = subscribeMinuteClock(dialog);
    unsubscribe.push(stopAgenda, stopDialog);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1249);
    expect(agenda).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(agenda).toHaveBeenCalledOnce();
    expect(dialog).toHaveBeenCalledOnce();

    stopDialog();
    vi.advanceTimersByTime(60_000);
    expect(agenda).toHaveBeenCalledTimes(2);
    expect(dialog).toHaveBeenCalledOnce();
    stopAgenda();
    window.dispatchEvent(new Event("focus"));
    page.dispatchEvent(new Event("visibilitychange"));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("pauses while hidden and realigns on visibility and focus after a clock change", () => {
    const listener = vi.fn();
    unsubscribe.push(subscribeMinuteClock(listener));
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("focus"));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(100_000);
    expect(listener).not.toHaveBeenCalled();

    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    expect(listener).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(21_250);
    expect(listener).toHaveBeenCalledTimes(2);
    vi.setSystemTime(new Date(2026, 8, 21, 9, 45, 59));
    window.dispatchEvent(new Event("focus"));
    expect(listener).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(listener).toHaveBeenCalledTimes(4);
  });
});
