import { getCatalogEntry } from "@/content/catalog";
import { allAirportContent, allRouteContent } from "@/content/registry";
import type { ImageCredit } from "@/content/types";
import { ALL_CREDITS, HERO_SLIDES, STORY_PHOTOS, type PhotoCredit } from "@/components/home/photos";
import { PageHeader, Section, SeoPage } from "./parts";

/** Credits declared in airport and route content files (not yet shown on the home page). */
function contentCredits(): ImageCredit[] {
  const known = new Set(ALL_CREDITS.map((c) => c.id));
  const byId = new Map<string, ImageCredit>();
  for (const c of [...allAirportContent(), ...allRouteContent()]) {
    for (const img of c.images ?? []) if (!known.has(img.id) && !byId.has(img.id)) byId.set(img.id, img);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Small preview of each photo, from the files the site serves. */
const THUMBS: Record<string, string> = Object.fromEntries([
  ...HERO_SLIDES.map((s) => [s.credit.id, `/images/hero/hero-${s.n}-640.webp`]),
  ...STORY_PHOTOS.map((p) => [p.credit.id, `/images/home/problem-${p.n}-480.webp`]),
]);

const link = "underline underline-offset-2 hover:no-underline";

/**
 * /bildnachweise: author, licence with link, source and changes for every
 * photo on the site. CC BY-SA photos: credit, licence link and the changes
 * ("zugeschnitten und verkleinert") are required; the edited files are
 * shared under the same licence.
 */
const PhotoCredits = () => {
  const entry = getCatalogEntry("/bildnachweise")!;
  const extra = contentCredits();
  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        <p className="leading-relaxed text-muted-foreground">
          Hier stehen Urheber, Lizenz und Quelle jedes Fotos auf TaxiTeilen, dazu was wir am Bild geändert haben. Die Fotos
          zeigen Taxis und Flughäfen in Deutschland; sie sind keine Aufnahmen von Fahrten über TaxiTeilen.
        </p>
      </PageHeader>

      <Section id="fotos" heading="Fotos">
        <ul className="space-y-8">
          {ALL_CREDITS.map((c) => (
            <CreditItem key={c.id} credit={c} thumb={THUMBS[c.id]} />
          ))}
          {extra.map((c) => (
            <li key={c.id} className="space-y-1">
              <p className="font-semibold">{c.alt}</p>
              <p className="text-sm text-muted-foreground">
                Foto: {c.author}.{" "}
                {c.licenceUrl ? (
                  <a href={c.licenceUrl} rel="noopener license" className={link}>
                    {c.licence}
                  </a>
                ) : (
                  c.licence
                )}
                .{" "}
                <a href={c.sourceUrl} rel="noopener" className={link}>
                  Quelle
                </a>
                {c.modifications ? `, ${c.modifications}` : ""}.
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="lizenzen" heading="Lizenzen">
        <p className="leading-relaxed">
          Fotos unter{" "}
          <a href="https://creativecommons.org/licenses/by-sa/3.0/deed.de" rel="noopener license" className={link}>
            CC BY-SA 3.0
          </a>{" "}
          haben wir zugeschnitten und verkleinert. Diese bearbeiteten Fassungen stehen ebenfalls unter CC BY-SA 3.0. Fotos
          von Unsplash stehen unter der{" "}
          <a href="https://unsplash.com/license" rel="noopener license" className={link}>
            Unsplash-Lizenz
          </a>
          , ein Foto unter{" "}
          <a href="https://creativecommons.org/publicdomain/zero/1.0/deed.de" rel="noopener license" className={link}>
            CC0
          </a>
          . Bei beiden ist eine Nennung freiwillig; wir nennen die Fotografen trotzdem.
        </p>
      </Section>
    </SeoPage>
  );
};

function CreditItem({ credit: c, thumb }: { credit: PhotoCredit; thumb?: string }) {
  return (
    <li id={c.anchor} className="flex scroll-mt-24 flex-col gap-4 sm:flex-row sm:items-start">
      {thumb && (
        <img
          src={thumb}
          alt=""
          width={160}
          height={107}
          loading="lazy"
          decoding="async"
          className="aspect-[3/2] w-40 shrink-0 rounded-xl bg-secondary object-cover"
        />
      )}
      <div className="min-w-0 space-y-1.5">
        <p className="font-semibold leading-snug">{c.alt}</p>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Foto:{" "}
          {c.authorUrl ? (
            <a href={c.authorUrl} rel="noopener" className={link}>
              {c.author}
            </a>
          ) : (
            c.author
          )}
          {c.title ? <>, „{c.title}“</> : null}, Lizenz{" "}
          <a href={c.licenceUrl} rel="noopener license" className={link}>
            {c.licence}
          </a>
          ,{" "}
          <a href={c.sourceUrl} rel="noopener" className={link}>
            Quelle
          </a>
          . Geändert: {c.modifications}.{c.taken ? ` ${c.taken}.` : ""}
        </p>
        <p className="text-sm text-muted-foreground">Verwendet: {c.usedOn.join(", ")}.</p>
      </div>
    </li>
  );
}

export default PhotoCredits;
