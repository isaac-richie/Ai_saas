'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import {
  ArrowUpRight,
  Volume2,
  VolumeX,
  Menu,
  X,
} from '@/interface/components/ui/icons';
import { enabledVideoModels } from '@/core/config/kie-video-models';
import { AnimatedBrandMark } from '@/interface/components/branding/AnimatedBrandMark';

/** What people make here, shown rather than described. The two beta studios appear only where they are switched on. */
const MAKES = [
  { title: 'Films', picture: '/home/film.webp' },
  ...(process.env.NEXT_PUBLIC_MUSIC_VIDEO === 'true' ? [{ title: 'Music videos', picture: '/music/block.webp' }] : []),
  ...(process.env.NEXT_PUBLIC_ANIME_STUDIO === 'true' ? [{ title: 'Anime', picture: '/anime/shonen.webp' }] : []),
  { title: 'Reels', picture: '/reels/samples/travel-0.jpg' },
];

export function CinematicLanding({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const reducedChecked = useRef(false);
  // Set when the visitor pauses the film themselves, so we never fight them by restarting it.
  const userPaused = useRef(false);
  const video = useRef<HTMLVideoElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const destination = isAuthenticated ? '/dashboard/fast-video' : '/signup';
  const links = [
    ['#film', 'The film'],
    ['#craft', 'The craft'],
    ['#models', 'The tools'],
  ];

  useEffect(() => {
    if (!root.current || !('IntersectionObserver' in window)) return;
    const elements = root.current.querySelectorAll(
      '.cinema-section-heading, .cinema-features article, .cinema-editorial-copy, .cinema-invitation'
    );
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.remove('cinema-awaiting');
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12 }
    );
    elements.forEach((element) => {
      element.classList.add('cinema-reveal', 'cinema-awaiting');
      observer.observe(element);
    });
    return () => {
      observer.disconnect();
      elements.forEach((element) => element.classList.remove('cinema-awaiting'));
    };
  }, []);

  // Browsers pause muted autoplay when it is off screen or the tab is hidden, and some never
  // start it at all. Keep nudging it to play whenever it is visible, unless the visitor paused it.
  useEffect(() => {
    const film = video.current;
    if (!film || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let visible = false;
    const resume = () => {
      if (visible && film.paused && !userPaused.current && document.visibilityState === 'visible') {
        void film.play().catch(() => null);
      }
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting;
        resume();
      },
      { threshold: 0.25 }
    );
    observer.observe(film);
    film.addEventListener('canplay', resume);
    document.addEventListener('visibilitychange', resume);
    if (document.readyState === 'complete') resume();
    else window.addEventListener('load', resume, { once: true });
    return () => {
      observer.disconnect();
      film.removeEventListener('canplay', resume);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('load', resume);
    };
  }, []);

  async function toggleFilm() {
    if (!video.current) return;
    if (video.current.paused) {
      try {
        await video.current.play();
      } catch {
        setPlaying(false);
      }
    } else video.current.pause();
  }

  function toggleSound() {
    if (!video.current) return;
    video.current.muted = !video.current.muted;
    if (!video.current.muted && video.current.paused) void video.current.play().catch(() => null);
  }

  return (
    <MotionConfig reducedMotion="user">
      <div ref={root} className="cinema-site">
        <a className="cinema-skip" href="#cinema-content">
          Skip to content
        </a>
        <header className="cinema-nav cinema-wrap">
          <Link href="/" className="cinema-brand">
            <AnimatedBrandMark />
            <span>
              Visiowave
            </span>
          </Link>
          <nav aria-label="Main navigation" className="cinema-desktop-nav">
            {links.map(([href, title]) => (
              <a key={href} href={href}>
                {title}
              </a>
            ))}
          </nav>
          <Link href={destination} prefetch className="cinema-nav-cta">
            Enter the studio
            <ArrowUpRight size={16} />
          </Link>
          <button
            className="cinema-menu-toggle"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-expanded={menuOpen}
            aria-controls="cinema-mobile-nav"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          >
            {menuOpen ? <X /> : <Menu />}
          </button>
        </header>
        {menuOpen && (
          <nav id="cinema-mobile-nav" className="cinema-mobile-nav" aria-label="Mobile navigation">
            {links.map(([href, title]) => (
              <a key={href} href={href} onClick={() => setMenuOpen(false)}>
                {title}
                <ArrowUpRight size={18} />
              </a>
            ))}
            <Link href={destination}>
              Enter the studio
              <ArrowUpRight size={18} />
            </Link>
          </nav>
        )}
        <main id="cinema-content">
          <section className="cinema-hero cinema-wrap">
            <h1 className="cinema-title">
              Your imagination.
              <br />
              In motion.
            </h1>
            <div className="cinema-hero-bottom">
              <p>
                A cinematic AI studio for stories only you can tell.
                <br className="cinema-desktop-break" /> Direct the feeling. Shape the frame. Make
                your film.
              </p>
              <Link href={destination} prefetch className="cinema-button cinema-primary">
                Start creating
              </Link>
            </div>
          </section>
          <section
            id="film"
            className="cinema-reel cinema-wrap"
            aria-label="Visiowave film showcase"
          >
            <div className="cinema-reel-screen">
              <video
                ref={video}
                poster="/landing-poster.webp?v=20260912"
                preload="auto"
                // A backdrop, not a player: it starts on its own (browsers only allow that muted) and
                // has no native controls, so nothing sits over the headline. The sound button below is
                // the one control. Reduced-motion visitors start paused; a tap starts it.
                autoPlay
                muted
                playsInline
                loop
                disablePictureInPicture
                disableRemotePlayback
                controlsList="nodownload nofullscreen noremoteplayback"
                tabIndex={-1}
                onContextMenu={(event) => event.preventDefault()}
                onClick={() => { if (!playing) void toggleFilm() }}
                onVolumeChange={(event) => setMuted(event.currentTarget.muted)}
                onCanPlay={(event) => {
                  // Reduced-motion visitors get the poster; the film waits for them to press play.
                  if (!reducedChecked.current && window.matchMedia('(prefers-reduced-motion: reduce)').matches) event.currentTarget.pause();
                  reducedChecked.current = true;
                }}
                onPlay={() => {
                  userPaused.current = false;
                  setPlaying(true);
                }}
                onPause={(event) => {
                  // Only a pause the visitor asked for while the page is in view counts as theirs.
                  if (document.visibilityState === 'visible' && !event.currentTarget.ended) {
                    const rect = event.currentTarget.getBoundingClientRect();
                    if (rect.bottom > 0 && rect.top < window.innerHeight) userPaused.current = true;
                  }
                  setPlaying(false);
                }}
                onEnded={() => setPlaying(false)}
                aria-label="Visiowave cinematic showcase"
              >
                <source src="/landing-720.mp4?v=20261013" type="video/mp4" media="(max-width: 760px)" />
                <source src="/landing.mp4?v=20260912-audio" type="video/mp4" />
              </video>
              {!playing && (
                <div className="cinema-reel-caption">
                  <p>
                    Every frame starts
                    <br />
                    with a feeling.
                  </p>
                </div>
              )}
              <button
                className="cinema-play"
                onClick={toggleSound}
                aria-label={muted ? 'Turn the film sound on' : 'Mute the film'}
                aria-pressed={!muted}
              >
                {muted ? <VolumeX size={20} /> : <Volume2 size={20} />}
                <span>{muted ? 'Turn sound on' : 'Sound on'}</span>
              </button>
            </div>
          </section>
          <section id="craft" className="cinema-craft cinema-wrap">
            <div className="cinema-section-heading">
              <h2>
                You bring the vision.
                <br />
                We bring the possibilities.
              </h2>
              <p>
                Turn a simple idea into a carefully directed shot. Create in a workspace that works
                the way you think.
              </p>
            </div>
            <ul className="cinema-makes">
              {MAKES.map(({ title, picture }) => (
                <li key={title}>
                  <div>
                    <Image src={picture} alt="" fill sizes="(max-width: 760px) 50vw, 300px" />
                  </div>
                  <span>{title}</span>
                </li>
              ))}
            </ul>
            <div className="cinema-features">
              {[
                {
                  title: 'Direct every detail.',
                  body: 'Turn an idea into a detailed shot with help from your Assistant Director. Set the subject, lighting and camera movement.',
                },
                {
                  title: 'Shape every detail.',
                  body: 'Choose the lens, framing, style and motion. Start with a sentence or a reference image, then shape the shot your way.',
                },
                {
                  title: 'Room to find the right cut.',
                  body: 'Create variations, save your favourites and bring your shots together. Keep everything in one place.',
                },
              ].map(({ title, body }) => (
                <article key={title}>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </article>
              ))}
            </div>
          </section>
          <section className="cinema-editorial">
            <div className="cinema-editorial-image">
              <Image
                src="/studio-plate-2.webp"
                alt="Film crew shaping a scene with a camera crane and studio lighting"
                fill
                sizes="(max-width: 760px) 100vw, 55vw"
              />
            </div>
            <div className="cinema-editorial-copy">
              <h2>
                Less friction.
                <br />
                More instinct.
              </h2>
              <p>
                The magic is in your point of view. Quick video gives you a focused space to explore
                it, without getting lost in the setup.
              </p>
              <Link href={destination} className="cinema-text-link">
                Try Quick video
                <ArrowUpRight size={20} />
              </Link>
            </div>
          </section>
          <section id="models" className="cinema-models cinema-wrap">
            <div className="cinema-section-heading">
              <h2>
                The right model.
                <br />
                Your signature.
              </h2>
              <p>
                Leave it on Auto and we pick the right one for each shot, or choose the model yourself.
              </p>
            </div>
            <div className="cinema-model-list">
              {enabledVideoModels().map((model) => (
                <div className="cinema-model-row" key={model.id}>
                  <div>
                    <h3>{model.label}</h3>
                    <p className="cinema-model-type">{model.bestFor}</p>
                  </div>
                  <span className="cinema-model-type">Up to {model.maxSeconds} seconds</span>
                </div>
              ))}
            </div>
          </section>
          <section className="cinema-invitation cinema-wrap">
            <h2>
              Make something
              <br />
              worth feeling.
            </h2>
            <Link href={destination} prefetch className="cinema-button cinema-primary">
              Enter the studio
              <ArrowUpRight size={20} />
            </Link>
          </section>
        </main>
        <footer className="cinema-footer cinema-wrap">
          <div className="cinema-footer-top">
            <Link href="/" className="cinema-brand">
              <AnimatedBrandMark />
              <span>
                Visiowave
              </span>
            </Link>
            <p>
              Independent imagination.
              <br />
              Limitless frames.
            </p>
            <nav aria-label="Footer navigation">
              <a href="https://x.com/visiowavestudio" target="_blank" rel="noopener noreferrer" aria-label="Visiowave on X">
                X <ArrowUpRight size={13} />
              </a>
              <a href="https://www.tiktok.com/@visiowavestudios" target="_blank" rel="noopener noreferrer" aria-label="Visiowave on TikTok">
                TikTok <ArrowUpRight size={13} />
              </a>
              <a href="https://youtube.com/@visiowavestudios" target="_blank" rel="noopener noreferrer" aria-label="Visiowave on YouTube">
                YouTube <ArrowUpRight size={13} />
              </a>
              <a
                href="https://www.instagram.com/visiowavestudios"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Visiowave on Instagram"
              >
                Instagram
                <ArrowUpRight size={13} />
              </a>
            </nav>
          </div>
          <div className="cinema-footer-bottom">
            <span>© {new Date().getFullYear()} Visiowave Studios</span>
            <span>
              <Link href="/privacy">Privacy</Link> · <Link href="/terms">Terms</Link>
            </span>
            
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
