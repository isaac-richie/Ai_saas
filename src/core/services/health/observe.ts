import { channel } from 'node:diagnostics_channel';
import { classify, target } from './metrics';
import { recordHealth } from './store';

// Observe the transport without intercepting requests or reading bodies or credentials.
type RequestInfo = { origin: string; path: string };
const starts = new WeakMap<RequestInfo, number>();
const shared = globalThis as typeof globalThis & { healthInstalled?: boolean; reportKieFailure?: (quota:boolean)=>void };
export function observeProviders() {
  if (shared.healthInstalled) return;
  shared.healthInstalled = true;
  shared.reportKieFailure = (quota) => recordHealth({provider:'Kie',operation:'Task result',outcome:quota?'quota':'unavailable',duration_ms:0});
  channel('undici:request:create').subscribe((event) => {
    try {
      const { request } = event as { request: RequestInfo };
      if (target(request.origin, request.path)) starts.set(request, Date.now());
    } catch {}
  });
  function finish(event: unknown) {
    try {
      const { request, response } = event as {
        request: RequestInfo;
        response?: { statusCode: number };
      };
      const start = starts.get(request);
      if (start === undefined) return;
      starts.delete(request);
      const info = target(request.origin, request.path);
      if (info)
        recordHealth({
          ...info,
          duration_ms: Math.max(0, Date.now() - start),
          outcome: classify(response?.statusCode ?? 0),
        });
    } catch {
      /* A diagnostic listener must never throw into the transport. */
    }
  }
  channel('undici:request:headers').subscribe(finish);
  channel('undici:request:error').subscribe(finish);
}
