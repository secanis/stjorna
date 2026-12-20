import { createSignal, createMemo, Show, For, onCleanup, onSettled } from 'solid-js';
import type { JSX } from '@solidjs/web';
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
import {
  fitImageRect,
  clampPan,
  visibleBounds,
  fitCrop,
  constrainCrop,
  moveCrop,
  resizeCrop,
  cropToImagePixels,
  type Rect,
  type ResizeHandle,
} from './cropperGeometry';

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

const HANDLE_POSITIONS: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

const HANDLE_STYLES: Record<ResizeHandle, JSX.CSSProperties> = {
  nw: { left: '-8px', top: '-8px', cursor: 'nwse-resize', 'touch-action': 'none' },
  n: { left: '50%', top: '-8px', transform: 'translateX(-50%)', cursor: 'ns-resize', 'touch-action': 'none' },
  ne: { right: '-8px', top: '-8px', cursor: 'nesw-resize', 'touch-action': 'none' },
  e: { right: '-8px', top: '50%', transform: 'translateY(-50%)', cursor: 'ew-resize', 'touch-action': 'none' },
  se: { right: '-8px', bottom: '-8px', cursor: 'nwse-resize', 'touch-action': 'none' },
  s: { left: '50%', bottom: '-8px', transform: 'translateX(-50%)', cursor: 'ns-resize', 'touch-action': 'none' },
  sw: { left: '-8px', bottom: '-8px', cursor: 'nesw-resize', 'touch-action': 'none' },
  w: { left: '-8px', top: '50%', transform: 'translateY(-50%)', cursor: 'ew-resize', 'touch-action': 'none' },
};

type DragMode = 'move' | 'pan' | ResizeHandle;

interface DragState {
  mode: DragMode;
  startX: number;
  startY: number;
  crop: Rect;
  pan: { x: number; y: number };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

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
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const [crop, setCrop] = createSignal<Rect>({ x: 0, y: 0, w: 0, h: 0 });

  let viewportRef: HTMLDivElement | undefined;
  let imgRef: HTMLImageElement | undefined;
  let drag: DragState | null = null;

  const layout = createMemo(() => {
    const { w: nw, h: nh } = naturalSize();
    const vp = viewportSize();
    const imageRect = fitImageRect(nw, nh, rotation(), zoom(), pan(), vp);
    const bounds = visibleBounds(imageRect, vp);
    const baseW = rotation() % 180 === 0 ? imageRect.w : imageRect.h;
    const baseH = rotation() % 180 === 0 ? imageRect.h : imageRect.w;
    return { imageRect, bounds, baseW, baseH };
  });

  const selectionStyle = createMemo(() => {
    const c = crop();
    return `left:${c.x}px;top:${c.y}px;width:${c.w}px;height:${c.h}px;touch-action:none`;
  });

