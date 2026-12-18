import { spawn } from 'child_process';

/**
 * Runs ffmpeg for a render step with a hard stop and live progress (bug report, 9 Dec 2026: exports
 * were killed by the platform's 5-minute limit while a clip was still encoding, with no word why).
 *
 * - Never reads stdin (`-nostdin`), so it can't sit waiting on a prompt.
 * - Is killed at `deadline`; the caller gets FfmpegTimeoutError and can say so plainly.
 * - Reports how far it got (0–1 of `expectedSec`) at most every `progressEveryMs`.
 */
export class FfmpegTimeoutError extends Error {}
export class FfmpegFailedError extends Error {
  constructor(message: string, readonly stderrTail: string) { super(message); }
}

export interface FfmpegRunOptions {
  /** Absolute time (ms) by which the step must finish. */
  deadline?: number;
  /** Length of the output, to turn ffmpeg's out_time into a fraction. */
  expectedSec?: number;
  onProgress?: (fraction: number) => void | Promise<void>;
  progressEveryMs?: number;
}

export function parseProgressSeconds(chunk: string): number | null {
  // ffmpeg writes out_time_us and (despite the name, also microseconds) out_time_ms.
  const matches = [...chunk.matchAll(/^out_time_(?:us|ms)=(\d+)$/gm)];
  if (!matches.length) return null;
  return Number(matches[matches.length - 1][1]) / 1e6;
}

export function runFfmpeg(ffmpeg: string, args: string[], options: FfmpegRunOptions = {}): Promise<void> {
  const { deadline, expectedSec, onProgress, progressEveryMs = 3000 } = options;
  return new Promise((resolve, reject) => {
    const remaining = deadline === undefined ? Infinity : deadline - Date.now();
    if (remaining <= 0) { reject(new FfmpegTimeoutError('No time left for this step.')); return; }

    const child = spawn(ffmpeg, ['-nostdin', '-hide_banner', '-nostats', '-progress', 'pipe:1', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let timedOut = false;
    let lastReport = 0;
    let buffered = '';

    const timer = Number.isFinite(remaining)
      ? setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, remaining)
      : null;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (!onProgress || !expectedSec) return;
      buffered = (buffered + chunk).slice(-2000);
      const now = Date.now();
      if (now - lastReport < progressEveryMs) return;
      const seconds = parseProgressSeconds(buffered);
      if (seconds === null) return;
      lastReport = now;
      void Promise.resolve(onProgress(Math.max(0, Math.min(1, seconds / expectedSec)))).catch(() => {});
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });

    child.on('error', (error) => { if (timer) clearTimeout(timer); reject(error); });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (timedOut) { reject(new FfmpegTimeoutError('The step ran out of time.')); return; }
      if (code === 0) { resolve(); return; }
      const tail = stderr.trim().split('\n').slice(-6).join('\n');
      reject(new FfmpegFailedError(`ffmpeg exited with code ${code}`, tail));
    });
  });
}
