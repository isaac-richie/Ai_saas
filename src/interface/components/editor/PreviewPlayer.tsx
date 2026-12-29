'use client';

import { useEffect, useMemo, useRef } from 'react';
import { Clapperboard, Maximize2, Play } from '@/interface/components/ui/icons';
import { AnimatePresence, motion } from 'framer-motion';
import { useTimelineStore } from '@/interface/hooks/use-timeline-store';
import type { TimelineClip } from '@/core/types/timeline';
import { clipSpeed, timelineToOutputMs } from '@/core/services/timeline-ops';
import { isCaptionStyle } from '@/core/services/captions';
import { parseResolution } from '@/core/services/timeline-render';
import { getGradeById } from '@/core/services/color-grading';
import { DEFAULT_FRAME_FIT, isFrameFit } from '@/core/services/video-format';
import { CAPTION_PREVIEW_CLASS, GRADE_PREVIEW_FILTER } from './labels';
import { FILMSTRIP_FRAMES, useFilmstrip } from '@/interface/lib/media-thumbs';
import { LockedAudioBadge, LockedAudioLayer, useEditorLockedAudio } from './LockedAudioLayer';

/** An audio track's clip, kept in step with the playhead. A muted one isn't even downloaded. */
function TrackSound({ clip, muted, outputMs, playing }: { clip: TimelineClip; muted: boolean; outputMs: number; playing: boolean }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const audio = ref.current;
    if (!audio) return;
    const on = playing && !muted && outputMs >= clip.start_ms && outputMs < clip.end_ms;
    const target = (outputMs - clip.start_ms + clip.trim_start_ms) / 1000;
    if (on && Math.abs(audio.currentTime - target) > 0.3) audio.currentTime = target;
    audio.volume = Math.max(0, Math.min(1, clip.volume));
    if (on && audio.paused) audio.play().catch(() => {});
    if (!on && !audio.paused) audio.pause();
  }, [outputMs, clip, playing, muted]);
  return <audio ref={ref} src={clip.asset_url!} preload={muted ? 'none' : 'auto'} className="hidden" />;
}

/**
 * The stage. It fills its box at the timeline's aspect ratio, plays shots, music and text in
 * step with the playhead, and approximates the chosen look so edits are visible right away.
 */
