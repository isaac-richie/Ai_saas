'use client';
import { useEffect, useRef, useState } from 'react';
import { brandProfile } from '@/core/actions/creative-memory';
import { brandFields, type Brand } from '@/core/services/visio/memory';
import type { Collaboration } from '@/core/services/visio/director';
import { useTimelineStore } from '@/interface/hooks/use-timeline-store';
import { reelDrivers } from './reel-steps';
import { filmDrivers } from './film-hooks';

type Snapshot = NonNullable<Collaboration['workspace']>;
export function snapshot(screen: Pick<Snapshot, 'area' | 'shots'>): Snapshot {
  const { area, shots } = screen;
  const reel = document.querySelector<HTMLElement>('[data-testid=reel-studio]');
  const film = document.querySelector<HTMLElement>('[data-film-room]');
  if (area === 'reel' && reel) {
    const state = reelDrivers.get(reel)?.jobState();
    if (state)
      return {
        area,
        shots: Number(reel.dataset.totalShots) || shots,
        picked: Number(reel.dataset.picked) || 1,
        stillsNeeded: state.stills,
        clipsNeeded: state.clips,
        estimatedUnits: state.portraits + state.stills + state.clipUnits,
      };
  }
  if (area === 'film' && film) {
    const driver = filmDrivers.get(film);
    if (driver)
      return {
        area,
        shots: driver.shots(),
        picked: driver.picked(),
        take: driver.takeFor(driver.picked())?.number,
      };
  }
  if (area === 'editor') {
    const { clips, selected_clip_id, playhead_ms } = useTimelineStore.getState();
    const videos = clips
      .filter((c) => c.clip_type === 'video')
      .sort((a, b) => a.start_ms - b.start_ms);
    const i = videos.findIndex((c) => c.id === selected_clip_id);
    return {
      area,
      shots: videos.length,
      captions: clips.filter((c) => c.clip_type === 'caption').length,
      playheadSeconds: Math.floor(playhead_ms / 1000),
      ...(i < 0
        ? {}
        : { picked: i + 1, selectedSeconds: (videos[i].end_ms - videos[i].start_ms) / 1000 }),
    };
  }
  return { area, shots };
}

const blank = { product: '', audience: '', palette: '', tone: '', avoid: '' };
const labels = {
  product: 'Brand or product',
  audience: 'Audience',
  palette: 'Colours',
  tone: 'Tone',
  avoid: 'Avoid',
};
export function CollaborationPanel({
  read,
  active,
  change,
  suggest,
}: {
  read: () => Snapshot;
  active: Collaboration;
  change: (value: Collaboration) => void;
  suggest?: () => void;
}) {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [draft, setDraft] = useState<Brand>(active.brand ?? blank);
  const [saved, setSaved] = useState<Brand | null>(active.brand ?? null);
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(!!active.brand);
  const [live, setLive] = useState(active.workspace);
  const watching = !!active.workspace;
  useEffect(() => {
    if (!watching) return;
    const id = setInterval(() => {
      const next = read();
      setLive((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    }, 500);
    return () => clearInterval(id);
  }, [watching, read]);
  async function update(value?: Brand | null) {
    setPending(true);
    try {
      const r = await brandProfile(value);
      if (!mounted.current) return;
      if ('error' in r) {
        setStatus(r.error);
        return;
      }
      setLoaded(true);
      setSaved(r.brand);
      setDraft(r.brand ?? blank);
      if (value !== undefined) change({ ...active, brand: r.brand ?? undefined });
      setStatus(
        value === undefined
          ? ''
          : value
            ? 'Saved and active for this discussion.'
            : 'Removed from memory. Past discussions are unchanged.'
      );
    } catch {
      setStatus("Couldn't reach your profile. Try again.");
    } finally {
      setPending(false);
    }
  }
  return (
    <details
      className="my-2 text-xs leading-5 text-white/80"
      onToggle={(e) => {
        if (e.currentTarget.open && !loaded && !pending) void update();
      }}
    >
      <summary className="cursor-pointer py-1">
        Director context{watching ? ' · Live' : ''}
        {active.brand ? ' · ' + active.brand.product : ''}
      </summary>
      <fieldset disabled={pending} className="space-y-2 py-2">
        <label className="flex gap-2">
          <input
            type="checkbox"
            checked={watching}
            onChange={(e) => {
              const workspace = e.target.checked ? read() : undefined;
              setLive(workspace);
              change({ ...active, workspace });
            }}
          />
          Follow my workspace
        </label>
        <p>
          Only studio, selection, timing, counts and estimated units travel with your next message.
          No background AI calls.
        </p>
        {watching && live && (
          <div className="rounded-lg bg-white/5 p-2">
            {[
              live.area,
              live.shots + ' shots',
              live.picked && 'Shot ' + live.picked,
              live.take && 'Take ' + live.take,
              live.playheadSeconds !== undefined && live.playheadSeconds + 's',
              live.captions !== undefined && live.captions + ' captions',
              live.estimatedUnits !== undefined &&
                '~' + live.estimatedUnits + ' units left to make',
            ]
              .filter(Boolean)
              .join(' · ')}
            <button
              type="button"
              className="text-gold-300 block py-1 disabled:opacity-50"
              disabled={!suggest}
              onClick={suggest}
            >
              Suggest next edit
            </button>
          </div>
        )}
        {saved && (
          <label className="flex gap-2">
            <input
              type="checkbox"
              checked={!!active.brand}
              onChange={(e) => change({ ...active, brand: e.target.checked ? saved : undefined })}
            />
            Use saved brand in Discuss
          </label>
        )}
        {loaded && (
          <details>
            <summary className="cursor-pointer">{saved ? 'Edit saved brand' : 'Add brand'}</summary>
            {brandFields.map((k) => (
              <label key={k} className="block">
                {labels[k]}
                <input
                  maxLength={120}
                  value={draft[k]}
                  onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                  className="mb-1 block w-full rounded bg-white/10 p-1"
                />
              </label>
            ))}
            <button className="text-gold-300 py-2" type="button" onClick={() => void update(draft)}>
              Save and use
            </button>
            {saved && (
              <button className="ml-4" type="button" onClick={() => void update(null)}>
                Forget brand
              </button>
            )}
          </details>
        )}
        {status && <p role="status">{status}</p>}
      </fieldset>
    </details>
  );
}
