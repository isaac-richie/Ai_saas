import { syncDirector } from '@/core/actions/visio-sync';
import type { DirectorChange, DirectorCloud } from '@/core/services/visio/sync';

// Preserve click order, including a quick Remember followed by Forget.
let tail: Promise<DirectorCloud | null> = Promise.resolve(null);
export function sync(user?: string, patch?: DirectorChange) {
  if (!user || user === 'visio-demo') return Promise.resolve(null);
  tail = tail.then(() => syncDirector(user, patch)).catch(() => null);
  return tail;
}
