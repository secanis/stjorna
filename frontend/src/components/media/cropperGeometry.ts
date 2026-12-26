export interface Size {
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageRect {
  left: number;
  top: number;
  w: number;
  h: number;
}

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function fitImageRect(
  naturalW: number,
  naturalH: number,
  rotation: number,
  zoom: number,
  pan: Point,
  viewport: Size,
): ImageRect {
  const { w: vw, h: vh } = viewport;
  if (!naturalW || !naturalH || !vw || !vh) {
    return { left: 0, top: 0, w: 0, h: 0 };
  }
  const oriented = rotation % 180 !== 0;
  const ow = oriented ? naturalH : naturalW;
  const oh = oriented ? naturalW : naturalH;
  const fit = Math.min(vw / ow, vh / oh);
  const w = ow * fit * zoom;
  const h = oh * fit * zoom;
  return {
    left: vw / 2 + pan.x - w / 2,
    top: vh / 2 + pan.y - h / 2,
    w,
    h,
  };
}

export function clampPan(
  pan: Point,
  naturalW: number,
  naturalH: number,
  rotation: number,
  zoom: number,
  viewport: Size,
): Point {
  const rect = fitImageRect(naturalW, naturalH, rotation, zoom, { x: 0, y: 0 }, viewport);
  const maxX = rect.w > viewport.w ? (rect.w - viewport.w) / 2 : 0;
  const maxY = rect.h > viewport.h ? (rect.h - viewport.h) / 2 : 0;
  return {
    x: clamp(pan.x, -maxX, maxX),
    y: clamp(pan.y, -maxY, maxY),
  };
}

export function visibleBounds(imageRect: ImageRect, viewport: Size): Rect {
  const left = Math.max(imageRect.left, 0);
  const top = Math.max(imageRect.top, 0);
  const right = Math.min(imageRect.left + imageRect.w, viewport.w);
  const bottom = Math.min(imageRect.top + imageRect.h, viewport.h);
  return {
    x: left,
    y: top,
    w: Math.max(0, right - left),
    h: Math.max(0, bottom - top),
  };
}

export function fitCrop(bounds: Rect, aspect: number | undefined): Rect {
  if (!bounds.w || !bounds.h) return { x: 0, y: 0, w: 0, h: 0 };
  if (!aspect || aspect <= 0) return { ...bounds };
  let w = bounds.w;
  let h = bounds.h;
  if (w / h > aspect) {
    w = h * aspect;
  } else {
    h = w / aspect;
  }
  return {
    x: bounds.x + (bounds.w - w) / 2,
    y: bounds.y + (bounds.h - h) / 2,
    w,
    h,
  };
}

export function constrainCrop(crop: Rect, bounds: Rect): Rect {
  if (!bounds.w || !bounds.h) return { ...crop };
  if (!crop.w || !crop.h) return fitCrop(bounds, undefined);
  const scale = Math.min(1, bounds.w / crop.w, bounds.h / crop.h);
  const w = crop.w * scale;
  const h = crop.h * scale;
  const x = clamp(crop.x + (crop.w - w) / 2, bounds.x, bounds.x + bounds.w - w);
  const y = clamp(crop.y + (crop.h - h) / 2, bounds.y, bounds.y + bounds.h - h);
  return { x, y, w, h };
}

export function moveCrop(start: Rect, dx: number, dy: number, bounds: Rect): Rect {
  const w = Math.min(start.w, bounds.w);
  const h = Math.min(start.h, bounds.h);
  return {
    x: clamp(start.x + dx, bounds.x, bounds.x + bounds.w - w),
    y: clamp(start.y + dy, bounds.y, bounds.y + bounds.h - h),
    w,
    h,
  };
}

export function resizeCrop(
  start: Rect,
  mode: ResizeHandle,
  dx: number,
  dy: number,
  bounds: Rect,
  aspect?: number,
  minSize = 10,
): Rect {
  const min = Math.min(minSize, bounds.w, bounds.h);
  let x = start.x;
  let y = start.y;
  let w = start.w;
  let h = start.h;

  if (mode.includes('e')) {
    w = clamp(start.w + dx, min, bounds.x + bounds.w - start.x);
  }
  if (mode.includes('s')) {
    h = clamp(start.h + dy, min, bounds.y + bounds.h - start.y);
  }
  if (mode.includes('w')) {
    const right = start.x + start.w;
    x = clamp(start.x + dx, bounds.x, right - min);
    w = right - x;
  }
  if (mode.includes('n')) {
    const bottom = start.y + start.h;
    y = clamp(start.y + dy, bounds.y, bottom - min);
    h = bottom - y;
  }

  if (!aspect || aspect <= 0) {
    return { x, y, w, h };
  }

  const right = start.x + start.w;
  const bottom = start.y + start.h;
  const centerX = start.x + start.w / 2;
  const centerY = start.y + start.h / 2;
  const horiz = mode.includes('e') || mode.includes('w');
  const vert = mode.includes('n') || mode.includes('s');

  let wantW: number;
  let wantH: number;
  if (horiz && vert) {
    if (Math.abs(w - start.w) >= Math.abs(h - start.h)) {
      wantW = w;
      wantH = w / aspect;
    } else {
      wantH = h;
      wantW = h * aspect;
    }
  } else if (horiz) {
    wantW = w;
    wantH = w / aspect;
  } else {
    wantH = h;
    wantW = h * aspect;
  }

  const maxW = mode.includes('w')
    ? right - bounds.x
    : mode.includes('e')
      ? bounds.x + bounds.w - start.x
      : 2 * Math.min(centerX - bounds.x, bounds.x + bounds.w - centerX);
  const maxH = mode.includes('n')
    ? bottom - bounds.y
    : mode.includes('s')
      ? bounds.y + bounds.h - start.y
      : 2 * Math.min(centerY - bounds.y, bounds.y + bounds.h - centerY);

  const scale = Math.min(1, maxW / wantW, maxH / wantH);
  const ww = Math.max(1, wantW * scale);
  const hh = Math.max(1, wantH * scale);
  const xx =
    mode.includes('w')
      ? right - ww
      : mode.includes('e')
        ? start.x
        : centerX - ww / 2;
  const yy =
    mode.includes('n')
      ? bottom - hh
      : mode.includes('s')
        ? start.y
        : centerY - hh / 2;

  return {
    x: clamp(xx, bounds.x, bounds.x + bounds.w - ww),
    y: clamp(yy, bounds.y, bounds.y + bounds.h - hh),
    w: ww,
    h: hh,
  };
}

export function cropToImagePixels(
  crop: Rect,
  imageRect: ImageRect,
  orientedW: number,
  orientedH: number,
): Rect {
  if (!imageRect.w || !imageRect.h || !orientedW || !orientedH) {
    return { x: 0, y: 0, w: 1, h: 1 };
  }
  const left = Math.max(crop.x, imageRect.left);
  const top = Math.max(crop.y, imageRect.top);
  const right = Math.min(crop.x + crop.w, imageRect.left + imageRect.w);
  const bottom = Math.min(crop.y + crop.h, imageRect.top + imageRect.h);

  const nx1 = clamp((left - imageRect.left) / imageRect.w, 0, 1);
  const ny1 = clamp((top - imageRect.top) / imageRect.h, 0, 1);
  const nx2 = clamp((right - imageRect.left) / imageRect.w, 0, 1);
  const ny2 = clamp((bottom - imageRect.top) / imageRect.h, 0, 1);

  const w = Math.max(1, Math.round((nx2 - nx1) * orientedW));
  const h = Math.max(1, Math.round((ny2 - ny1) * orientedH));
  const x = clamp(Math.round(nx1 * orientedW), 0, Math.max(0, orientedW - w));
  const y = clamp(Math.round(ny1 * orientedH), 0, Math.max(0, orientedH - h));
  return { x, y, w, h };
}
