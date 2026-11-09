import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DEFAULT_BACKGROUND_SETTINGS, normalizeBackgroundSettings, type BackgroundSettings, type BackgroundSnapshot } from "./backgroundTypes";
import { loadBackground, saveBackground } from "./backgroundStore";
import { prepareBackground } from "./backgroundMedia";

interface BackgroundContextValue {
  snapshot: BackgroundSnapshot;
  settings: BackgroundSettings;
  assetUrl?: string;
  posterUrl?: string;
  loading: boolean;
  busy: boolean;
  saving: boolean;
  error: string;
  playbackIssue: string;
  playbackRetry: number;
  importFile: (file: File) => Promise<boolean>;
  restoreDefault: () => Promise<boolean>;
  previewSettings: (patch: Partial<BackgroundSettings>) => void;
  commitSettings: () => Promise<boolean>;
  updateSettings: (patch: Partial<BackgroundSettings>) => Promise<boolean>;
  reportPlaybackIssue: (message: string) => void;
  retryPlayback: () => void;
}

const BackgroundContext = createContext<BackgroundContextValue | undefined>(undefined);
const emptySnapshot = (): BackgroundSnapshot => ({ settings: { ...DEFAULT_BACKGROUND_SETTINGS }, updatedAt: 0 });
const errorText = (error: unknown, fallback: string) => error instanceof Error && error.message ? error.message : fallback;

