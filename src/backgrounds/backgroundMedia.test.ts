import { afterEach, describe, expect, it, vi } from 'vitest';
import { findMotionPhotoRange, inspectMediaHeader, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, prepareBackground } from './backgroundMedia';
import { DEFAULT_BACKGROUND_SETTINGS, normalizeBackgroundSettings } from './backgroundTypes';

const bytes = (text: string) => Uint8Array.from([...text].map(char => char.charCodeAt(0)));
const concat = (...parts: Uint8Array[]) => {
  const result = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
};
const png = (width = 32, height = 24) => {
  const data = new Uint8Array(32);
  data.set(bytes('\x89PNG\r\n\x1a\n'));
  data.set(bytes('IHDR'), 12);
  new DataView(data.buffer).setUint32(16, width);
  new DataView(data.buffer).setUint32(20, height);
  return data;
};
const mp4 = (brand = 'isom') => concat(new Uint8Array([0, 0, 0, 24]), bytes('ftyp'), bytes(brand), new Uint8Array(4), bytes('mp42'), bytes('isom'));
const xmp = (length = '24', enabled = '1') => `<x:xmpmeta xmlns:Camera="http://ns.google.com/photos/1.0/camera/" xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/"><rdf:Description Camera:MotionPhoto="${enabled}"><Container:Directory><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary"/><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="${length}"/></Container:Directory></rdf:Description></x:xmpmeta>`;
const jpeg = (metadata = '') => {
  const payload = bytes('http://ns.adobe.com/xap/1.0/\0' + metadata);
  const len = payload.length + 2;
  return concat(new Uint8Array([255, 216, 255, 225, len >> 8, len & 255]), payload, new Uint8Array([255, 192, 0, 11, 8, 0, 24, 0, 32, 1, 1, 0, 0, 255, 218, 0, 2, 255, 217]));
};

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('background settings', () => {
  it('defaults invalid input and clamps finite numbers', () => {
    expect(normalizeBackgroundSettings(null)).toEqual(DEFAULT_BACKGROUND_SETTINGS);
    expect(normalizeBackgroundSettings({ dim: 4, blur: -3, fit: 'contain', motion: false })).toEqual({ dim: .75, blur: 0, fit: 'contain', motion: false, surfaceOpacity: .58 });
    expect(normalizeBackgroundSettings({ surfaceOpacity: 0 }).surfaceOpacity).toBe(.3);
    expect(normalizeBackgroundSettings({ surfaceOpacity: 2 }).surfaceOpacity).toBe(.94);
    expect(normalizeBackgroundSettings({ dim: NaN, blur: Infinity, fit: 'zoom', motion: 'yes' })).toEqual(DEFAULT_BACKGROUND_SETTINGS);
  });
});

describe('local background container inspection', () => {
  it('reads PNG and GIF dimensions independently of a filename', () => {
    expect(inspectMediaHeader(png())).toMatchObject({ kind: 'image', mime: 'image/png', width: 32, height: 24 });
    expect(inspectMediaHeader(concat(bytes('GIF89a'), new Uint8Array([32, 0, 24, 0, 0, 0, 0])))).toMatchObject({ mime: 'image/gif', width: 32, height: 24 });
  });
  it('reads JPEG dimensions and only takes XMP from the Adobe APP1 namespace', () => {
    expect(inspectMediaHeader(jpeg(xmp()))).toMatchObject({ mime: 'image/jpeg', width: 32, height: 24, xmp: xmp() });
    expect(inspectMediaHeader(jpeg(''))).toHaveProperty('xmp', '');
  });
  it('rejects excessive image dimensions before image decoding', () => {
    expect(() => inspectMediaHeader(png(10000, 10000))).toThrow('分辨率');
    expect(() => inspectMediaHeader(png(0, 24))).toThrow('分辨率');
  });
  it('recognizes VP8X WebP dimensions', () => {
    const data = new Uint8Array(30);
    data.set(bytes('RIFF')); data.set(bytes('WEBPVP8X'), 8); data[24] = 31; data[27] = 23;
    expect(inspectMediaHeader(data)).toMatchObject({ mime: 'image/webp', width: 32, height: 24 });
  });
  it('checks MP4/MOV ftyp brands and rejects an invalid box', () => {
    expect(inspectMediaHeader(mp4())).toMatchObject({ kind: 'video', mime: 'video/mp4' });
    expect(inspectMediaHeader(mp4('qt  '))).toHaveProperty('mime', 'video/quicktime');
    const broken = mp4(); broken[3] = 255;
    expect(() => inspectMediaHeader(broken)).toThrow('容器');
  });
  it('does not mistake HEIC for playable video even with an isom compatible brand', () => {
    expect(() => inspectMediaHeader(mp4('heic'))).toThrow('导出为视频');
    expect(() => inspectMediaHeader(mp4('avif'))).toThrow('HEIC');
  });
  it('rejects SVG, renamed HTML and truncated files', () => {
    expect(() => inspectMediaHeader(bytes('<svg xmlns="https://example.org">'))).toThrow('不支持');
    expect(() => inspectMediaHeader(bytes('<html><script>test</script></html>'))).toThrow('不支持');
    expect(() => inspectMediaHeader(new Uint8Array(4))).toThrow('不完整');
  });
});

