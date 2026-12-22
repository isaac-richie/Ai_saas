'use client';
import { useEffect, useRef } from 'react';
import type { StoryShot } from '@/core/services/anime/story';
import { cueSamples, noCue, validCue, type Cue } from '@/core/services/anime/direction';

export default function DirectionControls({
  shot,
  markers,
  patch,
}: {
  shot: StoryShot;
  markers: { frame: number; beat: string; at: number }[];
  patch: (p: Partial<StoryShot>) => void;
}) {
  const audio = useRef<AudioContext | null>(null);
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    []
  );
  const cue = shot.cue ?? noCue;
  const update = (part: Partial<Cue>) => patch({ cue: { ...cue, ...part } });
  const field =
    'mt-1 block w-full rounded-lg border border-white/15 bg-[#17171b] p-2 text-sm text-white';
  const valid = validCue(cue, shot.frames);
  async function play() {
    await audio.current?.close();
    const ctx = new AudioContext();
    audio.current = ctx;
    await ctx.resume();
    const pcm = cueSamples(cue, shot.frames);
    const buffer = ctx.createBuffer(1, pcm.length, 48000);
    buffer.getChannelData(0).set(pcm);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    node.start();
  }
  return (
    <div className="space-y-3 rounded-xl border border-white/10 p-3 text-sm">
      <details>
        <summary className="cursor-pointer text-amber-100">Opening & ending poses</summary>
        <p className="my-2 text-xs text-white/65">
          Describe a frozen pose on each side of the movement. Keep hands, wardrobe and direction
          consistent.
        </p>
        <label>
          Opening pose
          <textarea
            className={field}
            maxLength={180}
            placeholder="Gloved fingertips just short of the handle"
            value={shot.openingPose ?? ''}
            onChange={(e) => patch({ openingPose: e.target.value })}
          />
        </label>
        <label>
          Ending pose
          <textarea
            className={field}
            maxLength={180}
            placeholder="Right fist closed around the handle"
            value={shot.closingPose ?? ''}
            onChange={(e) => patch({ closingPose: e.target.value })}
          />
        </label>
      </details>
      <details>
        <summary className="cursor-pointer text-amber-100">
          Impact & sound {markers.length > 0 ? '· ' + markers.length + ' reference beats ' : ''}
          {shot.cue ? '· Frame ' + (cue.frame + 1) : ''}
        </summary>
        {markers.length > 0 && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-white/70">
              Set contact timing from your reference, scaled to this cut.
            </p>
            {markers.map((m) => (
              <button
                key={m.at}
                className="mr-2 rounded-lg border border-amber-100/25 px-2 py-2 text-xs text-amber-100"
                onClick={() =>
                  update({ frame: m.frame, delay: Math.min(cue.delay, shot.frames - 1 - m.frame) })
                }
              >
                {m.beat} · {m.at.toFixed(2)}s → frame {m.frame + 1}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 grid grid-cols-2 gap-3">
          <label>
            Impact
            <select
              className={field}
              value={cue.impact}
              onChange={(e) => update({ impact: e.target.value as Cue['impact'] })}
            >
              <option value="none">Off</option>
              <option value="ink">Ink flash</option>
              <option value="smear">Speed smear</option>
              <option value="flare">Ink + amber burst</option>
            </select>
          </label>
          <label>
            Sound
            <select
              className={field}
              value={cue.sound}
              onChange={(e) => update({ sound: e.target.value as Cue['sound'] })}
            >
              <option value="none">Original</option>
              <option value="drum">Drum</option>
              <option value="thunder">Thunder</option>
              <option value="strike">Metal strike</option>
              <option value="silence">Mute shot</option>
            </select>
          </label>
          <label className="col-span-2">
            Contact frame · {cue.frame + 1} / {shot.frames} · {(cue.frame / 24).toFixed(3)} s
            <input
              className="block w-full accent-amber-200"
              type="range"
              min={0}
              max={shot.frames - 1}
              value={cue.frame}
              onChange={(e) => update({ frame: +e.target.value })}
            />
          </label>
          {cue.sound !== 'none' && cue.sound !== 'silence' && (
            <>
              <label>
                Sound delay · {cue.delay} fr
                <input
                  className="block w-full"
                  type="range"
                  min={0}
                  max={8}
                  value={cue.delay}
                  onChange={(e) => update({ delay: +e.target.value })}
                />
              </label>
              <label>
                Volume · {cue.level}%
                <input
                  className="block w-full"
                  type="range"
                  min={0}
                  max={100}
                  value={cue.level}
                  onChange={(e) => update({ level: +e.target.value })}
                />
              </label>
              <button
                disabled={!valid}
                className="text-left text-amber-100"
                onClick={() => void play()}
              >
                Audition shot audio
              </button>
            </>
          )}
          {shot.cue && (
            <button className="text-left text-white/70" onClick={() => patch({ cue: undefined })}>
              Clear cue
            </button>
          )}
        </div>
        <p className="mt-2 text-xs text-white/60">
          Effects apply at export. Audition plays the added sound from the start of this shot. Ink
          effects include a single high-contrast frame.
        </p>
        {!valid && <p role="alert">Move the cue inside this shot.</p>}
      </details>
    </div>
  );
}
