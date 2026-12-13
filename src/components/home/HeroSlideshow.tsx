import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Pause, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { HERO_SLIDES, PORTRAIT_MEDIA, type HeroSlide } from "./photos";

/** Time a slide stays fully visible before the next one fades in. */
const INTERVAL_MS = 7000;

/**
 * Hero background (tech-plan §6).
 *
 * - Slide 1 is a real <picture> in the prerendered HTML with
 *   fetchpriority="high": the LCP image, found by the preload scanner.
 * - Slides 2…6 are never in the server HTML. After window load and an idle
 *   callback, and only with prefers-reduced-motion: no-preference and without
 *   Save-Data, they are mounted one at a time (the next one while the current
 *   one shows) and crossfade every ~7 s with a very slow zoom.
 * - A visible pause/play button (WCAG 2.2.2) appears once anything moves.
 *   The show also pauses while the tab is hidden.
 *
 * Three parts share one state (HeroSlideshowProvider): HeroSlideshow draws
 * the photos and scrims behind the hero content; HeroSlideshowControls (the
 * pause button at the top right, inside the first screen, and the photo
 * credit) is rendered after the hero content, so keyboard and screen reader
 * users reach the search before them.
 *
 * Nothing here reads window/document during render, so server and hydration
 * renders are identical.
 */
interface SlideshowState {
  enabled: boolean;
  mountedCount: number;
  active: number;
  prev: number | null;
  paused: boolean;
  setPaused: (update: (p: boolean) => boolean) => void;
  markLoaded: (i: number) => void;
}

const SlideshowContext = createContext<SlideshowState | null>(null);

function useSlideshow(): SlideshowState {
  const ctx = useContext(SlideshowContext);
  if (!ctx) throw new Error("HeroSlideshow parts must be inside <HeroSlideshowProvider>");
  return ctx;
}

export function HeroSlideshowProvider({ children }: { children: ReactNode }) {
  const n = HERO_SLIDES.length;
  const [enabled, setEnabled] = useState(false);
  const [mountedCount, setMountedCount] = useState(1);
  const [loaded, setLoaded] = useState<boolean[]>(() => HERO_SLIDES.map((_, i) => i === 0));
  const [active, setActive] = useState(0);
  const [prev, setPrev] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [tabHidden, setTabHidden] = useState(false);
  const shownAt = useRef(0);

  // Start after load + idle, only when motion is welcome and data is not scarce.
  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!motion.matches || connection?.saveData) return;

    let cancelled = false;
    let idleHandle: number | undefined;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const start = () => {
      const run = () => {
        if (cancelled) return;
        shownAt.current = performance.now();
        setEnabled(true);
        setMountedCount((c) => Math.max(c, 2));
      };
      idleHandle = w.requestIdleCallback ? w.requestIdleCallback(run, { timeout: 3000 }) : window.setTimeout(run, 300);
    };
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });

    // Reduced motion switched on later: stop where we are.
    const onMotionChange = () => {
      if (!motion.matches) setPaused(true);
    };
    motion.addEventListener?.("change", onMotionChange);

    return () => {
      cancelled = true;
      window.removeEventListener("load", start);
      motion.removeEventListener?.("change", onMotionChange);
      if (idleHandle !== undefined) {
        if (w.cancelIdleCallback) w.cancelIdleCallback(idleHandle);
        window.clearTimeout(idleHandle);
      }
    };
  }, []);

  // Pause while the tab is in the background.
  useEffect(() => {
    if (!enabled) return;
    const onVisibility = () => setTabHidden(document.hidden);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [enabled]);

  // A slide gets its full time again after a pause.
  useEffect(() => {
    if (!paused && !tabHidden) shownAt.current = performance.now();
  }, [paused, tabHidden]);

  // Mount the next slide while the current one is showing.
  useEffect(() => {
    if (enabled) setMountedCount((c) => Math.max(c, Math.min(n, active + 2)));
  }, [enabled, active, n]);

  // Advance once the next slide has loaded and the current one had its time.
  useEffect(() => {
    if (!enabled || paused || tabHidden) return;
    const next = (active + 1) % n;
    if (!loaded[next]) return;
    const wait = Math.max(0, shownAt.current + INTERVAL_MS - performance.now());
    const id = window.setTimeout(() => {
      shownAt.current = performance.now();
      setPrev(active);
      setActive(next);
    }, wait);
    return () => window.clearTimeout(id);
  }, [enabled, paused, tabHidden, active, loaded, n]);

  const markLoaded = (i: number) =>
    setLoaded((l) => {
      if (l[i]) return l;
      const copy = [...l];
      copy[i] = true;
      return copy;
    });

  return (
    <SlideshowContext.Provider value={{ enabled, mountedCount, active, prev, paused, setPaused, markLoaded }}>
      {children}
    </SlideshowContext.Provider>
  );
}

