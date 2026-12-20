import { describe, it, expect } from 'vitest';
import {
  fitImageRect,
  visibleBounds,
  fitCrop,
  moveCrop,
  resizeCrop,
  cropToImagePixels,
} from './cropperGeometry';

describe('cropper geometry', () => {
  it('fits an image inside the viewport and scales with zoom', () => {
    const viewport = { w: 800, h: 600 };
    const one = fitImageRect(400, 200, 0, 1, { x: 0, y: 0 }, viewport);
    expect(one).toEqual({ left: 0, top: 100, w: 800, h: 400 });

    const two = fitImageRect(400, 200, 0, 2, { x: 0, y: 0 }, viewport);
    expect(two).toEqual({ left: -400, top: -100, w: 1600, h: 800 });
  });

  it('maps the same viewport crop to a smaller image region when zoomed in', () => {
    const viewport = { w: 800, h: 600 };
    const crop = { x: 200, y: 200, w: 400, h: 200 };
    const zoom1 = fitImageRect(400, 200, 0, 1, { x: 0, y: 0 }, viewport);
    const zoom2 = fitImageRect(400, 200, 0, 2, { x: 0, y: 0 }, viewport);

    expect(cropToImagePixels(crop, zoom1, 400, 200)).toEqual({ x: 100, y: 50, w: 200, h: 100 });
    expect(cropToImagePixels(crop, zoom2, 400, 200)).toEqual({ x: 150, y: 75, w: 100, h: 50 });
  });

  it('keeps the selection inside the visible image when zoomed out', () => {
    const viewport = { w: 800, h: 600 };
    const imageRect = fitImageRect(400, 200, 0, 1, { x: 0, y: 0 }, viewport);
    expect(visibleBounds(imageRect, viewport)).toEqual({ x: 0, y: 100, w: 800, h: 400 });
  });

  it('fits an aspect crop centered inside bounds and maintains it when resizing edges', () => {
    const bounds = { x: 0, y: 0, w: 800, h: 300 };
    const square = fitCrop(bounds, 1);
    expect(square.w).toBeCloseTo(square.h);
    expect(square.x).toBeGreaterThanOrEqual(0);
    expect(square.y).toBeGreaterThanOrEqual(0);
    expect(square.x + square.w).toBeLessThanOrEqual(800);
    expect(square.y + square.h).toBeLessThanOrEqual(300);

    const resized = resizeCrop(
      { x: 100, y: 100, w: 200, h: 50 },
      'e',
      100,
      0,
      bounds,
      1,
    );
    expect(resized.w).toBeCloseTo(resized.h);
    expect(resized.x).toBe(100);
    expect(resized.y).toBeGreaterThanOrEqual(0);
    expect(resized.y + resized.h).toBeLessThanOrEqual(300);
  });

  it('keeps 16:9 on a 4:1-wide selection instead of clamping dimensions independently', () => {
    const bounds = { x: 0, y: 0, w: 800, h: 200 };
    const resized = resizeCrop(
      { x: 0, y: 0, w: 400, h: 100 },
      'se',
      200,
      0,
      bounds,
      16 / 9,
    );
    expect(resized.w / resized.h).toBeCloseTo(16 / 9, 5);
    expect(resized.x).toBeGreaterThanOrEqual(0);
    expect(resized.y).toBeGreaterThanOrEqual(0);
    expect(resized.x + resized.w).toBeLessThanOrEqual(800);
    expect(resized.y + resized.h).toBeLessThanOrEqual(200);
  });

  it('moves the crop only within the selection bounds', () => {
    const bounds = { x: 0, y: 100, w: 800, h: 400 };
    const moved = moveCrop({ x: 10, y: 110, w: 100, h: 100 }, -50, 500, bounds);
    expect(moved).toEqual({ x: 0, y: 400, w: 100, h: 100 });
  });
});