/** Owns the only writer and the only pair of Blob URLs for the current wallpaper. */
export function BackgroundProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<BackgroundSnapshot>(emptySnapshot);
  const [preview, setPreview] = useState<BackgroundSettings>();
  const [urls, setUrls] = useState<{ assetUrl?: string; posterUrl?: string }>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [playbackIssue, reportPlaybackIssue] = useState("");
  const [playbackRetry, setPlaybackRetry] = useState(0);
  const current = useRef(snapshot);
  const previewRef = useRef<BackgroundSettings | undefined>(undefined);
  const previewRevision = useRef(0);
  const ready = useRef(false);
  const exclusive = useRef(false);
  const mounted = useRef(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pendingSaves = useRef(0);
  const settingsCommit = useRef<{ revision: number; promise: Promise<boolean> } | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    void loadBackground().then(value => {
      if (!active) return;
      const restored = value ?? emptySnapshot();
      current.current = restored;
      setSnapshot(restored);
    }).catch(cause => {
      if (active) setError(errorText(cause, "无法读取本地背景，可重新选择图片或视频。"));
    }).finally(() => {
      if (!active) return;
      ready.current = true;
      setLoading(false);
    });
    return () => { active = false; mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!snapshot.asset) { setUrls({}); return; }
    const assetUrl = URL.createObjectURL(snapshot.asset.blob);
    const posterUrl = URL.createObjectURL(snapshot.asset.poster);
    setUrls({ assetUrl, posterUrl });
    reportPlaybackIssue("");
    return () => { URL.revokeObjectURL(assetUrl); URL.revokeObjectURL(posterUrl); };
  }, [snapshot.asset]);

  const settings = preview ?? snapshot.settings;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.background = snapshot.asset ? "custom" : "default";
    root.style.setProperty("--background-dim", String(settings.dim));
    root.style.setProperty("--background-blur", `${settings.blur}px`);
    root.style.setProperty("--background-fit", settings.fit);
    root.style.setProperty("--background-surface-opacity", String(settings.surfaceOpacity));
    return () => {
      delete root.dataset.background;
      root.style.removeProperty("--background-dim");
      root.style.removeProperty("--background-blur");
      root.style.removeProperty("--background-fit");
      root.style.removeProperty("--background-surface-opacity");
    };
  }, [snapshot.asset, settings]);

  const enqueue = useCallback((operation: () => Promise<void>): Promise<boolean> => {
    pendingSaves.current += 1;
    setSaving(true);
    const task = queue.current.catch(() => {}).then(async () => {
      try {
        await operation();
        if (mounted.current) setError("");
        return true;
      } catch (cause) {
        if (mounted.current) setError(errorText(cause, "背景未能保存，之前的背景仍然保留。"));
        return false;
      } finally {
        pendingSaves.current -= 1;
        if (mounted.current && pendingSaves.current === 0) setSaving(false);
      }
    });
    queue.current = task;
    return task;
  }, []);

  const applySnapshot = useCallback((next: BackgroundSnapshot) => {
    current.current = next;
    if (mounted.current) setSnapshot(next);
  }, []);

  const resetPreview = useCallback(() => {
    previewRevision.current += 1;
    previewRef.current = undefined;
    if (mounted.current) setPreview(undefined);
  }, []);

  const previewSettings = useCallback((patch: Partial<BackgroundSettings>) => {
    if (!ready.current || exclusive.current) return;
    previewRevision.current += 1;
    previewRef.current = normalizeBackgroundSettings({ ...(previewRef.current ?? current.current.settings), ...patch });
    setPreview(previewRef.current);
  }, []);

  const commitSettings = useCallback((): Promise<boolean> => {
    if (!ready.current || exclusive.current) return Promise.resolve(false);
    const value = previewRef.current;
    if (!value) return Promise.resolve(true);
    const revision = previewRevision.current;
    if (settingsCommit.current?.revision === revision) return settingsCommit.current.promise;
    const promise = enqueue(async () => {
      const next = { ...current.current, settings: value, updatedAt: Date.now() };
      await saveBackground(next);
      applySnapshot(next);
    }).then(success => {
      if (previewRevision.current === revision) resetPreview();
      if (settingsCommit.current?.revision === revision) settingsCommit.current = undefined;
      return success;
    });
    settingsCommit.current = { revision, promise };
    return promise;
  }, [applySnapshot, enqueue, resetPreview]);

  const updateSettings = useCallback(async (patch: Partial<BackgroundSettings>) => {
    previewSettings(patch);
    return commitSettings();
  }, [commitSettings, previewSettings]);

  const importFile = useCallback(async (file: File) => {
    if (!ready.current || exclusive.current) return false;
    exclusive.current = true;
    setBusy(true);
    const success = await enqueue(async () => {
      const asset = await prepareBackground(file);
      const next = { asset, settings: previewRef.current ?? current.current.settings, updatedAt: Date.now() };
      await saveBackground(next);
      applySnapshot(next);
      resetPreview();
    });
    exclusive.current = false;
    if (mounted.current) setBusy(false);
    return success;
  }, [applySnapshot, enqueue, resetPreview]);

  const restoreDefault = useCallback(async () => {
    if (!ready.current || exclusive.current) return false;
    exclusive.current = true;
    setBusy(true);
    const success = await enqueue(async () => {
      const next = { ...emptySnapshot(), updatedAt: Date.now() };
      await saveBackground(next);
      applySnapshot(next);
      resetPreview();
      if (mounted.current) reportPlaybackIssue("");
    });
    exclusive.current = false;
    if (mounted.current) setBusy(false);
    return success;
  }, [applySnapshot, enqueue, resetPreview]);

  const retryPlayback = useCallback(() => {
    reportPlaybackIssue("");
    setPlaybackRetry(value => value + 1);
  }, []);
  const value = useMemo(() => ({ snapshot, settings, ...urls, loading, busy, saving, error,
    playbackIssue, playbackRetry, importFile, restoreDefault, previewSettings, commitSettings,
    updateSettings, reportPlaybackIssue, retryPlayback }), [snapshot, settings, urls, loading, busy, saving, error,
    playbackIssue, playbackRetry, importFile, restoreDefault, previewSettings, commitSettings, updateSettings, retryPlayback]);
  return <BackgroundContext.Provider value={value}>{children}</BackgroundContext.Provider>;
}

export function useBackground(): BackgroundContextValue {
  const context = useContext(BackgroundContext);
  if (!context) throw new Error("useBackground must be used inside BackgroundProvider");
  return context;
}
