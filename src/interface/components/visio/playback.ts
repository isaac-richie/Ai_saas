import { difference } from '@/core/services/visio/cuts';
import type { Collaboration } from '@/core/services/visio/director';

export type Playback = NonNullable<Collaboration['playback']>;
export function frameSignals() {
  let last: Uint8ClampedArray | undefined,
    cuts = 0,
    held = 0,
    time = -1;
  return (at: number, pixels?: Uint8ClampedArray): Playback => {
    const continuous = at > time && at - time <= 1.2;
    if (!continuous) {
      last = undefined;
      held = cuts = 0;
    }
    let brightness = 0;
    if (pixels) {
      for (let i = 0; i < pixels.length; i += 4)
        brightness += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3;
      brightness /= pixels.length / 4;
      if (last) {
        const distance = difference(last, pixels);
        if (distance > 38) cuts++;
        held = distance < 1.2 ? held + at - time : 0;
      }
    }
    time = at;
    last = pixels;
    return {
      second: Math.min(10000, Math.floor(at)),
      cuts: Math.min(10000, cuts),
      dark: !!pixels && brightness < 12,
      still: !!pixels && held >= 2,
      observed: !!pixels,
    };
  };
}

// Read only a playing, visible video in the studio. Never capture the desktop, webcam or audio.
export type LiveFrame = { image: string; ms: number };
export function watchPlayback(
  change: (p?: Playback) => void,
  share?: (read: () => LiveFrame[]) => void
) {
  let frames: LiveFrame[] = [];
  const preview = document.createElement('canvas');
  function clear() {
    frames = [];
    share?.(() => []);
  }
  let player: HTMLVideoElement | undefined,
    src = '',
    at = -1,
    measure = frameSignals();
  let canvas = document.createElement('canvas'),
    blocked = false;
  function tick() {
    const video = document.hidden
      ? undefined
      : Array.from(document.querySelectorAll('video'))
          .filter((v) => {
            const rect = v.getBoundingClientRect();
            return (
              !v.paused &&
              !v.autoplay &&
              getComputedStyle(v).visibility === 'visible' &&
              getComputedStyle(v).opacity !== '0' &&
              !v.ended &&
              v.readyState >= 2 &&
              rect.width >= 120 &&
              rect.height >= 80 &&
              rect.bottom > 0 &&
              rect.top < innerHeight &&
              rect.left < innerWidth &&
              rect.right > 0 &&
              !v.closest('[data-visio]') &&
              !v.srcObject
            );
          })
          .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    if (!video) {
      clear();
      player = undefined;
      change();
      return;
    }
    if (player !== video || src !== video.currentSrc) {
      clear();
      src = video.currentSrc;
      player = video;
      at = -1;
      measure = frameSignals();
      blocked = false;
      canvas = document.createElement('canvas');
      canvas.width = 32;
      canvas.height = 18;
    }
    if (at === video.currentTime) return;
    if (video.currentTime < at || video.currentTime - at > 1.2) clear();
    at = video.currentTime;
    let pixels: Uint8ClampedArray | undefined;
    if (!blocked)
      try {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx?.drawImage(video, 0, 0, 32, 18);
        pixels = ctx?.getImageData(0, 0, 32, 18).data;
      } catch {
        blocked = true;
      }
    if (share && pixels && video.videoWidth && at <= 86400) {
      const ms = Math.round(at * 1000);
      if (!frames.length || ms - frames[frames.length - 1].ms >= 700) {
        try {
          const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
          preview.width = Math.max(1, Math.round(video.videoWidth * scale));
          preview.height = Math.max(1, Math.round(video.videoHeight * scale));
          const ctx = preview.getContext('2d');
          if (!ctx) throw Error();
          ctx.drawImage(video, 0, 0, preview.width, preview.height);
          const image = preview.toDataURL('image/jpeg', 0.68);
          if (image.length <= 90000 && image.startsWith('data:image/jpeg;base64,')) {
            frames = [...frames.slice(-3), { ms, image }];
            share(() => {
              if (
                !video.isConnected ||
                video.paused ||
                video.ended ||
                video.seeking ||
                document.hidden ||
                video.currentSrc !== src ||
                Math.abs(video.currentTime - at) > 0.7
              )
                return [];
              const box = video.getBoundingClientRect();
              if (
                box.width < 120 ||
                box.height < 80 ||
                box.bottom <= 0 ||
                box.top >= innerHeight ||
                box.right <= 0 ||
                box.left >= innerWidth ||
                getComputedStyle(video).visibility !== 'visible' ||
                getComputedStyle(video).opacity === '0'
              )
                return [];
              return frames;
            });
          } else clear();
        } catch {
          clear();
        }
      }
    } else if (!pixels) clear();
    change(measure(at, pixels));
  }
  const timer = setInterval(tick, 400);
  return () => clearInterval(timer);
}
