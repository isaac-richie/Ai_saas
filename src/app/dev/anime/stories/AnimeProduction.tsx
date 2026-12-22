'use client';
import { useEffectEvent, useEffect, useState, useRef } from 'react';
import { startQuickImage, pollQuickImage } from '@/core/actions/quick-image';
import { generateFastVideo, pollFastVideoStatus } from '@/core/actions/fast-video';
import type { Rhythm } from '@/core/services/anime/direction';
import type { Story } from '@/core/services/anime/story';
import type { Character } from '@/core/services/anime/characters';
import { createClient } from '@/infrastructure/supabase/client';
import { storyKey } from '@/core/services/anime/compile';
import {
  referenceChanged,
  shotAnchors,
  takeMotion,
  productionShots,
  exportProps,
  finish,
  takeSchema,
  type Take,
} from './production';
import StoryPreview from './StoryPreview';
import { AnimeExport } from './AnimeExport';

type Props = { rhythm?: Rhythm; story: Story; mine: Character[] };
export default function AnimeProduction(props: Props) {
  const [user, setUser] = useState<string | null>(null);
  useEffect(() => {
    const { data } = createClient().auth.onAuthStateChange((_, session) =>
      setUser(session?.user.id ?? '')
    );
    return () => data.subscription.unsubscribe();
  }, []);
  if (!user)
    return (
      <>
        <StoryPreview story={props.story} />
        <p className="text-center">
          {user === null ? 'Opening production…' : 'Sign in to generate shots.'}
        </p>
      </>
    );
  return <Production key={user} {...props} user={user} />;
}

const button =
  'min-h-11 rounded-xl border border-white/20 px-3 text-sm hover:border-amber-200 disabled:opacity-50';
