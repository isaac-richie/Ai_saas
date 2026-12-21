'use client';
import { useEffectEvent, useEffect, useState, useRef } from 'react';
import { startQuickImage, pollQuickImage } from '@/core/actions/quick-image';
import { generateFastVideo, pollFastVideoStatus } from '@/core/actions/fast-video';
import type { Story } from '@/core/services/anime/story';
import type { Character } from '@/core/services/anime/characters';
import { createClient } from '@/infrastructure/supabase/client';
import { storyKey } from '@/core/services/anime/compile';
import {
  referenceChanged,
  shotAnchors,
  productionShots,
  exportProps,
  finish,
  takeSchema,
  type Take,
} from './production';
import StoryPreview from './StoryPreview';
import { AnimeExport } from './AnimeExport';

type Props = { story: Story; mine: Character[] };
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
function Production({ story, mine, user }: Props & { user: string }) {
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
  async function start(i: number, kind: 'still' | 'clip') {
    const t = takes[i],
      s = shots[i];
    const anchors = shotAnchors(story, takes, i);
    if (
      lock.current ||
      t.job ||
      (kind === 'still' ? s.blocked || anchors.blocked : !t.stillApproved || !t.still)
    )
      return;
    lock.current = true;
    setStarting(i);
    try {
      if (kind === 'still') {
        const r = await startQuickImage({
          prompt: [s.prompt, anchors.instruction].filter(Boolean).join('\n'),
          aspectRatio: story.aspectRatio ?? '9:16',
          references: [...s.refs, ...anchors.urls],
        });
        if ('error' in r) return save(i, { ...t, error: r.error });
        save(i, { ...t, error: undefined, job: { kind, anchors: anchors.urls, ...r.data } });
      } else {
        const r = await generateFastVideo({
          request_type: 'fast_video',
          prompt_inputs: {
            text_subject: s.motion,
            aspect_ratio: story.aspectRatio ?? '9:16',
            reference_image: t.still,
            variation_setting: 'balanced',
          },
          settings: { duration_seconds: 5, batch_key: 'reel-anime-' + storyKey(story) },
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
      changed: referenceChanged(takes[i], anchor.urls),
    };
  });
  const output = refs.some((r) => r.blocked || r.changed) ? null : exportProps(story, takes);
  return (
    <div className="space-y-5">
      <StoryPreview story={story} takes={takes} />
      <h2 className="text-xl">
        Shot review ·{' '}
        {
          takes.filter((t, i) => t.approved && !t.job && !refs[i].blocked && !refs[i].changed)
            .length
        }
        /{takes.length} approved
      </h2>
      <p className="text-sm text-white/70">
        Remaining first passes · {takes.filter((t) => !t.still && t.job?.kind !== 'still').length}{' '}
        images · {takes.filter((t) => !t.clip && t.job?.kind !== 'clip').length} video units. Each
        retry costs the same. Clips run 5 seconds and are trimmed for export. Progress stays in this
        browser. Image links may expire.
      </p>
      {warning && <p role="alert">Couldn’t save progress. Keep this tab open.</p>}
      {shots.map((s, i) => {
        const t = takes[i];
        const { blocked, changed, urls } = refs[i];
        return (
          <article
            key={s.key}
            className="flex flex-wrap gap-4 rounded-2xl border border-white/15 p-4"
          >
            {t.still && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                className="w-28 self-start rounded-xl"
                src={t.still}
                alt={'Shot ' + (i + 1) + ' opening'}
              />
            )}
            {t.clip && (
              <video className="w-40 self-start rounded-xl" src={t.clip} playsInline controls />
            )}
            <div className="min-w-48 flex-1 space-y-3">
              <h3 className="text-amber-100">
                Shot {i + 1} · {s.seconds}s{' '}
                {t.approved && !t.job && !blocked && !changed ? '· Approved' : ''}
              </h3>
              <p>{story.shots[i].action}</p>
              {blocked && <p className="text-amber-200">{blocked}</p>}
              {!blocked && changed && !t.job && (
                <div className="space-y-2">
                  <p className="text-sm text-amber-200">
                    Character reference changed. Compare face, outfit and proportions before keeping
                    this shot.
                  </p>
                  <div className="flex gap-2">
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
                    onClick={() => save(i, { ...t, anchors: urls, approved: false })}
                  >
                    Keep after review
                  </button>
                </div>
              )}
              {t.error && <p role="alert">{t.error}</p>}
              {t.job ? (
                <Pending take={t} save={(next) => save(i, next)} />
              ) : starting === i ? (
                'Starting…'
              ) : (
                <div className="flex flex-wrap gap-2">
                  {!blocked && !changed && t.clip && !t.approved && (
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
                  {!blocked && !changed && t.stillApproved && (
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
      {output && starting === null && (
        <AnimeExport {...output} words={story.shots.map((shot) => shot.words)} />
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
          job.kind === 'still' ? await pollQuickImage(job) : await pollFastVideoStatus(job.taskId);
        if (!active) return;
        if ('error' in r || !r.data)
          return setPaused(('error' in r && r.error) || 'Status unavailable.');
        const d = r.data as { status: string; url?: string; error?: string };
        if (d.status === 'completed' && d.url) complete(finish(take, job.kind, d.url));
        else if (d.status === 'failed')
          complete({ ...take, job: undefined, error: d.error || 'Generation failed. Try again.' });
        else if (Date.now() - started > (job.kind === 'still' ? 180000 : 600000))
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
    <p role="status">{job.kind === 'still' ? 'Drawing…' : 'Animating…'}</p>
  );
}
