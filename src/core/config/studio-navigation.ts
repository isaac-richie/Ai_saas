// Staged rollout. Keep existing URLs so old bookmarks and open projects work.
export const SIMPLE_STUDIO = process.env.NEXT_PUBLIC_SIMPLE_STUDIO === 'true';

export const CREATE_PATHS = {
  quick: '/dashboard/fast-video?mode=quick',
  film: '/dashboard/fast-video?mode=film',
  ads: '/dashboard/fast-video?mode=ads',
} as const;

export function studioSection(path: string) {
  if (path === '/settings' || path.startsWith('/settings/')) return 'Settings';
  const part = path.split('/')[2];
  if (!part) return 'Home';
  if (part === 'edit' || part === 'editor') return 'Edit';
  if (['gallery', 'exports', 'projects'].includes(part) && !path.split('/').includes('scenes')) return 'Library';
  if (part === 'settings') return 'Settings';
  if (['fast-video', 'reels', 'anime', 'music', 'voice', 'mimic', 'studio', 'sequences', 'projects'].includes(part)) return 'Create';
  return null;
}

export function requestedCreateTab(mode: string | null) {
  if (mode === 'quick') return 'builder';
  if (mode === 'ads') return 'ads';
  return null;
}

/** A deferred action from draft recovery must never overwrite a newer navigation. */
export function consumeCreateShortcut(href: string, requestedMode: string | null) {
  const tab = requestedCreateTab(requestedMode);
  if (!tab) return null;
  const url = new URL(href);
  if (url.searchParams.get('mode') !== requestedMode) return null;
  url.searchParams.delete('mode');
  return { tab, href: url.href } as const;
}

export type DownloadFilter = 'all' | 'completed' | 'active' | 'failed';

export function matchesDownload(status: string, filter: DownloadFilter) {
  if (filter === 'active') return status === 'preparing' || status === 'queued' || status === 'processing';
  return filter === 'all' || filter === status;
}
