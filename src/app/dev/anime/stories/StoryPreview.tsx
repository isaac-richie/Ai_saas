'use client';
import { useEffect, useRef, useState } from 'react';
import { FPS } from '@/core/services/anime/preflight';
import { storyFrames, type Story } from '@/core/services/anime/story';

/** A shot as a card: no picture exists yet, so it shows what will be drawn. */
export function ShotFrame({ story, index }: { story: Story; index: number }) {
  const wide = story.aspectRatio === '16:9';
  const shot = story.shots[index];
  const name = (id: string) =>
    [...story.cast, ...story.places, ...story.props].find((d) => d.id === id)?.name;
  return (
    <div
      className={
        'flex w-full flex-col rounded-2xl bg-[#1a1d2e] ' +
        (wide ? 'aspect-video overflow-y-auto p-2' : 'aspect-[9/16] overflow-hidden p-5')
      }
    >
      <p className="text-xs text-white/60">
        Shot {index + 1} · {name(shot.place)}
      </p>
      <div
        className={
          'flex flex-1 flex-col justify-center ' +
          (wide ? 'gap-1' : 'min-h-0 gap-4 overflow-hidden')
        }
      >
        <p
          className={
            'line-clamp-6 font-serif leading-snug break-words ' + (wide ? 'text-sm' : 'text-lg')
          }
        >
          {shot.action}
        </p>
        {shot.words && (
          <p className="border-y border-amber-200/50 py-2 text-center text-sm break-words text-amber-100">
            {shot.words}
          </p>
        )}
      </div>
      {shot.line?.text && (
        <p className="line-clamp-3 text-center text-sm break-words">
          <span className="text-white/60">{name(shot.line.speaker)}: </span>
          {shot.line.text}
        </p>
      )}
      <p className="mt-3 line-clamp-2 text-xs text-white/50">{shot.camera}</p>
    </div>
  );
}

/** Plays the shot cards at their real lengths, to judge the pacing before anything is drawn. */
export default function StoryPreview({
  story,
  takes,
}: {
  story: Story;
  takes?: { still?: string; clip?: string }[];
}) {
  const totalFrames = storyFrames(story);
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const from = useRef(0);
  const starts = story.shots.map((_, i) =>
    story.shots.slice(0, i).reduce((a, s) => a + s.frames, 0)
  );
  const index = Math.max(
    0,
    starts.findLastIndex((s) => s <= frame)
  );

  useEffect(() => {
    if (!playing) return;
    const began = performance.now() - (from.current / FPS) * 1000;
    let id = requestAnimationFrame(function tick(now) {
      const f = Math.floor(((now - began) / 1000) * FPS);
      if (f >= totalFrames - 1) {
        setFrame(totalFrames - 1);
        setPlaying(false);
        return;
      }
      setFrame(Math.max(0, f));
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [playing, totalFrames]);

  const take = takes?.[index];
  const player = useRef<HTMLVideoElement>(null);
  const offset = (frame - starts[index]) / FPS;
  useEffect(() => {
    const v = player.current;
    if (!v) return;
    if (!playing || Math.abs(v.currentTime - offset) > 0.2) v.currentTime = offset;
    if (playing && v.paused) void v.play().catch(() => {});
    if (!playing) v.pause();
  }, [playing, offset, index, take?.clip]);

  function seek(f: number) {
    setPlaying(false);
    setFrame(f);
  }
  return (
    <div className={story.aspectRatio === '16:9' ? 'mx-auto max-w-xl' : 'mx-auto max-w-[270px]'}>
      {take?.clip ? (
        <video
          key={index}
          ref={player}
          muted
          playsInline
          poster={take.still}
          src={take.clip}
          className={
            'w-full rounded-2xl object-cover ' +
            (story.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16]')
          }
        />
      ) : take?.still ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={take.still}
          alt={story.shots[index].action}
          className={
            'w-full rounded-2xl object-cover ' +
            (story.aspectRatio === '16:9' ? 'aspect-video' : 'aspect-[9/16]')
          }
        />
      ) : (
        <ShotFrame story={story} index={index} />
      )}
      <input
        type="range"
        aria-label="Position"
        aria-valuetext={`${(frame / FPS).toFixed(1)} seconds, shot ${index + 1}`}
        className="mt-3 h-8 w-full accent-amber-200"
        min={0}
        max={totalFrames - 1}
        value={frame}
        onChange={(e) => seek(Number(e.target.value))}
      />
      <div className="flex items-center justify-between text-sm">
        <button
          className="min-h-11 rounded-xl border border-white/20 px-4 hover:border-amber-100"
          onClick={() => {
            from.current = frame >= totalFrames - 1 ? 0 : frame;
            setPlaying(!playing);
          }}
        >
          {playing
            ? 'Pause'
            : frame >= totalFrames - 1
              ? 'Play again'
              : takes
                ? 'Play preview'
                : 'Play the cards'}
        </button>
        <span className="text-white/60 tabular-nums">
          {(frame / FPS).toFixed(1)} / {totalFrames / FPS} s
        </span>
      </div>
    </div>
  );
}
