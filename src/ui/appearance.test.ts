import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function environment(stored?: string) {
  const storage = new Map<string, string>(stored ? [["kezhi.appearance.material", stored]] : []);
  const media = new Map<string, EventTarget & { matches: boolean }>();
  const windowMock = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: vi.fn((key: string) => storage.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => { storage.set(key, value); }),
    },
    matchMedia: vi.fn((query: string) => {
      if (!media.has(query)) media.set(query, Object.assign(new EventTarget(), { matches: false }));
      return media.get(query)!;
    }),
  });
  const root = { dataset: {} as Record<string, string> };
  vi.stubGlobal("window", windowMock);
  vi.stubGlobal("document", { documentElement: root });
  return { storage, windowMock, root, media };
}

beforeEach(() => { vi.resetModules(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe("appearance preference", () => {
  it("keeps palette, material and system transparency preferences independent", async () => {
    const { storage, root, media } = environment("glass");
    const appearance = await import("./appearance");
    const cleanup = appearance.initializeAppearance();
    expect(root.dataset.palette).toBe("amber");
    expect(appearance.setAppearancePalette("blue")).toBe(true);
    expect(root.dataset.palette).toBe("blue");
    expect(appearance.setAppearancePalette("amber")).toBe(true);
    const contrast = media.get("(prefers-contrast: more)")!;
    contrast.matches = true;
    contrast.dispatchEvent(new Event("change"));
    expect(root.dataset).toMatchObject({ appearance: "solid", materialPreference: "glass", palette: "amber" });
    expect(storage.get("kezhi.appearance.palette")).toBe("amber");
    cleanup();
  });
  it("defaults to glass and ignores invalid saved values", async () => {
    const { root } = environment("unexpected");
    const appearance = await import("./appearance");
    const cleanup = appearance.initializeAppearance();
    expect(appearance.getAppearanceMaterial()).toBe("glass");
    expect(root.dataset.appearance).toBe("glass");
    cleanup();
  });

  it("loads a solid preference before rendering and persists changes", async () => {
    const { root, storage } = environment("solid");
    const appearance = await import("./appearance");
    const cleanup = appearance.initializeAppearance();
    expect(root.dataset.appearance).toBe("solid");
    expect(appearance.setAppearanceMaterial("glass")).toBe(true);
    expect(storage.get("kezhi.appearance.material")).toBe("glass");
    expect(root.dataset.appearance).toBe("glass");
    cleanup();
  });

  it("keeps controls usable when storage is unavailable", async () => {
    const { windowMock, root } = environment();
    windowMock.localStorage.getItem.mockImplementation(() => { throw new Error("blocked"); });
    windowMock.localStorage.setItem.mockImplementation(() => { throw new Error("quota"); });
    const appearance = await import("./appearance");
    const cleanup = appearance.initializeAppearance();
    expect(appearance.getAppearanceMaterial()).toBe("glass");
    expect(appearance.setAppearanceMaterial("solid")).toBe(false);
    expect(appearance.getAppearanceMaterial()).toBe("solid");
    expect(root.dataset.appearance).toBe("solid");
    cleanup();
  });

  it.each(["(prefers-reduced-transparency: reduce)", "(prefers-contrast: more)", "(forced-colors: active)"])("honors %s without overwriting the user's preference", async query => {
    const { windowMock, root } = environment();
    const appearance = await import("./appearance");
    const cleanup = appearance.initializeAppearance();
    const listener = vi.fn();
    const unsubscribe = appearance.subscribeAppearance(listener);
    const feature = windowMock.matchMedia(query);
    feature.matches = true;
    feature.dispatchEvent(new Event("change"));
    expect(appearance.getAppearanceMaterial()).toBe("glass");
    expect(appearance.getEffectiveAppearanceMaterial()).toBe("solid");
    expect(root.dataset.materialPreference).toBe("glass");
    expect(root.dataset.appearance).toBe("solid");
    expect(root.dataset.transparencyReduced).toBe("true");
    expect(listener).toHaveBeenCalledTimes(1);
    feature.matches = false;
    feature.dispatchEvent(new Event("change"));
    expect(root.dataset.appearance).toBe("glass");
    unsubscribe();
    cleanup();
  });

  it("updates from another window and ignores unrelated storage changes", async () => {
    const { windowMock, storage, root } = environment();
    const appearance = await import("./appearance");
    const cleanup = appearance.initializeAppearance();
    appearance.setAppearanceMaterial("solid");
    storage.set("kezhi.appearance.material", "glass");
    windowMock.dispatchEvent(Object.assign(new Event("storage"), { key: "unrelated" }));
    expect(root.dataset.appearance).toBe("solid");
    windowMock.dispatchEvent(Object.assign(new Event("storage"), { key: "kezhi.appearance.material" }));
    expect(root.dataset.appearance).toBe("glass");
    cleanup();
  });

  it("reinitializes without duplicating listeners and cleans up subscriptions", async () => {
    const { windowMock } = environment();
    const appearance = await import("./appearance");
    const firstCleanup = appearance.initializeAppearance();
    const cleanup = appearance.initializeAppearance();
    const listener = vi.fn();
    const unsubscribe = appearance.subscribeAppearance(listener);
    windowMock.matchMedia("(prefers-contrast: more)").dispatchEvent(new Event("change"));
    expect(listener).toHaveBeenCalledTimes(1);
    firstCleanup();
    cleanup();
    windowMock.matchMedia("(prefers-contrast: more)").dispatchEvent(new Event("change"));
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    appearance.setAppearanceMaterial("solid");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("is safe without a browser environment", async () => {
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);
    const appearance = await import("./appearance");
    expect(appearance.getAppearanceMaterial()).toBe("glass");
    expect(appearance.prefersSolidSurfaces()).toBe(false);
    expect(() => appearance.initializeAppearance()()).not.toThrow();
  });
});
