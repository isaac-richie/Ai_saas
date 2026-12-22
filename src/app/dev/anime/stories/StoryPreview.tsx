'use client';
import { useEffect, useRef, useState } from 'react';
import { cueSamples } from '@/core/services/anime/direction';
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
  jump,
}: {
  story: Story;
  jump?: { index: number };
  takes?: { still?: string; clip?: string; end?: string }[];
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
  const [effects, setEffects] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    []
  );
  useEffect(() => {
    const ctx = audio.current;
    if (!ctx || !playing || !effects) return;
    const start = from.current;
    const nodes: AudioBufferSourceNode[] = [];
    let cursor = 0;
    const base = ctx.currentTime;
    for (const shot of story.shots) {
      if (
        shot.cue &&
        !['none', 'silence'].includes(shot.cue.sound) &&
        cursor + shot.frames > start
      ) {
        const data = cueSamples(shot.cue, shot.frames);
        const buffer = ctx.createBuffer(1, data.length, 48000);
        buffer.getChannelData(0).set(data);
        const node = ctx.createBufferSource();
        node.buffer = buffer;
        node.connect(ctx.destination);
        node.start(base + Math.max(0, cursor - start) / FPS, Math.max(0, start - cursor) / FPS);
        nodes.push(node);
      }
      cursor += shot.frames;
    }
    return () => nodes.forEach((n) => n.stop());
  }, [story, playing, effects]);
  const cue = story.shots[index].cue;
  const delta = frame - starts[index] - (cue?.frame ?? 0);
  const filter =
    !effects || !cue || cue.impact === 'none'
      ? undefined
      : delta === 0
        ? cue.impact === 'smear'
          ? 'blur(4px)'
          : 'grayscale(1) contrast(30)'
        : cue.impact === 'flare' && delta > 0 && delta <= 3
          ? 'sepia(1) saturate(4) brightness(1.4)'
          : undefined;
  const player = useRef<HTMLVideoElement>(null);
  const speed = take?.end ? (5 * FPS) / story.shots[index].frames : 1;
  const offset = ((frame - starts[index]) / FPS) * speed;
  useEffect(() => {
    const v = player.current;
    if (!v) return;
    v.playbackRate = speed;
    if (!playing || Math.abs(v.currentTime - offset) > 0.2) v.currentTime = offset;
    if (playing && v.paused) void v.play().catch(() => {});
    if (!playing) v.pause();
  }, [playing, offset, index, take?.clip, speed]);

  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = strip.current;
    const target = row?.children[index];
    if (!row || !target) return;
    const bounds = row.getBoundingClientRect();
    const item = target.getBoundingClientRect();
    if (item.left < bounds.left) row.scrollLeft += item.left - bounds.left;
    if (item.right > bounds.right) row.scrollLeft += item.right - bounds.right;
  }, [index]);

  const jumpFrame = starts[jump?.index ?? 0];
  useEffect(() => {
    if (!jump) return;
    const id = requestAnimationFrame(() => seek(jumpFrame));
    return () => cancelAnimationFrame(id);
  }, [jump, jumpFrame]);

  function seek(f: number) {
    setPlaying(false);
    setFrame(f);
  }
  return (
    <div className="min-w-0 rounded-2xl border border-white/10 bg-[#141416] p-4 sm:p-6">
      <div className="mb-3 flex items-center justify-between text-xs text-white/65">
        <span className="font-medium text-white">
          Shot {index + 1} of {story.shots.length}
        </span>
        <span>{take?.clip ? 'Video · muted' : take?.still ? 'Opening frame' : 'Storyboard'}</span>
      </div>
      {story.shots.some((s) => s.cue) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={effects}
              onChange={(e) => {
                setPlaying(false);
                setEffects(e.target.checked);
                if (e.target.checked) {
                  audio.current ??= new AudioContext();
                  void audio.current.resume();
                }
              }}
            />{' '}
            Preview added sound & flashes
          </label>
          {cue && (
            <button className="text-amber-100" onClick={() => seek(starts[index] + cue.frame)}>
              Go to frame {cue.frame + 1}
            </button>
          )}
        </div>
      )}
      <div
        style={{ filter }}
        className={story.aspectRatio === '16:9' ? 'mx-auto' : 'mx-auto max-w-[220px]'}
      >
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
      </div>
      <div
        ref={strip}
        role="group"
        aria-label="Jump to shot"
        className="mt-5 flex gap-1.5 overflow-x-auto pb-1"
      >
        {story.shots.map((part, i) => (
          <button
            type="button"
            key={part.id}
            aria-label={'Jump to shot ' + (i + 1)}
            aria-pressed={index === i}
            className="flex min-h-11 min-w-14 items-center justify-center gap-1 rounded-lg border border-white/10 bg-white/5 px-1 text-xs tabular-nums hover:border-white/50 aria-pressed:border-amber-200 aria-pressed:bg-amber-200/10 aria-pressed:text-amber-100"
            style={{ flexGrow: part.frames, flexBasis: 0 }}
            onClick={() => seek(starts[i])}
          >
            {String(i + 1).padStart(2, '0')}
            <span className="hidden text-white/60 @lg:inline">
              {Number((part.frames / FPS).toFixed(1))}s
            </span>
          </button>
        ))}
      </div>
      <input
        type="range"
        aria-label="Position"
        aria-valuetext={`${(frame / FPS).toFixed(1)} seconds, shot ${index + 1}`}
        className="h-7 w-full accent-amber-200"
        min={0}
        max={totalFrames - 1}
        value={frame}
        onChange={(e) => seek(Number(e.target.value))}
      />
      <div className="flex items-center justify-between text-sm">
        <button
          className="min-h-11 rounded-xl bg-[#f1ce94] px-4 font-medium text-black hover:bg-[#ffdfaa]"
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

export function StoryboardReview({ story }: { story: Story }) {
  const [jump, setJump] = useState<{ index: number }>();
  const screen = useRef<HTMLDivElement>(null);
  return (
    <div className="grid min-w-0 items-start gap-6 @3xl:grid-cols-[minmax(0,1.45fr)_minmax(310px,1fr)]">
      <div ref={screen} className="min-w-0 scroll-mt-24 @3xl:sticky @3xl:top-20">
        <StoryPreview story={story} jump={jump} />
      </div>
      <div className="space-y-3">
        <h2 className="text-base font-semibold">Shot list</h2>
        {story.shots.map((shot, i) => (
          <button
            key={shot.id}
            className="block w-full rounded-xl border border-white/10 bg-[#151517] p-4 text-left text-sm hover:border-amber-200/60"
            onClick={() => {
              setJump({ index: i });
              screen.current?.scrollIntoView({ block: 'nearest' });
            }}
          >
            <span className="flex justify-between text-amber-100">
              Shot {i + 1}
              <span className="text-white/60">{Number((shot.frames / FPS).toFixed(1))}s</span>
            </span>
            <span className="mt-1 block break-words text-white/80">{shot.action}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
