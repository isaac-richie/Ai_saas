'use client';
import { useEffect, useRef, useState } from 'react';
import { reviewBatch, type Finding, type Check } from '../visio/auto-review';
import type { ShotRun } from './reel-flow';

export function useReviewQueue(runs: ShotRun[], durations: number[], ready: boolean) {
  const [order, setOrder] = useState<number[]>([]);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [message, setMessage] = useState('');
  const controller = useRef<AbortController | null>(null);
  const latest = useRef({ runs, durations });
  useEffect(() => {
    latest.current = { runs, durations };
  }, [runs, durations]);
  useEffect(() => {
    if (!order.length || !ready) return;
    const active = new AbortController();
    controller.current = active;
    // Defer until mount is confirmed so React's development probe never sends a request.
    const id = setTimeout(async () => {
      const { runs, durations } = latest.current;
      try {
        const checks = order.map((index): Check => {
          const url = runs[index]?.clip.url,
            still = runs[index]?.still.url;
          if (!url || !still) throw new Error();
          const previous = runs[index - 1]?.clip.url;
          return {
            index,
            url,
            still,
            seconds: durations[index],
            previous: previous ? { url: previous, seconds: durations[index - 1] } : undefined,
          };
        });
        await reviewBatch(checks, active.signal, (result) =>
          setFindings((old) => [...old, result])
        );
        if (!active.signal.aborted)
          setMessage('Review complete. Check the evidence before any redo.');
      } catch {
        if (!active.signal.aborted)
          setMessage('Review stopped early. Check unreviewed clips manually.');
      } finally {
        if (!active.signal.aborted) setOrder([]);
      }
    }, 0);
    return () => {
      clearTimeout(id);
      active.abort();
    };
  }, [ready, order]);
  function arm(next: number[]) {
    controller.current?.abort();
    setFindings([]);
    setOrder(next);
    setMessage('');
  }
  function stop() {
    controller.current?.abort();
    setOrder([]);
    setMessage('Review stopped. Requests already sent may still count.');
  }
  const results = findings.filter(
    (f) =>
      runs[f.index]?.clip.url === f.url &&
      durations[f.index] === f.seconds &&
      (!f.previous ||
        (runs[f.index - 1]?.clip.url === f.previous.url &&
          durations[f.index - 1] === f.previous.seconds))
  );
  return {
    arm,
    results,
    busy: !!order.length,
    notice: order.length ? (
      <p role="status">
        Visio ·{' '}
        {ready
          ? 'Reviewing ' + findings.length + ' of ' + order.length
          : 'Waiting for finished clips'}{' '}
        <button type="button" onClick={stop} className="text-gold-200 underline">
          Cancel review
        </button>
      </p>
    ) : message ? (
      <p role="status">{message}</p>
    ) : null,
  };
}
