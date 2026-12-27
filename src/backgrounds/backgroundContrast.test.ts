import { describe, expect, it } from 'vitest';
import { backgroundContrast } from './backgroundContrast';

describe('wallpaper contrast sample', () => {
  it('recognizes light, dark and mixed backgrounds', () => {
    expect(backgroundContrast(new Uint8ClampedArray([255,255,255,255, 255,255,255,255]))).toEqual({bright:true,dark:false});
    expect(backgroundContrast(new Uint8ClampedArray([0,0,0,255]))).toEqual({bright:false,dark:true});
    expect(backgroundContrast(new Uint8ClampedArray([255,255,255,255, 0,0,0,255]))).toEqual({bright:true,dark:true});
  });
  it('ignores transparent and incomplete pixels', () => {
    expect(backgroundContrast(new Uint8ClampedArray([255,255,255,0, 0,0,0]))).toEqual({bright:false,dark:false});
  });
});
