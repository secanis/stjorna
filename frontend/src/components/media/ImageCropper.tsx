import { createSignal, createMemo, Show, For, onCleanup, onSettled } from 'solid-js';
import {
  Crop,
  RotateCcw,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  ZoomIn,
  ZoomOut,
  Maximize,
  Check,
  X,
} from '@lucide/solid';
import clsx from 'clsx';
import { i18nStore } from '~/i18n';
import { errorMessage } from '~/utils/errors';

interface AspectRatioOption {
  label: string;
  value: number | undefined;
}

const ASPECT_RATIOS: AspectRatioOption[] = [
  { label: i18nStore.t('imageCropper.free'), value: undefined },
  { label: '1:1', value: 1 },
  { label: '16:9', value: 16 / 9 },
  { label: '4:3', value: 4 / 3 },
  { label: '9:16', value: 9 / 16 },
  { label: '3:4', value: 3 / 4 },
];

type HandlePosition = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLE_POSITIONS: HandlePosition[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const HANDLE_STYLES: Record<HandlePosition, string> = {
  nw: 'left:-8px;top:-8px;cursor:nwse-resize',
  n: 'left:50%;top:-8px;transform:translateX(-50%);cursor:ns-resize',
  ne: 'right:-8px;top:-8px;cursor:nesw-resize',
  e: 'right:-8px;top:50%;transform:translateY(-50%);cursor:ew-resize',
  se: 'right:-8px;bottom:-8px;cursor:nwse-resize',
  s: 'left:50%;bottom:-8px;transform:translateX(-50%);cursor:ns-resize',
  sw: 'left:-8px;bottom:-8px;cursor:nesw-resize',
  w: 'left:-8px;top:50%;transform:translateY(-50%);cursor:ew-resize',
};

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DragState {
  mode: 'move' | HandlePosition;
  startX: number;
  startY: number;
  crop: CropRect;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function cropForAspect(aspect: number | undefined, orientedW: number, orientedH: number): CropRect {
  if (!aspect || !orientedW || !orientedH) return { x: 0, y: 0, w: 1, h: 1 };
  const imageAspect = orientedW / orientedH;
  if (imageAspect > aspect) {
    const w = (aspect * orientedH) / orientedW;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = orientedW / (aspect * orientedH);
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}

export interface ImageCropperProps {
  src: string;
  filename: string;
  mimeType?: string;
  onApply: (blob: Blob) => void | Promise<void>;
  onCancel: () => void;
  onReadyChange?: (ready: boolean) => void;
}

export default function ImageCropperComponent(props: ImageCropperProps) {
  const [aspectRatio, setAspectRatio] = createSignal<number | undefined>(undefined);
  const [imageLoaded, setImageLoaded] = createSignal(false);
  const [imageError, setImageError] = createSignal<string | null>(null);
  const [isProcessing, setIsProcessing] = createSignal(false);
  const [processingError, setProcessingError] = createSignal<string | null>(null);

  const [naturalSize, setNaturalSize] = createSignal({ w: 0, h: 0 });
  const [viewportSize, setViewportSize] = createSignal({ w: 0, h: 0 });
  const [rotation, setRotation] = createSignal<0 | 90 | 180 | 270>(0);
  const [flipH, setFlipH] = createSignal(false);
  const [flipV, setFlipV] = createSignal(false);
  const [zoom, setZoom] = createSignal(1);
  const [crop, setCrop] = createSignal<CropRect>({ x: 0, y: 0, w: 1, h: 1 });

  let viewportRef: HTMLDivElement | undefined;
  let imgRef: HTMLImageElement | undefined;
  let drag: DragState | null = null;

  const orientedSize = createMemo(() => {
    const { w, h } = naturalSize();
    return rotation() % 180 === 0 ? { w, h } : { w: h, h: w };
  });

  const layout = createMemo(() => {
    const { w: nw, h: nh } = naturalSize();
    const { w: ow, h: oh } = orientedSize();
    const { w: vw, h: vh } = viewportSize();
    if (!imageLoaded() || !nw || !nh || !ow || !oh || !vw || !vh) {
      return { baseW: 0, baseH: 0, bboxLeft: 0, bboxTop: 0, bboxW: 0, bboxH: 0 };
    }
    const fit = Math.min(vw / ow, vh / oh);
    const scale = fit * zoom();
    const baseW = nw * scale;
    const baseH = nh * scale;
    const bboxW = ow * scale;
    const bboxH = oh * scale;
    return {
      baseW,
      baseH,
      bboxLeft: (vw - bboxW) / 2,
      bboxTop: (vh - bboxH) / 2,
      bboxW,
      bboxH,
    };
  });

  const selectionStyle = createMemo(() => {
    const l = layout();
    const c = crop();
    return `left:${l.bboxLeft + c.x * l.bboxW}px;top:${l.bboxTop + c.y * l.bboxH}px;width:${c.w * l.bboxW}px;height:${c.h * l.bboxH}px;touch-action:none`;
  });

  const imageStyle = createMemo(() => {
    const l = layout();
    if (!imageLoaded() || !l.baseW) return 'max-width:100%;max-height:100%';
    return [
      'position:absolute',
      'left:50%',
      'top:50%',
      `width:${l.baseW}px`,
      `height:${l.baseH}px`,
      'max-width:none',
      'max-height:none',
      'user-select:none',
      `transform:translate(-50%, -50%) rotate(${rotation()}deg) scale(${flipH() ? -1 : 1}, ${flipV() ? -1 : 1})`,
      'transform-origin:center center',
    ].join(';');
  });

  const toolbarDisabled = createMemo(() => isProcessing() || !imageLoaded());

  const measureViewport = () => {
    if (!viewportRef) return;
    setViewportSize({ w: viewportRef.clientWidth, h: viewportRef.clientHeight });
  };

  onSettled(() => {
    measureViewport();
    if (typeof ResizeObserver === 'undefined' || !viewportRef) return;
    const ro = new ResizeObserver(measureViewport);
    ro.observe(viewportRef);
    return () => ro.disconnect();
  });

  const stopDrag = () => {
    drag = null;
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', stopDrag);
    window.removeEventListener('pointercancel', stopDrag);
  };

  onCleanup(stopDrag);

  const handleLoad = (img: HTMLImageElement) => {
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    setNaturalSize({ w: nw, h: nh });
    const r = rotation();
    const ow = r % 180 === 0 ? nw : nh;
    const oh = r % 180 === 0 ? nh : nw;
    setCrop(cropForAspect(aspectRatio(), ow, oh));
    setImageLoaded(true);
    setImageError(null);
    measureViewport();
    props.onReadyChange?.(true);
  };

  const handleError = () => {
    setImageLoaded(false);
    setImageError(i18nStore.t('imageCropper.failedToLoad'));
    props.onReadyChange?.(false);
  };

  const startDrag = (e: PointerEvent, mode: 'move' | HandlePosition) => {
    if (toolbarDisabled()) return;
    e.preventDefault();
    e.stopPropagation();
    drag = { mode, startX: e.clientX, startY: e.clientY, crop: { ...crop() } };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
  };

  const enforceAspect = (raw: CropRect, mode: 'move' | HandlePosition, start: CropRect): CropRect => {
    const aspect = aspectRatio();
    if (!aspect || mode === 'move') return raw;
    const { w: ow, h: oh } = orientedSize();
    if (!ow || !oh) return raw;
    const minSize = 0.02;
    const pixelRatioFactor = ow / oh;

    let { x, y, w, h } = raw;

    if (mode === 'e' || mode === 'w') {
      h = (w * pixelRatioFactor) / aspect;
      if (mode === 'w') {
        x = start.x + start.w - w;
      }
      const centerY = start.y + start.h / 2;
      y = centerY - h / 2;
    } else if (mode === 'n' || mode === 's') {
      w = (h * aspect) / pixelRatioFactor;
      const centerX = start.x + start.w / 2;
      x = centerX - w / 2;
      if (mode === 'n') {
        y = start.y + start.h - h;
      }
    } else {
      const useWidth = Math.abs(w - start.w) >= Math.abs(h - start.h);
      if (useWidth) {
        h = (w * pixelRatioFactor) / aspect;
      } else {
        w = (h * aspect) / pixelRatioFactor;
      }
      if (mode.includes('w')) x = start.x + start.w - w;
      if (mode.includes('n')) y = start.y + start.h - h;
    }

    // Clamp while keeping the desired aspect ratio where possible.
    w = clamp(w, minSize, 1);
    h = clamp(h, minSize, 1);
    x = clamp(x, 0, 1 - w);
    y = clamp(y, 0, 1 - h);
    return { x, y, w, h };
  };

  function onDragMove(e: PointerEvent) {
    if (!drag) return;
    const l = layout();
    if (!l.bboxW || !l.bboxH) return;
    const dx = (e.clientX - drag.startX) / l.bboxW;
    const dy = (e.clientY - drag.startY) / l.bboxH;
    const start = drag.crop;
    const minSize = 0.02;

    if (drag.mode === 'move') {
      setCrop({
        x: clamp(start.x + dx, 0, 1 - start.w),
        y: clamp(start.y + dy, 0, 1 - start.h),
        w: start.w,
        h: start.h,
      });
      setProcessingError(null);
      return;
    }

    let x = start.x;
    let y = start.y;
    let w = start.w;
    let h = start.h;
    const mode = drag.mode;

    if (mode.includes('e')) w = clamp(start.w + dx, minSize, 1 - start.x);
    if (mode.includes('s')) h = clamp(start.h + dy, minSize, 1 - start.y);
    if (mode.includes('w')) {
      const right = start.x + start.w;
      x = clamp(start.x + dx, 0, right - minSize);
      w = right - x;
    }
    if (mode.includes('n')) {
      const bottom = start.y + start.h;
      y = clamp(start.y + dy, 0, bottom - minSize);
      h = bottom - y;
    }

    setCrop(enforceAspect({ x, y, w, h }, mode, start));
    setProcessingError(null);
  }

  const rotateBy = (deg: 90 | -90) => {
    const next = ((rotation() + deg + 360) % 360) as 0 | 90 | 180 | 270;
    setRotation(next);
    setCrop((c) => {
      if (deg === 90) return { x: 1 - (c.y + c.h), y: c.x, w: c.h, h: c.w };
      return { x: c.y, y: 1 - (c.x + c.w), w: c.h, h: c.w };
    });
    setProcessingError(null);
  };

  const flipHorizontally = () => {
    setFlipH((v) => !v);
    setCrop((c) => ({ ...c, x: 1 - (c.x + c.w) }));
    setProcessingError(null);
  };

  const flipVertically = () => {
    setFlipV((v) => !v);
    setCrop((c) => ({ ...c, y: 1 - (c.y + c.h) }));
    setProcessingError(null);
  };

  const zoomBy = (delta: number) => {
    setZoom((z) => clamp(Math.round((z + delta) * 100) / 100, 0.2, 3));
    setProcessingError(null);
  };

  const reset = () => {
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setZoom(1);
    const { w: nw, h: nh } = naturalSize();
    setCrop(cropForAspect(aspectRatio(), nw, nh));
    setProcessingError(null);
  };

  const chooseAspect = (value: number | undefined) => {
    setAspectRatio(value);
    if (imageLoaded()) {
      const { w: ow, h: oh } = orientedSize();
      setCrop(cropForAspect(value, ow, oh));
    }
    setProcessingError(null);
  };

  const getCroppedImage = async (): Promise<Blob> => {
    const img = imgRef;
    if (!img) throw new Error(i18nStore.t('imageCropper.couldNotGenerate'));
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const r = rotation();
    const ow = r % 180 === 0 ? nw : nh;
    const oh = r % 180 === 0 ? nh : nw;

    const full = document.createElement('canvas');
    full.width = ow;
    full.height = oh;
    const fullCtx = full.getContext('2d');
    if (!fullCtx) throw new Error(i18nStore.t('imageCropper.couldNotGenerate'));
    fullCtx.translate(ow / 2, oh / 2);
    fullCtx.rotate((r * Math.PI) / 180);
    fullCtx.scale(flipH() ? -1 : 1, flipV() ? -1 : 1);
    fullCtx.drawImage(img, -nw / 2, -nh / 2, nw, nh);

    const c = crop();
    const sx = Math.round(c.x * ow);
    const sy = Math.round(c.y * oh);
    const sw = Math.max(1, Math.round(c.w * ow));
    const sh = Math.max(1, Math.round(c.h * oh));
    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    const outCtx = out.getContext('2d');
    if (!outCtx) throw new Error(i18nStore.t('imageCropper.couldNotGenerate'));
    outCtx.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);

    const mime = props.mimeType || 'image/png';
    return await new Promise<Blob>((resolve, reject) => {
      out.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error(i18nStore.t('imageCropper.couldNotGenerate')));
      }, mime, 0.92);
    });
  };

  const handleApply = async () => {
    setProcessingError(null);
    setIsProcessing(true);
    try {
      const result = await getCroppedImage();
      await props.onApply(result);
    } catch (e: unknown) {
      setProcessingError(errorMessage(e, i18nStore.t('imageCropper.croppingFailed')));
    } finally {
      setIsProcessing(false);
    }
  };

  const buttonClass = (active?: boolean) =>
    clsx(
      'px-2 py-1.5 rounded text-sm font-medium transition-colors flex items-center gap-1.5',
      active
        ? 'bg-blue-600 text-white'
        : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50 disabled:cursor-not-allowed'
    );

  const iconButtonClass =
    'p-2 rounded bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <div class="flex flex-col h-full">
      <div
        ref={viewportRef}
        class="flex-1 min-h-0 bg-gray-900 rounded-t-lg overflow-hidden relative flex items-center justify-center"
      >
        <img
          ref={imgRef}
          data-part="image"
          data-ready={imageLoaded() ? 'true' : undefined}
          src={props.src}
          alt={props.filename}
          crossorigin="anonymous"
          draggable="false"
          class="max-w-full max-h-full"
          style={imageStyle()}
          onLoad={(e) => handleLoad(e.currentTarget)}
          onError={handleError}
        />

        <Show when={imageLoaded() && layout().bboxW > 0}>
          <div
            data-part="selection"
            class="absolute border-2 border-dashed border-white/90 shadow-lg cursor-move"
            style={selectionStyle()}
            onPointerDown={(e) => startDrag(e, 'move')}
          >
            <div class="absolute left-0 right-0 top-1/3 border-t border-white/40 pointer-events-none" />
            <div class="absolute left-0 right-0 top-2/3 border-t border-white/40 pointer-events-none" />
            <div class="absolute top-0 bottom-0 left-1/3 border-l border-white/40 pointer-events-none" />
            <div class="absolute top-0 bottom-0 left-2/3 border-l border-white/40 pointer-events-none" />
            <For each={HANDLE_POSITIONS}>
              {(pos) => (
                <div
                  data-part="handle"
                  data-position={pos}
                  class="absolute w-4 h-4 bg-white border-2 border-blue-600 rounded-sm shadow"
                  style={`${HANDLE_STYLES[pos]};touch-action:none`}
                  onPointerDown={(e) => startDrag(e, pos)}
                />
              )}
            </For>
          </div>
        </Show>

        <Show when={!imageLoaded() && !imageError()}>
          <div class="absolute inset-0 flex items-center justify-center bg-gray-900/50 text-white">
            {i18nStore.t('imageCropper.loadingImage')}
          </div>
        </Show>

        <Show when={imageError()}>
          <div class="absolute inset-0 flex flex-col items-center justify-center bg-gray-900/80 text-white p-6 text-center">
            <p class="text-red-300 mb-2">{imageError()}</p>
            <button
              type="button"
              onClick={() => props.onCancel()}
              class="px-4 py-2 bg-gray-700 hover:bg-gray-600 rounded"
            >
              {i18nStore.t('imageCropper.close')}
            </button>
          </div>
        </Show>
      </div>

      <div class="bg-white dark:bg-gray-800 border-t border-gray-200 dark:border-gray-700 rounded-b-lg p-4 space-y-4">
        <Show when={processingError()}>
          <div class="bg-red-500/10 border border-red-500 rounded p-3 text-red-600 dark:text-red-400 text-sm">
            {processingError()}
          </div>
        </Show>

        <div class="flex flex-wrap items-center gap-2">
          <span class="text-sm text-gray-500 dark:text-gray-400 mr-1">{i18nStore.t('imageCropper.aspect')}</span>
          <For each={ASPECT_RATIOS}>
            {(ratio) => (
              <button
                type="button"
                onClick={() => chooseAspect(ratio.value)}
                disabled={toolbarDisabled()}
                class={buttonClass(aspectRatio() === ratio.value)}
              >
                {ratio.label}
              </button>
            )}
          </For>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => rotateBy(-90)}
            disabled={toolbarDisabled()}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.rotateLeft')}
          >
            <RotateCcw size={18} />
          </button>
          <button
            type="button"
            onClick={() => rotateBy(90)}
            disabled={toolbarDisabled()}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.rotateRight')}
          >
            <RotateCw size={18} />
          </button>
          <button
            type="button"
            onClick={flipHorizontally}
            disabled={toolbarDisabled()}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.flipHorizontal')}
          >
            <FlipHorizontal size={18} />
          </button>
          <button
            type="button"
            onClick={flipVertically}
            disabled={toolbarDisabled()}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.flipVertical')}
          >
            <FlipVertical size={18} />
          </button>
          <button
            type="button"
            onClick={() => zoomBy(-0.1)}
            disabled={toolbarDisabled()}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.zoomOut')}
          >
            <ZoomOut size={18} />
          </button>
          <button
            type="button"
            onClick={() => zoomBy(0.1)}
            disabled={toolbarDisabled()}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.zoomIn')}
          >
            <ZoomIn size={18} />
          </button>
          <button
            type="button"
            onClick={reset}
            disabled={toolbarDisabled()}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.reset')}
          >
            <Maximize size={18} />
          </button>
        </div>

        <div class="flex justify-end gap-3">
          <button
            type="button"
            onClick={() => props.onCancel()}
            disabled={isProcessing()}
            class="px-4 py-2 rounded bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-50"
          >
            <X size={18} class="inline mr-1" />
            {i18nStore.t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => void handleApply()}
            disabled={toolbarDisabled()}
            class="px-4 py-2 rounded bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50 flex items-center gap-2"
          >
            <Show when={isProcessing()} fallback={<Crop size={18} />}>
              <span class="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            </Show>
            {isProcessing() ? i18nStore.t('imageCropper.applying') : i18nStore.t('imageCropper.applyCrop')}
            <Check size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
