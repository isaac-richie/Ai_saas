import type { Metadata } from 'next';
import { LATEST_KIT_PATH, STORY_BUILDER_GUIDE_VIDEO_URL, STORY_BUILDER_KIT, STORY_BUILDER_SUPPORT_EMAIL } from '@/core/config/story-builder';
import { InnerCircleShell } from '@/interface/components/landing/InnerCircleShell';

export const metadata: Metadata = { title: 'Story Builder install guide · Visiowave', robots: { index: false, follow: false } };

/** Only embeds from these hosts are shown, so a typo in the config can't frame another site. */
function embedUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.hostname.endsWith('youtube.com') && url.searchParams.get('v')) return `https://www.youtube-nocookie.com/embed/${url.searchParams.get('v')}`;
    if (url.hostname === 'youtu.be') return `https://www.youtube-nocookie.com/embed${url.pathname}`;
    if (url.hostname.endsWith('vimeo.com')) return `https://player.vimeo.com/video/${url.pathname.split('/').filter(Boolean).pop()}`;
    if (url.hostname.endsWith('loom.com')) return `https://www.loom.com/embed/${url.pathname.split('/').filter(Boolean).pop()}`;
    return null;
  } catch {
    return null;
  }
}

const STEPS = [
  { title: 'Claude: upload the ZIP as a skill', body: `Don't unzip it. In Settings, open Capabilities, turn on code execution, then under Skills choose Upload skill and pick ${STORY_BUILDER_KIT.fileName}. Claude chats can't make images, so you get image prompts to paste instead.` },
  { title: 'ChatGPT: upload START-HERE.md', body: 'Unzip the kit. Start a new chat, upload START-HERE.md and say: Read this entire file and start a new Visiowave Story Builder project.' },
  { title: 'Start your story', body: 'In a new chat, give it your idea, length, format and genre. It offers three story ideas, writes the script and locks one visual style.' },
  { title: 'Approve each reference', body: 'It makes one reference sheet at a time. Type Continue to approve and move on, or describe a change.' },
  { title: 'Get a prompt for every scene', body: 'Optional scene images, then a creative brief with a video prompt for each scene, ready for the video tool you use.' },
];

export default function StoryBuilderGuidePage() {
  const video = STORY_BUILDER_GUIDE_VIDEO_URL ? embedUrl(STORY_BUILDER_GUIDE_VIDEO_URL) : null;
  return (
    <InnerCircleShell eyebrow={`Story Builder v${STORY_BUILDER_KIT.version}`} title="Install guide" wide>
      {video ? (
        <div className="aspect-video overflow-hidden rounded-2xl border border-[var(--ic-line)] bg-black">
          <iframe src={video} title="How to install Story Builder" className="size-full" allow="fullscreen; picture-in-picture" loading="lazy" />
        </div>
      ) : null}
      <p className="rounded-xl border border-white/10 bg-white/[0.02] px-4 py-3 text-[14px]">
        The full step-by-step guide is being finalised. These are the basics.
      </p>
      <ol className="space-y-4">
        {STEPS.map((step, index) => (
          <li key={step.title} className="flex gap-4">
            <span className="grid size-8 shrink-0 place-items-center rounded-full border border-[var(--ic-line)] text-[13px] text-[var(--ic-gold)]">{index + 1}</span>
            <span>
              <span className="block font-medium text-[var(--ic-paper)]">{step.title}</span>
              <span className="mt-1 block">{step.body}</span>
            </span>
          </li>
        ))}
      </ol>
      <p>The kit is a free starter. It does not make video by itself and it is not beta access.</p>
      {STORY_BUILDER_SUPPORT_EMAIL ? (
        <p>Stuck? Email <a href={`mailto:${STORY_BUILDER_SUPPORT_EMAIL}`} className="text-[var(--ic-gold-soft)] underline underline-offset-4">{STORY_BUILDER_SUPPORT_EMAIL}</a>.</p>
      ) : null}

      <h2 className="pt-4 text-[18px] font-medium text-[var(--ic-paper)]">Versions</h2>
      <ul className="space-y-3">
        {STORY_BUILDER_KIT.changelog.map((entry) => (
          <li key={entry.version}>
            <span className="font-medium text-[var(--ic-paper)]">v{entry.version}</span>{' '}
            <span className="text-white/50">· {entry.date}{entry.version === STORY_BUILDER_KIT.version ? ' · latest' : ''}</span>
            <span className="mt-1 block">{entry.notes}</span>
          </li>
        ))}
        {STORY_BUILDER_KIT.superseded.map((entry) => (
          <li key={entry.version} className="text-white/50">v{entry.version} · {entry.date} · superseded by v{STORY_BUILDER_KIT.version}</li>
        ))}
      </ul>
      {/* A plain link: it's an API route that answers with the file or with the sign-up form. */}
      <p>
        <a href={LATEST_KIT_PATH} className="text-[var(--ic-gold-soft)] underline underline-offset-4">Get the latest version</a>
        <span className="mt-1 block text-[13px] text-white/50">Signed up in this browser? The download starts straight away. If not, register first and it starts after.</span>
      </p>
    </InnerCircleShell>
  );
}
