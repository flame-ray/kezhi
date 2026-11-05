import type { BackgroundAsset } from './backgroundTypes';

export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const HEADER_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 48_000_000;
const DECODE_TIMEOUT = 20_000;
const ascii = (data: Uint8Array, start: number, length: number) =>
  String.fromCharCode(...data.subarray(start, start + length));
const u32 = (data: Uint8Array, offset: number) => new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset);

interface MediaHeader {
  kind: 'image' | 'video';
  mime: string;
  width?: number;
  height?: number;
  xmp?: string;
}

function verifyDimensions(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1
    || width > 16_384 || height > 16_384 || width * height > MAX_IMAGE_PIXELS) {
    throw new Error('背景分辨率过大或无效，请使用不超过 4800 万像素的图片或视频');
  }
}

/** Trust container bytes, not the extension or the MIME supplied by a file picker. */
export function inspectMediaHeader(data: Uint8Array): MediaHeader {
  if (data.length < 12) throw new Error('文件不完整，无法识别背景格式');
  let result: MediaHeader | undefined;
  if (ascii(data, 0, 6) === 'GIF87a' || ascii(data, 0, 6) === 'GIF89a') {
    result = { kind: 'image', mime: 'image/gif', width: data[6] | data[7] << 8, height: data[8] | data[9] << 8 };
  } else if (data[0] === 137 && ascii(data, 1, 7) === 'PNG\r\n\x1a\n' && data.length >= 24 && ascii(data, 12, 4) === 'IHDR') {
    result = { kind: 'image', mime: 'image/png', width: u32(data, 16), height: u32(data, 20) };
  } else if (ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 4) === 'WEBP' && data.length >= 30) {
    const chunk = ascii(data, 12, 4);
    if (chunk === 'VP8X') result = { kind: 'image', mime: 'image/webp', width: 1 + (data[24] | data[25] << 8 | data[26] << 16), height: 1 + (data[27] | data[28] << 8 | data[29] << 16) };
    if (chunk === 'VP8 ' && data[23] === 0x9d && data[24] === 1 && data[25] === 0x2a) result = { kind: 'image', mime: 'image/webp', width: (data[26] | data[27] << 8) & 0x3fff, height: (data[28] | data[29] << 8) & 0x3fff };
    if (chunk === 'VP8L' && data[20] === 0x2f) result = { kind: 'image', mime: 'image/webp', width: 1 + (data[21] | (data[22] & 0x3f) << 8), height: 1 + (data[22] >> 6 | data[23] << 2 | (data[24] & 0xf) << 10) };
  } else if (data[0] === 0xff && data[1] === 0xd8) {
    let offset = 2;
    let width = 0;
    let height = 0;
    const packets: string[] = [];
    while (offset + 4 <= data.length) {
      if (data[offset++] !== 0xff) break;
      while (data[offset] === 0xff) offset++;
      const marker = data[offset++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      const length = data[offset] << 8 | data[offset + 1];
      if (length < 2 || offset + length > data.length) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 8) {
        height = data[offset + 3] << 8 | data[offset + 4];
        width = data[offset + 5] << 8 | data[offset + 6];
      }
      if (marker === 0xe1 && ascii(data, offset + 2, 29) === 'http://ns.adobe.com/xap/1.0/\0') {
        packets.push(new TextDecoder().decode(data.subarray(offset + 31, offset + length)));
      }
      offset += length;
    }
    if (width && height) result = { kind: 'image', mime: 'image/jpeg', width, height, xmp: packets.join('\n') };
  } else if (ascii(data, 4, 4) === 'ftyp') {
    const boxLength = u32(data, 0);
    if (boxLength < 16 || boxLength > data.length || boxLength > 4096 || boxLength % 4) throw new Error('视频容器头无效');
    const brands = [ascii(data, 8, 4)];
    for (let offset = 16; offset + 4 <= boxLength; offset += 4) brands.push(ascii(data, offset, 4));
    if (brands.some(brand => /^(hei[cfmx]|hev[cmx]|mif1|msf1|avif|avis)$/.test(brand))) {
      throw new Error('暂不支持 HEIC / AVIF 实况照片，请在相册中导出为视频，或转成 JPG / PNG');
    }
    if (brands.some(brand => /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|qt  )$/.test(brand))) {
      result = { kind: 'video', mime: brands.includes('qt  ') ? 'video/quicktime' : 'video/mp4' };
    }
  } else if (data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3 && ascii(data, 0, Math.min(data.length, 4096)).includes('webm')) {
    result = { kind: 'video', mime: 'video/webm' };
  }
  if (!result) throw new Error('不支持此格式，请选择 JPG、PNG、WebP、GIF 或可播放的 MP4、WebM、MOV 视频');
  if (result.kind === 'image') verifyDimensions(result.width!, result.height!);
  return result;
}

