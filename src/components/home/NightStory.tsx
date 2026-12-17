import { Link } from "react-router-dom";
import { ArrowRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getSnapRoute } from "@/content/snapshot";
import { fill, formatDate } from "@/content/template";
import { formatEur, receiptSeatPrice } from "@/content/prices";
import { NIGHT_GUIDE_PATH } from "@/content/catalog";
import { TIMETABLE_DISCLAIMER } from "@/seo/markdown";
import { STORY_PHOTOS, type StoryPhoto } from "./photos";
import {
  STORY_FACTS,
  STORY_NOTES,
  STORY_PARAGRAPHS,
  STORY_ROUTE_KEY,
  STORY_SOURCES,
  STORY_STAND,
  STORY_TIMETABLE_BASIS,
} from "./night-story";

const route = getSnapRoute(STORY_ROUTE_KEY);
if (!route) throw new Error(`Home night story: route ${STORY_ROUTE_KEY} is not in the snapshot`);
const ROUTE = route;

const t = (s: string) =>
  fill(s, { route: ROUTE, hubCode: ROUTE.hub.code, facts: STORY_FACTS, stand: STORY_STAND, where: "home night story" });

/**
 * "Wenn du nach Mitternacht landest": the night-arrival problem, told with one
 * real route (Hamburg Airport ↔ Kiel). Times are verified facts with Stand and
 * sources, prices come from the snapshot and src/lib/pricing.ts.
 */
export function NightStory() {
  const searchHref = `/suche?route=${ROUTE.id}&richtung=from_hub`;
  return (
    <section id="nachts" aria-labelledby="nachts-titel" className="scroll-mt-20 bg-night text-white">
      <div className="container py-16 md:py-24 lg:py-28">
        <h2 id="nachts-titel" className="[text-wrap:balance] max-w-2xl text-[2rem] font-bold leading-[1.1] md:text-5xl">
          Wenn du nach Mitternacht landest
        </h2>

        <StoryPhotos />

        <div className="mt-10 grid grid-cols-1 gap-10 md:mt-14 lg:grid-cols-12 lg:gap-14">
          <div className="space-y-5 text-[17px] leading-relaxed text-white/75 md:text-lg lg:col-span-7">
            {STORY_PARAGRAPHS.map((p, i) => (
              <p key={i} className={i === 0 || i === STORY_PARAGRAPHS.length - 1 ? "text-white" : undefined}>
                {t(p)}
              </p>
            ))}
            <div className="flex flex-col gap-3 pt-3 sm:flex-row sm:flex-wrap sm:items-center">
              {/* px-5 on phones: at 320px the lg padding (px-8) left too little room for the
                  label; whitespace-normal lets it wrap instead of overflowing with larger text */}
              <Button
                variant="accent"
                size="lg"
                className="h-auto min-h-13 w-full whitespace-normal px-5 text-center sm:w-auto sm:px-8"
                asChild
              >
                <Link to={searchHref}>
                  <Search /> Fahrten {ROUTE.hub.name} nach {ROUTE.city.name}
                </Link>
              </Button>
              <Link
                to={ROUTE.path}
                className="inline-flex min-h-[44px] items-center gap-1.5 self-start font-semibold text-white underline-offset-4 hover:underline sm:self-auto"
              >
                Alles zur Strecke {ROUTE.hub.name} ↔ {ROUTE.city.name} <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5">
            <PriceSplit />
          </div>
        </div>

        <SmallPrint />
      </div>
    </section>
  );
}

