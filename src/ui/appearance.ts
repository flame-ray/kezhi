export type AppearanceMaterial = "glass" | "solid";

const storageKey = "kezhi.appearance.material";
const transparencyQueries = [
  "(prefers-reduced-transparency: reduce)",
  "(prefers-contrast: more)",
  "(forced-colors: active)",
] as const;
const listeners = new Set<() => void>();
let sessionMaterial: AppearanceMaterial | undefined;
let cleanup: (() => void) | undefined;

export function normalizeAppearanceMaterial(value: unknown): AppearanceMaterial {
  return value === "solid" ? "solid" : "glass";
}

/** A blocked storage API must never prevent the application from opening. */
export function getAppearanceMaterial(): AppearanceMaterial {
  if (sessionMaterial) return sessionMaterial;
  try { return normalizeAppearanceMaterial(window.localStorage.getItem(storageKey)); }
  catch { return "glass"; }
}

export function prefersSolidSurfaces(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return transparencyQueries.some(query => window.matchMedia(query).matches);
}

export function getEffectiveAppearanceMaterial(): AppearanceMaterial {
  return prefersSolidSurfaces() ? "solid" : getAppearanceMaterial();
}

function applyAppearance() {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.appearance = getEffectiveAppearanceMaterial();
    document.documentElement.dataset.materialPreference = getAppearanceMaterial();
    document.documentElement.dataset.transparencyReduced = String(prefersSolidSurfaces());
  }
  listeners.forEach(listener => listener());
}

/** Returns false if the choice is applied for this session but cannot be saved. */
export function setAppearanceMaterial(material: AppearanceMaterial): boolean {
  sessionMaterial = normalizeAppearanceMaterial(material);
  let saved = true;
  try { window.localStorage.setItem(storageKey, sessionMaterial); }
  catch { saved = false; }
  applyAppearance();
  return saved;
}

export function subscribeAppearance(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Called before React renders, preventing a flash of the wrong material. */
export function initializeAppearance(): () => void {
  cleanup?.();
  if (typeof window === "undefined") return () => {};
  const media = window.matchMedia ? transparencyQueries.map(query => window.matchMedia(query)) : [];
  const updateFromStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== storageKey) return;
    sessionMaterial = undefined;
    applyAppearance();
  };
  media.forEach(query => query.addEventListener?.("change", applyAppearance));
  window.addEventListener("storage", updateFromStorage);
  applyAppearance();
  const dispose = () => {
    media.forEach(query => query.removeEventListener?.("change", applyAppearance));
    window.removeEventListener("storage", updateFromStorage);
    if (cleanup === dispose) cleanup = undefined;
  };
  cleanup = dispose;
  return dispose;
}
