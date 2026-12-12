import { getCatalogEntry } from "@/content/catalog";
import { allAirportContent, allRouteContent } from "@/content/registry";
import type { ImageCredit } from "@/content/types";
import { PageHeader, Section, SeoPage } from "./parts";

function collectCredits(): ImageCredit[] {
  const byId = new Map<string, ImageCredit>();
  for (const c of [...allAirportContent(), ...allRouteContent()]) {
    for (const img of c.images ?? []) if (!byId.has(img.id)) byId.set(img.id, img);
  }
  return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * /bildnachweise. Placeholder until stage B adds the photos: it lists the
 * credits declared in the content files. CC BY-SA photos need author,
 * licence with link and "zugeschnitten/verkleinert".
 */
const PhotoCredits = () => {
  const entry = getCatalogEntry("/bildnachweise")!;
  const credits = collectCredits();
  return (
    <SeoPage crumbs={entry.breadcrumbs}>
      <PageHeader h1={entry.h1}>
        <p className="leading-relaxed">Hier stehen Urheber, Lizenz und Quelle jedes Fotos auf TaxiTeilen. Die Liste wird ergänzt.</p>
      </PageHeader>
      <Section id="fotos" heading="Fotos">
        {credits.length === 0 ? (
          <p>Wird ergänzt.</p>
        ) : (
          <ul className="space-y-4">
            {credits.map((c) => (
              <li key={c.id} className="space-y-1">
                <p className="font-semibold">{c.alt}</p>
                <p className="text-sm text-muted-foreground">
                  Foto: {c.author}.{" "}
                  {c.licenceUrl ? (
                    <a href={c.licenceUrl} rel="noopener" className="underline underline-offset-2">
                      {c.licence}
                    </a>
                  ) : (
                    c.licence
                  )}
                  .{" "}
                  <a href={c.sourceUrl} rel="noopener" className="underline underline-offset-2">
                    Quelle
                  </a>
                  {c.modifications ? `, ${c.modifications}` : ""}.
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </SeoPage>
  );
};

export default PhotoCredits;