/** Three photos: side by side from md, a swipeable row on phones. */
function StoryPhotos() {
  return (
    <div className="-mx-5 mt-8 md:mx-0 md:mt-12">
      <ul
        aria-label="Fotos: nachts am Flughafen"
        className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain scroll-px-5 px-5 md:grid md:grid-cols-3 md:gap-5 md:overflow-visible md:px-0"
      >
        {STORY_PHOTOS.map((p) => (
          <li key={p.n} className="w-[76%] shrink-0 snap-start sm:w-[46%] md:w-auto">
            <StoryPicture photo={p} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function StoryPicture({ photo }: { photo: StoryPhoto }) {
  const sizes = "(min-width: 1200px) 370px, (min-width: 768px) 31vw, (min-width: 640px) 46vw, 76vw";
  return (
    <picture>
      <source type="image/avif" srcSet={photo.avif} sizes={sizes} />
      <source type="image/webp" srcSet={photo.webp} sizes={sizes} />
      <img
        src={photo.src}
        srcSet={photo.jpg}
        sizes={sizes}
        width={photo.width}
        height={photo.height}
        alt={photo.credit.alt}
        loading="lazy"
        decoding="async"
        className="aspect-[4/5] h-auto w-full rounded-2xl bg-night-soft object-cover"
      />
    </picture>
  );
}

/**
 * What one person pays on this route from the airport: alone (the Richtpreis)
 * vs. per person with 2, 3 or 4 seats at that fare, fee included. One series, direct labels, bars
 * anchored at the left.
 */
function PriceSplit() {
  const fixed = receiptSeatPrice(ROUTE.pricing, "from_hub", 4).richtpreisCents;
  const rows = [
    { label: "Allein im Taxi", cents: fixed, note: "ganzes Taxi", alone: true },
    ...[2, 3, 4].map((seats) => ({
      label: seats === 2 ? "Zu zweit" : seats === 3 ? "Zu dritt" : "Zu viert",
      cents: receiptSeatPrice(ROUTE.pricing, "from_hub", seats).expectedCents,
      note: "ca. pro Person",
      alone: false,
    })),
  ];
  return (
    <figure className="rounded-3xl border border-white/10 bg-white/[0.04] p-5 sm:p-7">
      <figcaption>
        <p className="font-display text-lg font-bold leading-snug">
          {ROUTE.hub.name} nach {ROUTE.city.name}
        </p>
        <p className="mt-1 text-sm text-white/60">{t("{distance_km} km, etwa {duration_min} Minuten mit dem Taxi")}</p>
      </figcaption>
      <ol className="mt-6 space-y-5">
        {rows.map((r) => (
          <li key={r.label}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] text-white/80">{r.label}</span>
              <span className="text-right">
                <span className="font-display text-xl font-bold">{formatEur(r.cents, r.alone ? "auto" : "always")}</span>
                <span className="ml-1.5 text-xs text-white/55">{r.note}</span>
              </span>
            </div>
            <div aria-hidden className="mt-2 h-2 w-full rounded-full bg-white/[0.07]">
              <div
                className={r.alone ? "h-2 rounded-full bg-white/35" : "h-2 rounded-full bg-accent"}
                style={{ width: `${Math.max(4, Math.round((r.cents / fixed) * 100))}%` }}
              />
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-6 border-t border-white/10 pt-4 text-sm leading-relaxed text-white/60">
        {t(
          "Pro Person mit {fee_percent} Servicegebühr, wenn das Taxi den Richtpreis kostet. Abgerechnet wird der Beleg. Wer die Fahrt anlegt, zahlt das Taxi, bekommt die Anteile der anderen und trägt seinen Platz wie alle anderen.",
        )}
      </p>
    </figure>
  );
}

function SmallPrint() {
  return (
    <div className="mt-12 border-t border-white/10 pt-6 text-xs leading-relaxed text-white/55 md:mt-16">
      <p>
        Stand {formatDate(STORY_STAND)}. {STORY_TIMETABLE_BASIS}. {STORY_NOTES.map(t).join(" ")}
      </p>
      <dl className="mt-4 grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
        {STORY_FACTS.map((f) => (
          <div key={f.id} className="flex flex-wrap gap-x-1.5">
            <dt>{f.label}:</dt>
            <dd className="text-white/80">
              {t(`{fact:${f.id}}`)}{" "}
              {f.sourceIds.map((id) => {
                const n = STORY_SOURCES.findIndex((s) => s.id === id) + 1;
                return (
                  <a key={id} href={`#nachts-quelle-${id}`} className="ml-0.5 underline underline-offset-2 hover:text-white">
                    [{n}]
                  </a>
                );
              })}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4">Quellen:</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5">
        {STORY_SOURCES.map((s) => (
          <li key={s.id} id={`nachts-quelle-${s.id}`}>
            <a href={s.url} rel="noopener" className="underline underline-offset-2 hover:text-white">
              {s.title}
            </a>
            , abgerufen am {formatDate(s.accessed)}
          </li>
        ))}
      </ol>
      <p className="mt-3">{TIMETABLE_DISCLAIMER}</p>
      <p className="mt-3">
        <Link
          to={NIGHT_GUIDE_PATH}
          className="inline-flex min-h-[44px] items-center font-semibold text-white/80 underline underline-offset-4 hover:text-white"
        >
          Letzte und erste Bahn an deutschen Flughäfen
        </Link>
      </p>
    </div>
  );
}
