import { Show } from 'solid-js';
import { Video, FileText } from '@lucide/solid';
import { getMediaFileUrl, isAwaitingFileToken } from '~/utils/mediaUrl';
import type { Media } from '~/types';

interface MediaThumbProps {
  media: Pick<Media, 'id' | 'file' | 'mime_type' | 'filename'>;
  thumb?: string;
  class?: string;
  iconClass?: string;
}

// Renders a fixed-aspect thumbnail for any media file: image → PB thumb,
// video → muted video preview with a play-icon overlay, anything else
// → the filename. Failure to load hides the element so the icon (or
// overlay) remains visible.
export default function MediaThumb(props: MediaThumbProps) {
  const isImage = () => !!props.media.mime_type?.startsWith('image/');
  const isVideo = () => !!props.media.mime_type?.startsWith('video/');

  return (
    <Show when={props.media.file} fallback={
      <div class={`bg-gray-50 dark:bg-gray-700 flex items-center justify-center text-gray-500 dark:text-gray-400 ${props.class ?? 'w-full h-16'}`}>
        <FileText size={20} class={props.iconClass} />
      </div>
    }>
      <Show when={isImage()}>
        <img
          src={getMediaFileUrl(props.media.id, props.media.file!, props.thumb ? { thumb: props.thumb } : undefined)}
          alt={props.media.filename || ''}
          class={props.class ?? 'w-full h-16 object-cover'}
          onError={(e) => { const el = e.currentTarget as HTMLImageElement; if (!isAwaitingFileToken(el.src)) el.style.display = 'none'; }}
        />
      </Show>
      <Show when={!isImage() && isVideo()}>
        <div class={`relative ${props.class ?? 'w-full h-16'}`}>
          <video
            src={getMediaFileUrl(props.media.id, props.media.file!)}
            class={`w-full h-full object-cover ${props.class ?? ''}`}
            muted
            playsinline
            preload="metadata"
            onError={(e) => { const el = e.currentTarget as HTMLVideoElement; if (!isAwaitingFileToken(el.src)) el.style.display = 'none'; }}
          />
          <Video size={18} class="absolute inset-0 m-auto text-gray-900 dark:text-white drop-shadow pointer-events-none" />
        </div>
      </Show>
      <Show when={!isImage() && !isVideo()}>
        <div class={`bg-gray-50 dark:bg-gray-700 flex items-center justify-center text-xs text-gray-500 dark:text-gray-400 p-1 truncate ${props.class ?? 'w-full h-16'}`}>
          {props.media.filename}
        </div>
      </Show>
    </Show>
  );
}