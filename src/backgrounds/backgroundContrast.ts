/** Estimate difficult light and dark areas from a small wallpaper sample. */
export function backgroundContrast(data: Uint8ClampedArray): { bright: boolean; dark: boolean } {
  let bright = 0, dark = 0, count = 0;
  for (let index = 0; index + 3 < data.length; index += 4) {
    if (data[index + 3] < 128) continue;
    const luminance = (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) / 255;
    if (luminance > 0.72) bright++;
    if (luminance < 0.28) dark++;
    count++;
  }
  return { bright: count > 0 && bright / count >= 0.15, dark: count > 0 && dark / count >= 0.15 };
}

/** Sampling only the static poster keeps animated backgrounds off the main thread. */
export function sampleBackground(image: HTMLImageElement): { bright: boolean; dark: boolean } | undefined {
  try {
    const canvas = document.createElement('canvas'); canvas.width = 24; canvas.height = 24;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return undefined;
    context.drawImage(image, 0, 0, 24, 24);
    return backgroundContrast(context.getImageData(0, 0, 24, 24).data);
  } catch { return undefined; }
}