  const imageStyle = createMemo(() => {
    const l = layout();
    if (!imageLoaded() || !l.baseW) return 'max-width:100%;max-height:100%';
    const vp = viewportSize();
    const p = pan();
    const cx = vp.w / 2 + p.x;
    const cy = vp.h / 2 + p.y;
    return [
      'position:absolute',
      `left:${cx}px`,
      `top:${cy}px`,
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
    const vw = viewportRef?.clientWidth ?? 0;
    const vh = viewportRef?.clientHeight ?? 0;
    const vp = { w: vw, h: vh };
    setNaturalSize({ w: nw, h: nh });
    setViewportSize(vp);
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    const imageRect = fitImageRect(nw, nh, 0, 1, { x: 0, y: 0 }, vp);
    setCrop(fitCrop(visibleBounds(imageRect, vp), aspectRatio()));
    setImageLoaded(true);
    setImageError(null);
    props.onReadyChange?.(true);
  };

  const handleError = () => {
    setImageLoaded(false);
    setImageError(i18nStore.t('imageCropper.failedToLoad'));
    props.onReadyChange?.(false);
  };

  const startDrag = (e: PointerEvent, mode: DragMode) => {
    if (toolbarDisabled()) return;
    if (mode === 'move' && (layout().bounds.w <= 0 || layout().bounds.h <= 0)) return;
    e.preventDefault();
    e.stopPropagation();
    drag = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      crop: { ...crop() },
      pan: { ...pan() },
    };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', stopDrag);
    window.addEventListener('pointercancel', stopDrag);
  };

  function onDragMove(e: PointerEvent) {
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (drag.mode === 'pan') {
      const next = { x: drag.pan.x + dx, y: drag.pan.y + dy };
      setPan(clampPan(next, naturalSize().w, naturalSize().h, rotation(), zoom(), viewportSize()));
      return;
    }

    const bounds = layout().bounds;
    if (drag.mode === 'move') {
      setCrop(moveCrop(drag.crop, dx, dy, bounds));
    } else {
      setCrop(resizeCrop(drag.crop, drag.mode, dx, dy, bounds, aspectRatio()));
    }
    setProcessingError(null);
  }

  const updateCropForTransform = (
    nextRotation: 0 | 90 | 180 | 270,
    nextZoom: number,
    nextPan: { x: number; y: number },
  ) => {
    const { w: nw, h: nh } = naturalSize();
    const vp = viewportSize();
    const clampedPan = clampPan(nextPan, nw, nh, nextRotation, nextZoom, vp);
    setPan(clampedPan);
    const imageRect = fitImageRect(nw, nh, nextRotation, nextZoom, clampedPan, vp);
    setCrop(constrainCrop(crop(), visibleBounds(imageRect, vp)));
  };

  const rotateBy = (deg: 90 | -90) => {
    const next = ((rotation() + deg + 360) % 360) as 0 | 90 | 180 | 270;
    setRotation(next);
    updateCropForTransform(next, zoom(), pan());
    setProcessingError(null);
  };

  const flipHorizontally = () => {
    setFlipH((v) => !v);
    setProcessingError(null);
  };

  const flipVertically = () => {
    setFlipV((v) => !v);
    setProcessingError(null);
  };

  const zoomBy = (delta: number) => {
    const next = clamp(Math.round((zoom() + delta) * 100) / 100, 1, 4);
    if (next === zoom()) return;
    setZoom(next);
    updateCropForTransform(rotation(), next, pan());
    setProcessingError(null);
  };

  const reset = () => {
    const { w: nw, h: nh } = naturalSize();
    const vp = viewportSize();
    setRotation(0);
    setFlipH(false);
    setFlipV(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    const imageRect = fitImageRect(nw, nh, 0, 1, { x: 0, y: 0 }, vp);
    setCrop(fitCrop(visibleBounds(imageRect, vp), aspectRatio()));
    setProcessingError(null);
  };

  const chooseAspect = (value: number | undefined) => {
    setAspectRatio(value);
    if (imageLoaded()) {
      setCrop(fitCrop(layout().bounds, value));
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

    const px = cropToImagePixels(crop(), layout().imageRect, ow, oh);
    const out = document.createElement('canvas');
    out.width = px.w;
    out.height = px.h;
    const outCtx = out.getContext('2d');
    if (!outCtx) throw new Error(i18nStore.t('imageCropper.couldNotGenerate'));
    outCtx.drawImage(full, px.x, px.y, px.w, px.h, 0, 0, px.w, px.h);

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
        onPointerDown={(e) => startDrag(e, 'pan')}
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

        <Show when={imageLoaded() && crop().w > 0 && crop().h > 0}>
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
                  style={HANDLE_STYLES[pos]}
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
            disabled={toolbarDisabled() || zoom() <= 1}
            class={iconButtonClass}
            title={i18nStore.t('imageCropper.zoomOut')}
          >
            <ZoomOut size={18} />
          </button>
          <button
            type="button"
            onClick={() => zoomBy(0.1)}
            disabled={toolbarDisabled() || zoom() >= 4}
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