function Production({ story, mine, user, rhythm }: Props & { user: string }) {
  const shots = productionShots(story, mine);
  const keys = shots.map((s) => 'anime.take.v1.' + user + '.' + s.key);
  const [takes, setTakes] = useState<Take[]>(() =>
    keys.map((key) => {
      try {
        return takeSchema.parse(JSON.parse(localStorage.getItem(key) ?? '{}'));
      } catch {
        return {};
      }
    })
  );
  const [jump, setJump] = useState<{ index: number }>();
  const preview = useRef<HTMLDivElement>(null);
  const [warning, setWarning] = useState(false);
  const [starting, setStarting] = useState<number | null>(null);
  const lock = useRef(false);
  function save(i: number, t: Take) {
    try {
      localStorage.setItem(keys[i], JSON.stringify(t));
    } catch {
      setWarning(true);
    }
    setTakes((prev) => prev.map((old, j) => (i === j ? t : old)));
  }
  async function start(i: number, kind: 'still' | 'end' | 'clip') {
    const t = takes[i],
      s = shots[i];
    const anchors = shotAnchors(story, takes, i);
    if (
      lock.current ||
      t.job ||
      s.blocked ||
      anchors.blocked ||
      (kind !== 'still' && (!t.stillApproved || !t.still || referenceChanged(t, anchors.urls))) ||
      (kind === 'clip' && t.end && !t.endApproved)
    )
      return;
    lock.current = true;
    setStarting(i);
    try {
      if (kind !== 'clip') {
        const r = await startQuickImage({
          prompt: [
            kind === 'end' ? s.endPrompt : s.prompt,
            kind === 'end'
              ? anchors.instruction.replace(
                  'Use the last',
                  'Before the final opening reference use the preceding'
                )
              : anchors.instruction,
          ]
            .filter(Boolean)
            .join('\n'),
          aspectRatio: story.aspectRatio ?? '9:16',
          references: [...s.refs, ...anchors.urls, ...(kind === 'end' ? [t.still!] : [])],
        });
        if ('error' in r) return save(i, { ...t, error: r.error });
        save(i, { ...t, error: undefined, job: { kind, anchors: anchors.urls, ...r.data } });
      } else {
        const r = await generateFastVideo({
          request_type: 'fast_video',
          prompt_inputs: {
            text_subject: takeMotion(story, i, s, !!t.end, rhythm),
            end_reference_image: t.end,
            aspect_ratio: story.aspectRatio ?? '9:16',
            reference_image: t.still,
            variation_setting: 'balanced',
          },
          settings: {
            model: 'kling-4.5-preview/image-to-video',
            duration_seconds: 5,
            batch_key: 'reel-anime-' + storyKey(story),
          },
        });
        if (!r.data) return save(i, { ...t, error: r.error || 'Could not start animation.' });
        const d = r.data as { url?: string; taskId?: string };
        if (d.url) save(i, finish(t, kind, d.url));
        else if (d.taskId) save(i, { ...t, error: undefined, job: { kind, taskId: d.taskId } });
        else save(i, { ...t, error: 'No video task returned. Check My videos before retrying.' });
      }
    } catch {
      save(i, { ...t, error: 'Connection lost. Check usage before retrying.' });
    } finally {
      lock.current = false;
      setStarting(null);
    }
  }
  const refs = shots.map((s, i) => {
    const anchor = shotAnchors(story, takes, i);
    return {
      ...anchor,
      blocked: s.blocked || anchor.blocked,
      changed:
        referenceChanged(takes[i], anchor.urls) ||
        !!(
          takes[i].linkedFrom &&
          (takes[i - 1]?.end !== takes[i].linkedFrom ||
            !takes[i - 1]?.endApproved ||
            takes[i - 1]?.job)
        ),
    };
  });
  const output = refs.some((r) => r.blocked || r.changed) ? null : exportProps(story, takes);
  return (
    <div className="grid min-w-0 items-start gap-5 @3xl:grid-cols-[minmax(0,1.45fr)_minmax(310px,1fr)]">
      <div ref={preview} className="min-w-0 scroll-mt-24 @3xl:sticky @3xl:top-20">
        <StoryPreview story={story} takes={takes} jump={jump} />
      </div>
      <div className="min-w-0 space-y-3">
        <h2 className="text-base font-semibold">
          Shot review ·{' '}
          {
            takes.filter((t, i) => t.approved && !t.job && !refs[i].blocked && !refs[i].changed)
              .length
          }
          /{takes.length} approved
        </h2>
        <p className="text-sm text-amber-100">New takes · Kling 4.5 Preview · 1080p</p>
        <details className="text-xs leading-relaxed text-white/65">
          <summary className="cursor-pointer">
            Remaining · {takes.filter((t) => !t.still && t.job?.kind !== 'still').length} images ·{' '}
            {takes.filter((t) => !t.clip && t.job?.kind !== 'clip').length} video units
          </summary>
          Each retry costs the same. Each take runs five seconds with generated audio. Paired frames
          fit the full motion to the cut. Other clips are trimmed. Progress stays in this browser.
          Image links may expire.
        </details>
        {warning && <p role="alert">Couldn’t save progress. Keep this tab open.</p>}
        {shots.map((s, i) => {
          const t = takes[i];
          const { blocked, changed, urls } = refs[i];
          return (
            <article
              key={s.key}
              className="flex flex-wrap items-start gap-3 rounded-2xl border border-white/10 bg-[#151517] p-4"
            >
              <button
                className="flex w-full items-center gap-3 text-left text-sm text-amber-100 hover:text-white"
                onClick={() => {
                  setJump({ index: i });
                  preview.current?.scrollIntoView({ block: 'nearest' });
                }}
              >
                {t.still && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    className="size-12 rounded-lg object-cover"
                    src={t.still}
                    alt={'Shot ' + (i + 1) + ' opening'}
                  />
                )}
                <span className="flex-1 font-semibold">
                  Shot {i + 1} · {s.seconds}s
                </span>
                <span className="text-xs text-white/70">
                  {t.approved && !t.job && !blocked && !changed ? 'Approved' : 'Preview ↗'}
                </span>
              </button>
              {t.clip && (
                <video className="max-h-52 w-full rounded-xl" src={t.clip} playsInline controls />
              )}
              <div className="w-full min-w-0 space-y-3 text-sm leading-relaxed text-white/80">
                <p>{story.shots[i].action}</p>
                {blocked && <p className="text-amber-200">{blocked}</p>}
                {!blocked && changed && !t.job && (
                  <div className="space-y-2">
                    <p className="text-sm text-amber-200">
                      Character reference changed. Compare face, outfit and proportions before
                      keeping this shot.
                    </p>
                    <div className="flex gap-2 overflow-x-auto">
                      {urls.map((url, n) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={url}
                          className="h-24 rounded-lg"
                          src={url}
                          alt={'Updated character reference ' + (n + 1)}
                        />
                      ))}
                    </div>
                    <button
                      className={button}
                      onClick={() =>
                        save(i, {
                          ...t,
                          linkedFrom: undefined,
                          anchors: urls,
                          stillApproved: false,
                          endApproved: false,
                          approved: false,
                        })
                      }
                    >
                      Keep after review
                    </button>
                  </div>
                )}
                {t.still && (
                  <details
                    open={!t.stillApproved || !!(t.end && !t.endApproved)}
                    className="rounded-lg bg-black/25 p-2"
                  >
                    <summary className="cursor-pointer text-xs text-amber-100">
                      Compare identity & poses
                    </summary>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      {[...s.refs, ...urls, t.still, ...(t.end ? [t.end] : [])].map((src, n) => (
                        <figure key={n}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={src}
                            className="w-full rounded object-contain"
                            alt={'Continuity check ' + (n + 1)}
                          />
                          <figcaption className="text-xs">
                            {n < s.refs.length + urls.length
                              ? 'Cast reference ' + (n + 1)
                              : n === s.refs.length + urls.length
                                ? 'Opening'
                                : 'Ending'}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                    <p className="mt-1 text-xs">
                      Check faces, clothing, prop state and screen direction before approval.
                    </p>
                  </details>
                )}
                {t.error && (
                  <p role="alert" className="rounded-lg bg-rose-400/10 p-3 text-rose-200">
                    {/credits insufficient|insufficient credits|out of credits/i.test(t.error)
                      ? 'The generation service is out of credits. Your existing shots are saved in this browser. Try again after the service balance is restored.'
                      : t.error}
                  </p>
                )}
                {t.job ? (
                  <Pending take={t} save={(next) => save(i, next)} />
                ) : starting === i ? (
                  'Starting…'
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {!blocked &&
                      !changed &&
                      t.stillApproved &&
                      (!t.end || t.endApproved) &&
                      t.clip &&
                      !t.approved && (
                        <button
                          className={button}
                          onClick={() => save(i, { ...t, approved: true, error: undefined })}
                        >
                          Approve clip
                        </button>
                      )}
                    {!blocked && !changed && t.still && !t.stillApproved && (
                      <button
                        className={button}
                        onClick={() => save(i, { ...t, stillApproved: true })}
                      >
                        Approve still
                      </button>
                    )}
                    {!blocked &&
                      !changed &&
                      !t.still &&
                      i > 0 &&
                      takes[i - 1].endApproved &&
                      takes[i - 1].end &&
                      !takes[i - 1].job &&
                      !refs[i - 1].changed &&
                      !refs[i - 1].blocked &&
                      story.shots[i - 1].place === story.shots[i].place && (
                        <button
                          className={button}
                          disabled={starting !== null}
                          onClick={() =>
                            save(i, {
                              still: takes[i - 1].end,
                              linkedFrom: takes[i - 1].end,
                              anchors: urls,
                            })
                          }
                        >
                          Use previous ending · free
                        </button>
                      )}
                    {!blocked && !changed && t.stillApproved && !t.clip && (
                      <button
                        disabled={starting !== null}
                        className={button}
                        onClick={() => start(i, 'end')}
                      >
                        {t.end ? 'Redraw ending' : 'Draw ending'} · 1 image
                      </button>
                    )}
                    {!blocked && !changed && t.stillApproved && t.end && !t.endApproved && (
                      <button
                        className={button}
                        onClick={() => save(i, { ...t, endApproved: true })}
                      >
                        Approve ending
                      </button>
                    )}
                    {!blocked && !changed && t.stillApproved && (!t.end || t.endApproved) && (
                      <button
                        disabled={starting !== null}
                        className={button}
                        onClick={() => start(i, 'clip')}
                      >
                        {t.clip ? 'Retry animation' : 'Animate'} · 1 video unit
                      </button>
                    )}
                    <button
                      disabled={!!blocked || starting !== null}
                      className={button}
                      onClick={() => start(i, 'still')}
                    >
                      {t.still ? 'Replace shot' : 'Draw still'} · 1 image
                    </button>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {output && starting === null && (
        <div className="@3xl:col-span-2">
          <AnimeExport {...output} words={story.shots.map((shot) => shot.words)} />
        </div>
      )}
    </div>
  );
}

function Pending({ take, save }: { take: Take; save: (t: Take) => void }) {
  const job = take.job!;
  const complete = useEffectEvent(save);
  const [paused, setPaused] = useState('');
  useEffect(() => {
    if (paused) return;
    let active = true;
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      try {
        const r =
          job.kind !== 'clip' ? await pollQuickImage(job) : await pollFastVideoStatus(job.taskId);
        if (!active) return;
        if ('error' in r || !r.data)
          return setPaused(('error' in r && r.error) || 'Status unavailable.');
        const d = r.data as { status: string; url?: string; error?: string };
        if (d.status === 'completed' && d.url) complete(finish(take, job.kind, d.url));
        else if (d.status === 'failed')
          complete({ ...take, job: undefined, error: d.error || 'Generation failed. Try again.' });
        else if (Date.now() - started > (job.kind !== 'clip' ? 180000 : 600000))
          setPaused('Still waiting. Resume checks without starting a new generation.');
        else timer = setTimeout(check, 4000);
      } catch {
        if (active) setPaused('Connection interrupted.');
      }
    }
    timer = setTimeout(check, 4000);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [job, paused, take]);
  return paused ? (
    <div>
      {paused}{' '}
      <button className={button} onClick={() => setPaused('')}>
        Resume checks
      </button>{' '}
      <button
        className={button}
        onClick={() =>
          save({ ...take, job: undefined, error: 'The previous request may still be billed.' })
        }
      >
        Stop tracking
      </button>
    </div>
  ) : (
    <p role="status">{job.kind !== 'clip' ? 'Drawing…' : 'Animating…'}</p>
  );
}