describe('standard JPEG motion photo location', () => {
  it('uses a final, positively declared MotionPhoto item and respects namespace aliases', () => {
    expect(findMotionPhotoRange(xmp(), 2000)).toEqual({ start: 1976, length: 24 });
    const aliases = xmp().replace(/(xmlns:)?(Camera|Container|Item)(?=:|=)/g, '$1G$2');
    expect(findMotionPhotoRange(aliases, 2000)).toEqual({ start: 1976, length: 24 });
  });
  it.each(['0', '-1', '2'])('ignores MotionPhoto=%s', value => {
    expect(findMotionPhotoRange(xmp('24', value), 2000)).toBeUndefined();
  });
  it.each(['0', '-24', '24.5', '99999999999999999999', '2000', '2400'])('rejects unsafe or invalid item length %s', length => {
    expect(findMotionPhotoRange(xmp(length), 2000)).toBeUndefined();
  });
  it('ignores stale legacy MicroVideoOffset and nonfinal video items', () => {
    expect(findMotionPhotoRange(xmp().replace('Camera:MotionPhoto="1"', 'Camera:MicroVideo="1" Camera:MicroVideoOffset="24"'), 2000)).toBeUndefined();
    expect(findMotionPhotoRange(xmp().replace('</Container:Directory>', '<Container:Item Item:Semantic="Other"/></Container:Directory>'), 2000)).toBeUndefined();
  });
  it('requires exactly one primary JPEG item', () => {
    expect(findMotionPhotoRange(xmp().replace('image/jpeg', 'image/heic'), 2000)).toBeUndefined();
    expect(findMotionPhotoRange(xmp().replace('<Container:Directory>', '<Container:Directory><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary"/>'), 2000)).toBeUndefined();
  });
});

describe('background preparation failure boundaries', () => {
  it('rejects empty and excessive files without creating an object URL', async () => {
    const url = vi.spyOn(URL, 'createObjectURL');
    await expect(prepareBackground(new File([], 'empty.mp4'))).rejects.toThrow('为空');
    const oversized = { size: MAX_VIDEO_BYTES + 1 } as File;
    await expect(prepareBackground(oversized)).rejects.toThrow('80 MB');
    expect(url).not.toHaveBeenCalled();
  });
  it('does not use the video limit for ordinary JPEGs', async () => {
    const oversized = { size: MAX_IMAGE_BYTES + 1, name: 'photo.jpg', slice: () => new Blob([jpeg()]) } as unknown as File;
    await expect(prepareBackground(oversized)).rejects.toThrow('20 MB');
  });
  it('rejects motion metadata whose trailer is not a video', async () => {
    const data = concat(jpeg(xmp('32')), png());
    await expect(prepareBackground(new File([data], 'motion.jpg'))).rejects.toThrow('视频数据无效');
  });
  it('cleans object URLs when an image cannot decode', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    vi.stubGlobal('Image', class {
      onerror?: () => void;
      onload?: () => void;
      set src(value: string) { if (value) queueMicrotask(() => this.onerror?.()); }
    });
    await expect(prepareBackground(new File([png()], 'x.png'))).rejects.toThrow('无法解码');
    expect(revoke).toHaveBeenCalledOnce();
  });
  it('prepares an image and static poster from decoded pixels, ignoring a misleading extension', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toBlob: (callback: (blob: Blob) => void) => callback(new Blob(['poster'], { type: 'image/jpeg' })) };
    vi.stubGlobal('document', { createElement: () => canvas });
    vi.stubGlobal('Image', class {
      naturalWidth = 32; naturalHeight = 24;
      onload?: () => void;
      set src(value: string) { if (value) queueMicrotask(() => this.onload?.()); }
    });
    const asset = await prepareBackground(new File([png()], 'renamed.svg', { type: 'image/svg+xml' }));
    expect(asset).toMatchObject({ kind: 'image', mime: 'image/png', width: 32, height: 24 });
    expect(asset.blob.type).toBe('image/png');
    expect(asset.poster.type).toBe('image/jpeg');
    expect(drawImage).toHaveBeenCalledOnce();
    expect(canvas.width).toBe(1);
    expect(revoke).toHaveBeenCalledOnce();
  });
  it('decodes video before accepting it and releases the player source afterward', async () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    const video = {
      src: '', muted: false, playsInline: false, preload: '',
      onloadeddata: null as null | (() => void), onerror: null, videoWidth: 1920, videoHeight: 1080, duration: 2,
      load() { if (this.src) queueMicrotask(() => this.onloadeddata?.()); },
      pause: vi.fn(), removeAttribute: vi.fn(() => { video.src = ''; }),
    };
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }), toBlob: (callback: (blob: Blob) => void) => callback(new Blob(['poster'], { type: 'image/jpeg' })) };
    vi.stubGlobal('document', { createElement: (tag: string) => tag === 'video' ? video : canvas });
    const asset = await prepareBackground(new File([mp4()], 'x.mp4'));
    expect(asset).toMatchObject({ kind: 'video', mime: 'video/mp4', duration: 2, width: 1920, height: 1080 });
    expect(video.muted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.pause).toHaveBeenCalledOnce();
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(revoke).toHaveBeenCalledOnce();
  });
  it('times out stalled decoding and still cleans its object URL', async () => {
    vi.useFakeTimers();
    const revoke = vi.spyOn(URL, 'revokeObjectURL');
    vi.stubGlobal('Image', class { src = ''; });
    const job = prepareBackground(new File([png()], 'x.png'));
    const assertion = expect(job).rejects.toThrow('超时');
    await vi.advanceTimersByTimeAsync(20_001);
    await assertion;
    expect(revoke).toHaveBeenCalledOnce();
  });
});