export function PreviewPlayer({ emptyHint, lockedAudioLoader }: { emptyHint?: React.ReactNode; lockedAudioLoader?: Parameters<typeof useEditorLockedAudio>[2] }) {
  const { clips, playhead_ms, tracks, is_playing, timeline, setPlayhead, setPlaying, togglePlay } = useTimelineStore();
  const videoRef = useRef<HTMLVideoElement>(null);
  const backRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  const videoTrack = tracks.find((t) => t.track_type === 'video');
  const captionTrack = tracks.find((t) => t.track_type === 'caption');
  const videoClips = useMemo(
    () => clips.filter((c) => c.track_id === videoTrack?.id).sort((a, b) => a.start_ms - b.start_ms),
    [clips, videoTrack?.id],
  );
  const endMs = videoClips.length ? videoClips[videoClips.length - 1].end_ms : 0;
  const index = videoClips.findIndex((c) => c.start_ms <= playhead_ms && c.end_ms > playhead_ms);
  const current = index >= 0 ? videoClips[index] : null;
  const next = index >= 0 ? videoClips[index + 1] : videoClips[0];
  const outputMs = timelineToOutputMs(videoClips, playhead_ms);
  // Long Form locked audio: heard here exactly where the export places it.
  const lockedPlan = useEditorLockedAudio(timeline?.id, videoClips, lockedAudioLoader);
  const mutedByLock = useMemo(() => new Set(lockedPlan?.mutedClipIds ?? []), [lockedPlan]);

  /** One sound per audio track, all playing together as they do in the export. */
  const sounds = tracks.filter((t) => t.track_type === 'audio').flatMap((t) => { const clip = clips.find((c) => c.track_id === t.id); return clip?.asset_url ? [{ clip, muted: t.muted }] : []; });
  const caption = captionTrack?.visible
    ? clips.find((c) => c.track_id === captionTrack.id && c.start_ms <= outputMs && c.end_ms > outputMs)
    : undefined;
  const captionMeta = (caption?.metadata || {}) as { text?: string; style?: string };
  const captionStyle = isCaptionStyle(captionMeta.style) ? captionMeta.style : 'standard';
  const grade = current?.color_grade_id || timeline?.color_grade_id || 'natural';
  const [w, h] = parseResolution(timeline?.resolution);
  const fit = isFrameFit(timeline?.frame_fit) ? timeline.frame_fit : DEFAULT_FRAME_FIT;

  useEffect(() => {
    if (!is_playing) return;
    if (endMs === 0) {
      setPlaying(false);
      return;
    }
    if (useTimelineStore.getState().playhead_ms >= endMs) setPlayhead(0);
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const at = useTimelineStore.getState().playhead_ms;
      const nextMs = at + (now - last);
      last = now;
      if (nextMs >= endMs) {
        setPlayhead(endMs);
        setPlaying(false);
        return;
      }
      setPlayhead(nextMs);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [is_playing, endMs, setPlayhead, setPlaying]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !current) return;
    // Timeline time × speed = footage time.
    const speed = clipSpeed(current);
    const target = (current.trim_start_ms + (playhead_ms - current.start_ms) * speed) / 1000;
    if (Math.abs(video.currentTime - target) > 0.25 * Math.max(1, speed)) video.currentTime = target;
    if (video.playbackRate !== speed) video.playbackRate = speed;
    video.volume = Math.max(0, Math.min(1, current.volume));
    // A shot whose dialogue was locked with "mute the shot's own sound" plays silent, as in the export.
    video.muted = Boolean(videoTrack?.muted) || mutedByLock.has(current.id);
    if (is_playing && video.paused) video.play().catch(() => {});
    if (!is_playing && !video.paused) video.pause();
    // The blurred background is a second, silent copy kept in step with the picture.
    const back = backRef.current;
    if (back) {
      if (Math.abs(back.currentTime - video.currentTime) > 0.15) back.currentTime = video.currentTime;
      if (back.playbackRate !== video.playbackRate) back.playbackRate = video.playbackRate;
      if (is_playing && back.paused) back.play().catch(() => {});
      if (!is_playing && !back.paused) back.pause();
    }
  }, [playhead_ms, current, is_playing, videoTrack?.muted, mutedByLock]);

  const fullscreen = () => {
    const el = frameRef.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.().catch(() => {});
  };

  return (
    <div className="grid h-full w-full place-items-center" style={{ containerType: 'size' }}>
      <AmbientGlow clip={current} playheadMs={playhead_ms} grade={grade} style={{ aspectRatio: `${w} / ${h}`, width: `min(100cqw, calc(100cqh * ${w / h}))` }} />
      <div
        ref={frameRef}
        className="@container group/stage relative overflow-hidden rounded-2xl bg-black shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_50px_100px_-40px_rgba(0,0,0,1)] [grid-area:1/1]"
        style={{ aspectRatio: `${w} / ${h}`, width: `min(100cqw, calc(100cqh * ${w / h}))` }}
      >
        {current?.asset_url && fit === 'blur' && (
          <video
            key={`back-${current.id}`}
            ref={backRef}
            src={current.asset_url}
            muted
            playsInline
            preload="auto"
            aria-hidden
            className="absolute inset-0 h-full w-full scale-110 object-cover"
            style={{ filter: `blur(18px) brightness(0.88) saturate(1.1) ${GRADE_PREVIEW_FILTER[grade] === 'none' ? '' : GRADE_PREVIEW_FILTER[grade] ?? ''}` }}
          />
        )}
        {current?.asset_url ? (
          <video
            key={current.id}
            ref={videoRef}
            src={current.asset_url}
            className={`relative h-full w-full transition-[filter] duration-300 ${fit === 'fill' ? 'object-cover' : 'object-contain'}`}
            style={{ filter: GRADE_PREVIEW_FILTER[grade] ?? 'none' }}
            playsInline
            preload="auto"
          />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
            <Clapperboard className="size-9 text-gold-300/50" strokeWidth={1.4} />
            <div className="text-sm text-[#d6d0c0]">{videoClips.length ? 'Move the playhead over a shot' : emptyHint ?? 'Your shots will play here'}</div>
          </div>
        )}
        {grade === 'cinematic-vignette' && current && (
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_55%,rgba(0,0,0,0.55))]" />
        )}
        {caption && captionMeta.text && (
          <div className={`pointer-events-none absolute inset-x-[6%] text-center leading-tight ${CAPTION_PREVIEW_CLASS[captionStyle]}`} aria-live="off">
            {captionMeta.text}
          </div>
        )}

        {videoClips.length > 0 && (
          <button
            onClick={togglePlay}
            aria-label={is_playing ? 'Pause' : 'Play'}
            className="absolute inset-0 grid place-items-center focus-visible:outline-none"
          >
            <span
              className={`grid size-14 place-items-center rounded-full border border-white/20 bg-black/35 text-white shadow-[0_20px_40px_-12px_rgba(0,0,0,0.8)] backdrop-blur-xl transition-all duration-500 @md:size-[72px] ${
                is_playing ? 'scale-75 opacity-0' : 'opacity-100 group-hover/stage:scale-110 group-hover/stage:border-gold-200/50'
              }`}
            >
              <Play size={24} fill="currentColor" className="translate-x-0.5" />
            </span>
          </button>
        )}

        {current && (
          // Keyed by shot so, while playing, it shows briefly each time the picture changes.
          <div
            key={`badge-${index}-${is_playing}`}
            className={`pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/45 px-3 py-1 text-xs text-white/90 backdrop-blur-xl ${
              is_playing ? 'animate-[stage-badge_1.8s_ease_forwards]' : ''
            }`}
          >
            Shot {index + 1} <span className="text-white/50">of {videoClips.length}</span>
            {grade !== 'natural' && <span className="text-gold-200/90">· {getGradeById(grade)?.name}</span>}
          </div>
        )}
        {current && (
          <button
            onClick={fullscreen}
            aria-label="Full screen"
            className="absolute right-2.5 top-2.5 grid size-8 place-items-center rounded-full bg-black/45 text-white/85 opacity-0 backdrop-blur-md transition-opacity hover:text-white focus-visible:opacity-100 group-hover/stage:opacity-100 pointer-coarse:hidden"
          >
            <Maximize2 size={14} />
          </button>
        )}

        {next?.asset_url && next.id !== current?.id && (
          <video key={`pre-${next.id}`} src={next.asset_url} preload="auto" muted className="hidden" aria-hidden />
        )}
        {sounds.map(({ clip, muted }) => <TrackSound key={clip.track_id} clip={clip} muted={muted} outputMs={outputMs} playing={is_playing} />)}
        {lockedPlan && <LockedAudioLayer plan={lockedPlan} videoClips={videoClips} outputMs={outputMs} playing={is_playing} />}
        {lockedPlan && <LockedAudioBadge plan={lockedPlan} />}
      </div>
    </div>
  );
}

