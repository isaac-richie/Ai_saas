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
import ContinuityReview from './ContinuityReview';
import {
  continuityNotes,
  estimateTakes,
  modes,
  type Mode,
  resolutionFor,
  initialHighlights,
  clipCost,
  clipPlan,
  imageCost,
} from './production';
import { VideoModelPicker } from '@/interface/components/video-model/VideoModelPicker';
import { useVideoModel } from '@/interface/components/video-model/use-video-model';
import StoryPreview from './StoryPreview';
import { AnimeExport } from './AnimeExport';
import ShotVoice from './ShotVoice';
import { currentVoice, spokenLine } from '@/core/services/anime/line-voice';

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
  'min-h-11 rounded-xl border border-white/20 px-3 text-sm hover:border-gold-200 disabled:opacity-50';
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
  const clips = useRef<(HTMLVideoElement | null)[]>([]);
  const [warning, setWarning] = useState(false);
  const [starting, setStarting] = useState<number | null>(null);
  const lock = useRef(false);
  const ledger = 'anime.budget.v1.' + user;
  const preference = ledger + '.mode.' + storyKey(story);
  const [choice, setChoice] = useState<{ mode: Mode; high: number[] }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(preference) ?? 'null');
      if (
        saved &&
        modes.includes(saved.mode) &&
        Array.isArray(saved.high) &&
        saved.high.every(Number.isInteger)
      )
        return saved;
    } catch {}
    return { mode: 'Economy', high: initialHighlights(story) };
  });
  const { mode, high } = choice;
  const [model, setModel] = useVideoModel('anime');
  const plan = (i: number) => clipPlan(model, mode, high.includes(i));
  const usual = Boolean(plan(0).quality);
  function choose(next: Mode, selected = high) {
    const value = { mode: next, high: selected };
    setChoice(value);
    try {
      localStorage.setItem(preference, JSON.stringify(value));
    } catch {
      setWarning(true);
    }
  }
  const [limit, setLimit] = useState(() => {
    try {
      return localStorage.getItem(ledger + '.limit') ?? '';
    } catch {
      return '';
    }
  });
  const [spent, setSpent] = useState(() => {
    try {
      return Number(localStorage.getItem(ledger) ?? 0);
    } catch {
      return 0;
    }
  });
  const [autoReview, setAutoReview] = useState(false);
  const [reviewTarget, setReviewTarget] = useState('');
  const [corrections, setCorrections] = useState<Record<number, string>>({});
  function completed(i: number, previous: Take, next: Take) {
    const kind = previous.job?.kind;
    if (kind && !next.error && !next.job) {
      const url = next[kind];
      if (url && autoReview) setReviewTarget(i + '|' + url);
      setCorrections((old) => ({ ...old, [i]: '' }));
      if (previous.still) {
        try {
          localStorage.setItem(
            keys[i] + '.previous',
            JSON.stringify({ ...previous, job: undefined, error: undefined })
          );
        } catch {
          setWarning(true);
        }
      }
    }
    save(i, next);
  }
  function restoreTake(i: number) {
    if (pending || lock.current) return;
    try {
      const previous = takeSchema.parse(
        JSON.parse(localStorage.getItem(keys[i] + '.previous') ?? 'null')
      );
      if (previous.job || !previous.still) throw Error();
      localStorage.setItem(keys[i] + '.previous', JSON.stringify(takes[i]));
      save(i, { ...previous, approved: false });
      setNotice('Restored shot ' + (i + 1) + '. Check references and approve it again.');
    } catch {
      setNotice('No previous take saved for this shot.');
    }
  }
  const [notice, setNotice] = useState('');
  const pending = starting !== null || takes.some((t) => !!t.job);

  function save(i: number, t: Take) {
    try {
      localStorage.setItem(keys[i], JSON.stringify(t));
    } catch {
      setWarning(true);
    }
    setTakes((prev) => prev.map((old, j) => (i === j ? t : old)));
  }
  async function start(i: number, kind: 'still' | 'end' | 'clip', keepEnd = false) {
    const t = takes[i],
      s = shots[i];
    const anchors = shotAnchors(story, takes, i);
    if (
      lock.current ||
      pending ||
      t.job ||
      s.blocked ||
      anchors.blocked ||
      (kind !== 'still' && (!t.stillApproved || !t.still || referenceChanged(t, anchors.urls))) ||
      (kind === 'clip' && t.end && !t.endApproved)
    )
      return;
    const made = plan(i);
    const { resolution } = made;
    const cost = kind === 'clip' ? made.cost : imageCost;
    const action =
      kind === 'clip'
        ? 'Animate five seconds with ' + made.label + (resolution ? ' at ' + resolution : '')
        : kind === 'still'
          ? 'Draw opening'
          : 'Draw ending';
    if (
      kind === 'clip' &&
      i > 0 &&
      (!takes[i - 1].approved || refs[i - 1].changed || refs[i - 1].blocked)
    )
      return setNotice('Approve the previous clip first to catch continuity problems early.');
    try {
      const used = Number(localStorage.getItem(ledger) ?? 0);
      const cap = localStorage.getItem(ledger + '.limit') ?? '';
      if (!Number.isSafeInteger(used) || used < 0) throw Error();
      if (cap && !(used + cost <= Number(cap)))
        return setNotice(
          'This request exceeds your browser budget. Review the limit before continuing.'
        );
      if (
        !window.confirm(
          action +
            ' for shot ' +
            (i + 1) +
            '? Estimated ' +
            cost +
            ' Kie credits. Total requested here will be ' +
            (used + cost) +
            '.' +
            (t.clip || (t.still && kind === 'still') || (t.end && kind === 'end')
              ? kind === 'clip'
                ? ' Success replaces the animation.'
                : ' Success clears the old animation for this shot. Reapprove the drawings before animating again.'
              : '') +
            (kind === 'clip' && !t.end ? ' No ending is locked. The final pose can drift.' : '')
        )
      )
        return;
      if (
        Number(localStorage.getItem(ledger) ?? 0) !== used ||
        (localStorage.getItem(ledger + '.limit') ?? '') !== cap
      )
        return setNotice('Budget changed in another tab. Refresh before spending.');
      localStorage.setItem(ledger, String(used + cost));
      setSpent(used + cost);
      setNotice('');
    } catch {
      return setNotice('Browser storage unavailable. Generation paused to protect your budget.');
    }
    setReviewTarget('');
    lock.current = true;
    setStarting(i);
    try {
      if (kind !== 'clip') {
        const r = await startQuickImage({
          prompt: [
            kind === 'end' ? s.endPrompt : s.prompt,
            corrections[i]?.trim() && 'Continuity correction: ' + corrections[i].trim(),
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
        save(i, {
          ...t,
          error: undefined,
          job: {
            kind,
            keepEnd: keepEnd && !referenceChanged(t, anchors.urls),
            anchors: anchors.urls,
            ...r.data,
          },
        });
      } else {
        const motion = takeMotion(story, i, s, !!t.end, rhythm);
        const r = await generateFastVideo({
          request_type: 'fast_video',
          prompt_inputs: {
            text_subject:
              (corrections[i]?.trim()
                ? 'Continuity correction: ' + corrections[i].trim() + '\n'
                : '') +
              motion +
              '\nMaintain these cast and prop designs unless changed by the scripted action. ' +
              continuityNotes(story, i).slice(0, Math.max(0, 1850 - motion.length)),
            end_reference_image: t.end,
            aspect_ratio: story.aspectRatio ?? '9:16',
            reference_image: t.still,
            variation_setting: 'balanced',
          },
          settings: {
            model: made.model,
            ...(made.quality ? { kling_resolution: made.quality } : {}),
            duration_seconds: 5,
            batch_key: 'reel-anime-' + storyKey(story),
          },
        });
        if (!r.data) return save(i, { ...t, error: r.error || 'Could not start animation.' });
        const d = r.data as { url?: string; taskId?: string };
        const job: Take['job'] = { kind, taskId: d.taskId ?? '', resolution, mouthed: s.mouthed };
        if (d.url) completed(i, { ...t, job }, finish({ ...t, job }, kind, d.url));
        else if (d.taskId) save(i, { ...t, error: undefined, job });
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
  const output = refs.some((r) => r.blocked || r.changed) ? null : exportProps(story, takes, mine);
  const unvoiced = shots.flatMap((_, i) =>
    takes[i].mouthed && !currentVoice(spokenLine(story, i, mine), takes[i].voice) ? [i + 1] : []
  );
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
        <label className="block text-sm text-white/80">
          <input
            type="checkbox"
            checked={autoReview}
            disabled={pending}
            onChange={(e) => setAutoReview(e.target.checked)}
          />{' '}
          Automatically check new artwork and clips
          <span className="block text-xs text-white/60">
            This session only. Sends samples and references to OpenAI for face, costume and pose
            checks. API charges may apply. You approve every repair.
          </span>
        </label>
        <fieldset disabled={pending} className="min-w-0 space-y-2">
          <legend className="text-sm font-semibold">New takes · {plan(0).label}</legend>
          <VideoModelPicker
            value={model}
            onChange={setModel}
            needs={{ seconds: 5, exactFrame: true }}
            disabled={pending}
            autoNote="Kling 4.5 Preview, at the quality you choose"
          />
          {usual && (
            <div className="grid grid-cols-3 gap-1">
              {modes.map((m) => (
                <button
                  type="button"
                  key={m}
                  aria-pressed={mode === m}
                  onClick={() => choose(m)}
                  className={
                    'min-w-0 rounded-xl border py-2 text-xs ' +
                    (mode === m
                      ? 'border-gold-200 bg-gold-200/10 text-gold-100'
                      : 'border-white/15 text-white/75')
                  }
                >
                  <span className="block font-semibold">{m}</span>
                  {m === 'Balanced' ? 'Mixed' : resolutionFor(m, false)}
                  <span className="mt-1 block tabular-nums">
                    ~{estimateTakes(takes, m, high)} cr
                  </span>
                </button>
              ))}
            </div>
          )}
          {!usual && (
            <p className="text-xs text-white/75">
              ~{estimateTakes(takes, mode, high, model)} credits to finish with {plan(0).label}.
              {plan(0).priced ? '' : ' Kie does not list its price, so this is a high guess.'}
            </p>
          )}
          <p className="text-xs text-white/75">
            Estimated Kie credits for missing openings and clips. Each take bills five seconds even
            when trimmed. Changing this keeps existing clips.
          </p>
          {usual && mode === 'Balanced' && (
            <div className="flex flex-wrap gap-1">
              <p className="w-full text-xs">Select shots for 1080p. Others use 480p.</p>
              {shots.map((_, i) => (
                <button
                  type="button"
                  key={i}
                  aria-pressed={high.includes(i)}
                  className={
                    'min-h-11 rounded-lg border px-3 text-xs ' +
                    (high.includes(i) ? 'border-gold-200 text-gold-100' : 'border-white/15')
                  }
                  onClick={() =>
                    choose(mode, high.includes(i) ? high.filter((n) => n !== i) : [...high, i])
                  }
                >
                  Shot {i + 1} · {resolutionFor(mode, high.includes(i))}
                </button>
              ))}
            </div>
          )}
        </fieldset>
        <details className="rounded-xl border border-white/15 p-3 text-sm">
          <summary className="text-gold-100 cursor-pointer">
            Budget · ~{estimateTakes(takes, mode, high, model)} Kie credits to finish
          </summary>
          <p className="my-2">
            Estimate per request · {imageCost} per drawing,{' '}
            {usual
              ? clipCost['480p'] + ' at 480p or ' + clipCost['1080p'] + ' at 1080p'
              : plan(0).cost + ' per clip'}
            . Excludes optional endings, retries and cast. Reuse matching endings for free.
          </p>
          <label>
            Shot budget across stories in this browser
            <input
              type="number"
              min="0"
              placeholder="No limit"
              className="w-full rounded bg-black/40 p-2"
              value={limit}
              onChange={(e) => {
                try {
                  localStorage.setItem(ledger + '.limit', e.target.value);
                  setLimit(e.target.value);
                  setNotice('');
                } catch {
                  setNotice('Could not save limit.');
                }
              }}
            />
          </label>
          <p>
            Requested here · {spent} estimated credits. Includes failed attempts. This is a local
            safeguard only. Other devices and browsers have separate totals. Increase the limit to
            allow more requests.
          </p>
        </details>
        {notice && (
          <p role="alert" className="text-gold-200">
            {notice}
          </p>
        )}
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
          const made = plan(i);
          const { blocked, changed, urls } = refs[i];
          const line = spokenLine(story, i, mine);
          return (
            <article
              key={s.key}
              className="bg-ground-1 flex flex-wrap items-start gap-3 rounded-2xl border border-white/10 p-4"
            >
              <button
                className="text-gold-100 flex w-full items-center gap-3 text-left text-sm hover:text-white"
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
                  Shot {i + 1} · {s.seconds}s{' '}
                  {t.clip && t.resolution ? ' · Saved ' + t.resolution : ''}
                </span>
                <span className="text-xs text-white/70">
                  {t.approved && !t.job && !blocked && !changed ? 'Approved' : 'Preview ↗'}
                </span>
              </button>
              {t.clip && (
                <video
                  ref={(el) => {
                    clips.current[i] = el;
                  }}
                  className="max-h-52 w-full rounded-xl"
                  src={t.clip}
                  playsInline
                  controls
                />
              )}
              <div className="w-full min-w-0 space-y-3 text-sm leading-relaxed text-white/80">
                <p>{story.shots[i].action}</p>
                <details>
                  <summary className="text-gold-100 cursor-pointer text-xs">
                    Cast, gear & choreography
                  </summary>
                  <p className="whitespace-pre-line">{continuityNotes(story, i)}</p>
                  <p>Start · {story.shots[i].openingPose || 'Check the opening drawing'}</p>
                  <p>Finish · {story.shots[i].closingPose || 'Check the ending drawing'}</p>
                </details>
                {blocked && <p className="text-gold-200">{blocked}</p>}
                {!blocked && changed && !t.job && (
                  <div className="space-y-2">
                    <p className="text-gold-200 text-sm">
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
                    <summary className="text-gold-100 cursor-pointer text-xs">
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
                {line && (
                  <ShotVoice
                    line={line}
                    shot={i}
                    seconds={s.seconds}
                    paired={!!t.end}
                    mouthed={t.clip ? !!t.mouthed : s.mouthed}
                    value={t.voice}
                    video={() => clips.current[i]}
                    onChange={(voice) => save(i, { ...takes[i], voice })}
                  />
                )}
                {t.error && (
                  <p role="alert" className="rounded-lg bg-rose-400/10 p-3 text-rose-200">
                    {/credits insufficient|insufficient credits|out of credits/i.test(t.error)
                      ? 'The generation service is out of credits. Your existing shots are saved in this browser. Try again after the service balance is restored.'
                      : t.error}
                  </p>
                )}
                {t.job ? (
                  <Pending take={t} save={(next) => completed(i, t, next)} />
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
                        <ContinuityReview
                          key={t.clip}
                          automatic={autoReview && reviewTarget === i + '|' + t.clip}
                          onCorrect={(issue) =>
                            setCorrections((old) => ({ ...old, [i]: issue.slice(0, 240) }))
                          }
                          clip={t.clip}
                          refs={[...s.refs, ...urls, t.still!, ...(t.end ? [t.end] : [])]}
                          frames={story.shots[i].frames}
                          paired={!!t.end}
                          hit={story.shots[i].cue?.frame}
                          notes={continuityNotes(story, i) + '\n' + story.shots[i].action}
                          accept={() => save(i, { ...t, approved: true, error: undefined })}
                        />
                      )}
                    {!blocked && !changed && t.still && !t.stillApproved && (
                      <ContinuityReview
                        key={'opening' + t.still}
                        drawing="opening"
                        automatic={autoReview && reviewTarget === i + '|' + t.still}
                        onCorrect={(issue) =>
                          setCorrections((old) => ({ ...old, [i]: issue.slice(0, 240) }))
                        }
                        clip={t.still}
                        refs={[...s.refs, ...urls]}
                        notes={
                          continuityNotes(story, i) +
                          '\nOpening pose: ' +
                          (story.shots[i].openingPose ?? '')
                        }
                        frames={story.shots[i].frames}
                        paired={false}
                        accept={() => save(i, { ...t, stillApproved: true })}
                      />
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
                          disabled={pending}
                          onClick={() =>
                            save(i, {
                              ...(t.voice ? { voice: t.voice } : {}),
                              still: takes[i - 1].end,
                              linkedFrom: takes[i - 1].end,
                              anchors: urls,
                            })
                          }
                        >
                          Use previous ending · free
                        </button>
                      )}
                    {t.still && (
                      <details className="w-full">
                        <summary className="text-gold-100 cursor-pointer">
                          Repair only this shot
                        </summary>
                        <label className="block">
                          Correction for the next request
                          <textarea
                            maxLength={240}
                            rows={2}
                            value={corrections[i] ?? ''}
                            onChange={(e) =>
                              setCorrections({ ...corrections, [i]: e.target.value })
                            }
                            placeholder="Keep the original collar and brass buttons."
                            className="mt-1 w-full rounded-lg bg-black/30 p-2"
                          />
                        </label>
                        <p className="mb-2 text-xs">
                          Changing a drawing clears this shot’s animation on success. Linked shots
                          may need review.
                        </p>
                        {!blocked && !changed && t.end && (
                          <button
                            className={button}
                            disabled={pending}
                            onClick={() => start(i, 'still', true)}
                          >
                            Redraw opening · keep ending · ~{imageCost} cr
                          </button>
                        )}
                        <button
                          className={button}
                          disabled={pending}
                          onClick={() => restoreTake(i)}
                        >
                          Restore previous take
                        </button>
                      </details>
                    )}
                    {!blocked && !changed && t.stillApproved && (!t.clip || t.end) && (
                      <button disabled={pending} className={button} onClick={() => start(i, 'end')}>
                        {t.end ? 'Redraw ending' : 'Draw ending'} · ~{imageCost} cr
                      </button>
                    )}
                    {!blocked && !changed && t.stillApproved && t.end && !t.endApproved && (
                      <ContinuityReview
                        key={'ending' + t.end}
                        drawing="ending"
                        automatic={autoReview && reviewTarget === i + '|' + t.end}
                        onCorrect={(issue) =>
                          setCorrections((old) => ({ ...old, [i]: issue.slice(0, 240) }))
                        }
                        clip={t.end}
                        refs={[...s.refs, ...urls, t.still!]}
                        notes={
                          continuityNotes(story, i) +
                          '\nEnding pose: ' +
                          (story.shots[i].closingPose ?? story.shots[i].action)
                        }
                        frames={story.shots[i].frames}
                        paired={false}
                        accept={() => save(i, { ...t, endApproved: true })}
                      />
                    )}
                    {!blocked && !changed && t.stillApproved && (!t.end || t.endApproved) && (
                      <button
                        disabled={pending}
                        className={button}
                        onClick={() => start(i, 'clip')}
                      >
                        {t.clip ? 'Retry animation' : 'Animate'} · {made.resolution ?? made.label} ·
                        ~{made.cost} cr
                      </button>
                    )}
                    <button
                      disabled={!!blocked || pending}
                      className={button}
                      onClick={() => start(i, 'still')}
                    >
                      {t.still ? 'Replace shot' : 'Draw still'} · ~{imageCost} cr
                    </button>
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {output && starting === null && (
        <div className="space-y-3 @3xl:col-span-2">
          {unvoiced.length > 0 && (
            <p role="status" className="text-gold-200 text-sm">
              {unvoiced.length > 1
                ? `Shots ${unvoiced.join(', ')} were`
                : `Shot ${unvoiced[0]} was`}{' '}
              filmed without speech and {unvoiced.length > 1 ? 'have' : 'has'} no voice yet. Add{' '}
              {unvoiced.length > 1 ? 'the voices' : 'the voice'} above, or export without.
            </p>
          )}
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