/** Standard JPEG MotionPhoto stores its final item length in XMP. Never scan for a coincidental “ftyp”. */
export function findMotionPhotoRange(xmp: string, totalBytes: number): { start: number; length: number } | undefined {
  if (!Number.isSafeInteger(totalBytes) || totalBytes <= 0) return undefined;
  const namespaces = new Map<string, string>();
  for (const match of xmp.matchAll(/xmlns:([\w.-]+)\s*=\s*["']([^"']+)["']/g)) namespaces.set(match[1], match[2]);
  const camera = [...namespaces].find(([, uri]) => uri === 'http://ns.google.com/photos/1.0/camera/')?.[0];
  const item = [...namespaces].find(([, uri]) => uri === 'http://ns.google.com/photos/1.0/container/item/')?.[0];
  const container = [...namespaces].find(([, uri]) => uri === 'http://ns.google.com/photos/1.0/container/')?.[0];
  if (!camera || !item || !container) return undefined;
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const property = (source: string, prefix: string, name: string) => {
    const key = `${escape(prefix)}:${name}`;
    return source.match(new RegExp(`(?:^|\\s)${key}\\s*=\\s*["']([^"']+)["']`))?.[1]
      ?? source.match(new RegExp(`<${key}\\s*>([^<]+)</${key}\\s*>`))?.[1];
  };
  if (property(xmp, camera, 'MotionPhoto')?.trim() !== '1') return undefined;
  const tags = [...xmp.matchAll(new RegExp(`<${escape(container)}:Item\\b[^>]*(?:\\/>|>[\\s\\S]*?</${escape(container)}:Item\\s*>)`, 'g'))].map(match => match[0]);
  if (tags.length < 2 || property(tags[0], item, 'Semantic') !== 'Primary'
    || property(tags[0], item, 'Mime') !== 'image/jpeg'
    || tags.filter(tag => property(tag, item, 'Semantic') === 'Primary').length !== 1) return undefined;
  const videos = tags.filter(tag => property(tag, item, 'Semantic') === 'MotionPhoto');
  if (videos.length !== 1 || tags[tags.length - 1] !== videos[0]) return undefined;
  const video = videos[0];
  if (!['video/mp4', 'video/quicktime'].includes(property(video, item, 'Mime') ?? '')) return undefined;
  const value = property(video, item, 'Length') ?? '';
  if (!/^\d+$/.test(value)) return undefined;
  const length = Number(value);
  if (!Number.isSafeInteger(length) || length < 16 || length >= totalBytes || length > MAX_VIDEO_BYTES) return undefined;
  return { start: totalBytes - length, length };
}

function canvasPoster(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  const scale = Math.min(1, 1920 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) return Promise.reject(new Error('当前设备无法生成背景预览'));
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { canvas.width = canvas.height = 1; reject(new Error('背景预览生成超时，请选择较小文件')); }, DECODE_TIMEOUT);
    try {
      canvas.toBlob(blob => {
        clearTimeout(timer);
        canvas.width = canvas.height = 1;
        if (blob) resolve(blob); else reject(new Error('背景预览生成失败'));
      }, 'image/jpeg', .88);
    } catch {
      clearTimeout(timer);
      canvas.width = canvas.height = 1;
      reject(new Error('背景预览生成失败'));
    }
  });
}

async function decodeImage(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('图片加载超时，请选择较小文件')), DECODE_TIMEOUT);
      image.onload = () => { clearTimeout(timer); resolve(); };
      image.onerror = () => { clearTimeout(timer); reject(new Error('图片无法解码，原背景未改变')); };
      image.src = url;
    });
    verifyDimensions(image.naturalWidth, image.naturalHeight);
    return { width: image.naturalWidth, height: image.naturalHeight, poster: await canvasPoster(image, image.naturalWidth, image.naturalHeight) };
  } finally {
    image.onload = image.onerror = null;
    image.src = '';
    URL.revokeObjectURL(url);
  }
}

async function decodeVideo(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('视频解码超时，建议使用 H.264 编码的 MP4 视频')), DECODE_TIMEOUT);
      video.onloadeddata = () => { clearTimeout(timer); resolve(); };
      video.onerror = () => { clearTimeout(timer); reject(new Error('当前设备无法播放此视频，请转为 H.264 MP4 后重试')); };
      video.src = url;
      video.load();
    });
    verifyDimensions(video.videoWidth, video.videoHeight);
    if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('视频时长无效，请使用完整的视频文件');
    return { width: video.videoWidth, height: video.videoHeight, duration: video.duration, poster: await canvasPoster(video, video.videoWidth, video.videoHeight) };
  } finally {
    video.onloadeddata = video.onerror = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** Files remain on-device. Decoding and preparing a poster must succeed before the caller commits anything. */
export async function prepareBackground(file: File): Promise<BackgroundAsset> {
  if (!file.size) throw new Error('文件为空，请重新选择');
  if (file.size > MAX_VIDEO_BYTES) throw new Error('背景文件不能超过 80 MB');
  const data = new Uint8Array(await file.slice(0, HEADER_BYTES).arrayBuffer());
  const header = inspectMediaHeader(data);
  const name = file.name.replace(/[\x00-\x1f]/g, '').slice(0, 200) || '自定义背景';
  const range = header.mime === 'image/jpeg' ? findMotionPhotoRange(header.xmp ?? '', file.size) : undefined;
  if (range) {
    // The declared tail must really be an ISO video, and the primary image must decode independently.
    const tailHeader = inspectMediaHeader(new Uint8Array(await file.slice(range.start, range.start + 4096).arrayBuffer()));
    if (tailHeader.kind !== 'video' || !['video/mp4', 'video/quicktime'].includes(tailHeader.mime)) throw new Error('实况照片的视频数据无效，请从相册导出为视频');
    const still = await decodeImage(file.slice(0, range.start, 'image/jpeg'));
    const blob = file.slice(range.start, file.size, tailHeader.mime);
    const decoded = await decodeVideo(blob);
    return { kind: 'motion-photo', name, blob, mime: tailHeader.mime, ...decoded, poster: still.poster };
  }
  if (header.kind === 'image') {
    if (file.size > MAX_IMAGE_BYTES) throw new Error('普通图片不能超过 20 MB；实况照片须保留完整的视频和元数据');
    const blob = file.slice(0, file.size, header.mime);
    return { kind: 'image', name, blob, mime: header.mime, ...await decodeImage(blob) };
  }
  const blob = file.slice(0, file.size, header.mime);
  return { kind: 'video', name, blob, mime: header.mime, ...await decodeVideo(blob) };
}
