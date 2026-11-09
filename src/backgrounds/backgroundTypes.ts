export interface BackgroundSettings {
  dim: number;
  blur: number;
  fit: 'cover' | 'contain';
  motion: boolean;
  surfaceOpacity: number;
}

export const DEFAULT_BACKGROUND_SETTINGS: Readonly<BackgroundSettings> = Object.freeze({
  dim: .14, blur: 0, fit: 'cover', motion: true, surfaceOpacity: .58,
});

export interface BackgroundAsset {
  kind: 'image' | 'video' | 'motion-photo';
  name: string;
  blob: Blob;
  poster: Blob;
  mime: string;
  width: number;
  height: number;
  duration?: number;
}

export interface BackgroundSnapshot {
  asset?: BackgroundAsset;
  settings: BackgroundSettings;
  updatedAt: number;
}

export function normalizeBackgroundSettings(value: unknown): BackgroundSettings {
  const data = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const finite = (item: unknown, fallback: number, max: number) =>
    typeof item === 'number' && Number.isFinite(item) ? Math.min(max, Math.max(0, item)) : fallback;
  return {
    dim: finite(data.dim, DEFAULT_BACKGROUND_SETTINGS.dim, .75),
    blur: finite(data.blur, DEFAULT_BACKGROUND_SETTINGS.blur, 20),
    fit: data.fit === 'contain' ? 'contain' : 'cover',
    motion: typeof data.motion === 'boolean' ? data.motion : true,
    surfaceOpacity: Math.max(.3, finite(data.surfaceOpacity, DEFAULT_BACKGROUND_SETTINGS.surfaceOpacity, .94)),
  };
}