/**
 * Ambient light: the current moment of the shot, blurred huge behind the frame, so the stage
 * glows in the picture's own colours. Uses the timeline's cached filmstrip, so it costs no decode.
 */
function AmbientGlow({ clip, playheadMs, grade, style }: { clip: TimelineClip | null; playheadMs: number; grade: string; style: React.CSSProperties }) {
  const strip = useFilmstrip(clip?.asset_url ?? null);
  let src: string | null = null;
  if (clip && strip?.frames.length) {
    const sec = (clip.trim_start_ms + (playheadMs - clip.start_ms) * clipSpeed(clip)) / 1000;
    const i = Math.max(0, Math.min(FILMSTRIP_FRAMES - 1, Math.floor((sec / strip.durationSec) * FILMSTRIP_FRAMES)));
    src = strip.frames[Math.min(i, strip.frames.length - 1)];
  }
  const filter = GRADE_PREVIEW_FILTER[grade];
  return (
    <div aria-hidden className="pointer-events-none relative [grid-area:1/1]" style={style}>
      <AnimatePresence initial={false}>
        {src && (
          <motion.img
            key={src}
            src={src}
            alt=""
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.55 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.9, ease: 'easeOut' }}
            className="absolute inset-0 h-full w-full scale-[1.12] object-cover"
            style={{ filter: `blur(64px) saturate(1.5) ${filter && filter !== 'none' ? filter : ''}` }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
