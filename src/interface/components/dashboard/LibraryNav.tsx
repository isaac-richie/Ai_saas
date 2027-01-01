import Link from 'next/link';
import { SIMPLE_STUDIO } from '@/core/config/studio-navigation';

const sections = [
  ['gallery', 'Videos'],
  ['projects', 'Projects'],
  ['exports', 'Downloads'],
] as const;

export function LibraryNav({ current, projectId }: {
  current: (typeof sections)[number][0];
  projectId?: string;
}) {
  if (!SIMPLE_STUDIO) return null;
  const filter = projectId ? '?' + new URLSearchParams({ projectId }) : '';
  return (
    <nav aria-label="Library" className="mb-5 flex flex-wrap gap-1 rounded-2xl bg-ground-1 p-1 sm:w-fit">
      {sections.map(([key, name]) => (
        <Link key={key} href={`/dashboard/${key}${key === 'projects' ? '' : filter}`}
          aria-current={current === key ? 'page' : undefined}
          className="flex min-h-11 flex-1 items-center justify-center rounded-xl px-2 text-sm font-medium text-quiet hover:text-ink-1 aria-[current=page]:bg-ground-2 aria-[current=page]:text-gold-200 sm:px-5">
          {name}
        </Link>
      ))}
    </nav>
  );
}
