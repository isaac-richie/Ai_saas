'use client';
import { useEffect, useState } from 'react';
import { assembleAnimeExport } from '@/core/actions/anime-export';
import { getExportDownloadLink, getLatestRenderJob } from '@/core/actions/timeline';

import { animeExportTiming, animeResolutions } from '@/core/services/anime/export';

type Props = {
  direction?: { paired: boolean; cue?: import('@/core/services/anime/direction').Cue }[];
  words: string[];
  voices?: { shot: number; name: string; path: string; seconds: number; start: number; own: boolean }[];
  urls: string[];
  durationsMs: number[];
  title: string;
  aspectRatio?: '16:9' | '9:16';
};
type Edit = { projectId: string; timelineId: string; jobId?: string };
const endpoint = '/api/timeline/render';
const button = 'rounded-xl bg-amber-200 px-4 py-3 font-semibold text-black disabled:opacity-60';

export function AnimeExport(props: Props) {
  const timing = animeExportTiming(props.durationsMs);
  if (
    !timing ||
    props.words.length !== props.urls.length ||
    props.urls.length !== props.durationsMs.length
  )
    return (
      <p role="alert">
        Check that each shot has a clip and caption entry and the film totals 15, 30, 45 or 60
        seconds.
      </p>
    );
  const identity = JSON.stringify(props);
  return <ExportPanel key={identity} {...props} identity={identity} seconds={timing.seconds} />;
}

function ExportPanel({
  identity,
  seconds,
  ...props
}: Props & { identity: string; seconds: number }) {
  const aspectRatio = props.aspectRatio ?? '9:16';
  const [hd, upscale] = animeResolutions[aspectRatio];
  const [resolution, setResolution] = useState<string>(hd);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Edit>();
  const [output, setOutput] = useState('');
  const [error, setError] = useState('');
  const [stage, setStage] = useState('');
  const key = 'anime.export.v1:' + resolution + identity;
  function remember(next: Edit) {
    setEdit(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Private browsing may disable storage. */
    }
  }
  useEffect(() => {
    setError('');
    setOutput('');
    setStage('');
    try {
      setEdit(JSON.parse(sessionStorage.getItem(key) || 'null') ?? undefined);
    } catch {
      setEdit(undefined);
    }
  }, [key]);

  useEffect(() => {
    if (!edit?.jobId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll(current: Edit) {
      try {
        const response = await fetch(endpoint + '?job_id=' + encodeURIComponent(current.jobId!), {
          cache: 'no-store',
          signal: AbortSignal.timeout(20000),
        });
        const job = await response.json();
        if (stopped) return;
        if (!response.ok) throw new Error();
        if (job.status === 'completed' && job.output_url) {
          setOutput(job.output_url);
          setStage('Ready to download');
          return;
        }
        if (job.status === 'failed' || job.status === 'completed') {
          setError(job.error_message || 'Export failed. Try again or open the saved edit.');
          setStage('');
          setEdit({ ...current, jobId: undefined });
          try {
            sessionStorage.removeItem(key);
            sessionStorage.setItem(key, JSON.stringify({ ...current, jobId: undefined }));
          } catch {}
          return;
        }
        setStage((job.stage || 'Rendering') + ' · ' + (job.progress ?? 0) + '%');
        timer = setTimeout(() => void poll(current), 2500);
      } catch {
        if (!stopped) {
          setStage('');
          setError('Could not check the export. Reconnect and check again.');
        }
      }
    }
    void poll(edit);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [edit, key]);

  async function start() {
    setBusy(true);
    setError('');
    try {
      if (edit?.jobId) {
        setEdit({ ...edit });
        return;
      }
      const saved = edit ?? (await assembleAnimeExport({ ...props, resolution }));
      if ('error' in saved) {
        setError(saved.error);
        return;
      }
      remember(saved);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timeline_id: saved.timelineId }),
        signal: AbortSignal.timeout(30000),
      });
      const result = await response.json();
      if (response.ok && result.job_id) {
        remember({ ...saved, jobId: result.job_id });
        return;
      }
      if (response.status === 409) {
        const { job } = await getLatestRenderJob(saved.timelineId);
        if (job && ['queued', 'rendering'].includes(job.status)) {
          remember({ ...saved, jobId: job.id });
          return;
        }
      }
      setError(result.error || 'Could not start the export.');
    } catch {
      setError('Connection interrupted. Try again or check your saved projects.');
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    setError('');
    try {
      const link = await getExportDownloadLink(output, props.title);
      if (link.url) window.location.assign(link.url);
      else setError(link.error || 'Try downloading again.');
    } catch {
      setError('Download interrupted. Try downloading again.');
    } finally {
      setBusy(false);
    }
  }
  const running = !!edit?.jobId && !output && !error;
  return (
    <section className="space-y-3 rounded-2xl border border-white/15 p-4 text-white">
      <h3 className="font-semibold">
        Export film · {seconds}s · {aspectRatio}
      </h3>
      <div className="flex flex-wrap items-center gap-3">
        <select
          aria-label="Export resolution"
          className="rounded-xl bg-zinc-900 p-3"
          disabled={busy || running}
          value={resolution}
          onChange={(e) => setResolution(e.target.value)}
        >
          <option value={hd}>HD 1080p · {hd.replace('x', ' × ')}</option>
          <option value={upscale}>4K upscale · {upscale.replace('x', ' × ')}</option>
        </select>
        <button
          type="button"
          className={button}
          disabled={busy || running}
          onClick={output ? download : start}
        >
          {busy
            ? 'Please wait…'
            : output
              ? 'Download MP4'
              : running
                ? 'Exporting…'
                : edit?.jobId
                  ? 'Check status'
                  : error
                    ? 'Retry export'
                    : 'Export MP4'}
        </button>
        {edit && (
          <a
            className="underline"
            href={'/dashboard/editor?project=' + encodeURIComponent(edit.projectId)}
          >
            Open in Editor
          </a>
        )}
      </div>
      {resolution === upscale && (
        <p className="text-sm text-white/70">
          4K takes longer. Each resolution creates a separate edit.
        </p>
      )}
      <p role="status">{stage}</p>
      {error && (
        <p role="alert" className="text-amber-200">
          {error}
        </p>
      )}
    </section>
  );
}