/** Photos and scrims, absolutely positioned behind the hero content. */
export function HeroSlideshow({ className }: { className?: string }) {
  const { enabled, mountedCount, active, prev, paused, markLoaded } = useSlideshow();
  return (
    <div className={cn("absolute inset-0 overflow-hidden", paused && "hero-paused", className)}>
      {HERO_SLIDES.slice(0, mountedCount).map((slide, i) => {
        const isActive = i === active;
        const isPrev = i === prev;
        return (
          <div
            key={slide.n}
            aria-hidden={isActive ? undefined : true}
            className="hero-slide absolute inset-0"
            style={{ opacity: isActive || isPrev ? 1 : 0, zIndex: isActive ? 2 : isPrev ? 1 : 0 }}
          >
            <SlidePicture
              slide={slide}
              first={i === 0}
              animate={enabled && (isActive || isPrev)}
              onLoad={i === 0 ? undefined : () => markLoaded(i)}
            />
          </div>
        );
      })}

      {/* Dark scrims: white headline and the search card stay readable on every slide. */}
      <div
        aria-hidden
        className="absolute inset-0 z-[3] bg-gradient-to-b from-night/55 via-night/50 to-night/90 md:bg-gradient-to-r md:from-night/85 md:via-night/60 md:to-night/25"
      />
      <div aria-hidden className="absolute inset-x-0 bottom-0 z-[3] h-40 bg-gradient-to-t from-night/70 to-transparent" />
    </div>
  );
}

/**
 * Pause button (top right of the hero, visible on the first screen as soon as
 * anything moves) and the credit of the visible photo (bottom left). Render it
 * after the hero content. The button keeps one label, "Bildwechsel anhalten",
 * and reports its state with aria-pressed; only the icon changes.
 */
export function HeroSlideshowControls() {
  const { enabled, active, paused, setPaused } = useSlideshow();
  const current = HERO_SLIDES[active];
  return (
    <>
      {enabled && (
        <div className="container pointer-events-none absolute inset-x-0 top-0 z-[6] flex justify-end pt-3 md:pt-5">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            aria-pressed={paused}
            aria-label="Bildwechsel anhalten"
            title={paused ? "Bildwechsel fortsetzen" : "Bildwechsel anhalten"}
            className="pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/25 bg-night/40 text-white backdrop-blur-md transition-colors hover:bg-night/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {paused ? <Play className="h-4 w-4" aria-hidden /> : <Pause className="h-4 w-4" aria-hidden />}
          </button>
        </div>
      )}
      <div className="container pointer-events-none absolute inset-x-0 bottom-0 z-[6] flex items-end pb-[max(0.25rem,env(safe-area-inset-bottom))]">
        <Link
          to={`/bildnachweise#${current.credit.anchor}`}
          className="pointer-events-auto inline-flex min-h-[44px] min-w-0 items-center truncate text-[11px] text-white/60 underline-offset-2 transition-colors hover:text-white hover:underline"
        >
          Foto: {current.credit.short}
        </Link>
      </div>
    </>
  );
}

/** fetchpriority in lowercase: React 18 does not know the camelCase prop. */
const HIGH_PRIORITY = { fetchpriority: "high" } as Record<string, string>;

function SlidePicture({
  slide,
  first,
  animate,
  onLoad,
}: {
  slide: HeroSlide;
  first: boolean;
  animate: boolean;
  onLoad?: () => void;
}) {
  const style = { "--pos-l": slide.posL, "--pos-p": slide.posP } as CSSProperties;
  return (
    <picture>
      <source media={PORTRAIT_MEDIA} type="image/avif" srcSet={slide.portraitAvif} sizes="100vw" />
      <source media={PORTRAIT_MEDIA} type="image/webp" srcSet={slide.portraitWebp} sizes="100vw" />
      <source type="image/avif" srcSet={slide.avif} sizes="100vw" />
      <source type="image/webp" srcSet={slide.webp} sizes="100vw" />
      <img
        src={slide.src}
        srcSet={slide.jpg}
        sizes="100vw"
        width={slide.width}
        height={slide.height}
        alt={slide.credit.alt}
        decoding="async"
        loading="eager"
        {...(first ? HIGH_PRIORITY : {})}
        onLoad={onLoad}
        ref={(img) => {
          // Cached images can finish before React attaches onLoad.
          if (img && onLoad && img.complete && img.naturalWidth > 0) onLoad();
        }}
        className={cn("hero-img absolute inset-0 h-full w-full object-cover", animate && "hero-kenburns")}
        style={style}
      />
    </picture>
  );
}
