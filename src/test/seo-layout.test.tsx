// Phone layout of the SEO page parts (live audit F09, F10, F13).
import { renderToString } from "react-dom/server";
import { StaticRouter } from "react-router-dom/server";
import { describe, expect, it } from "vitest";
import { ResponsiveTable } from "@/components/seo/ResponsiveTable";
import { StickyRouteBar } from "@/components/seo/StickyRouteBar";
import { SNAP_ROUTES } from "@/content/snapshot";
import { Breadcrumbs } from "@/pages/seo/parts";

const html = (el: JSX.Element) => renderToString(<StaticRouter location="/">{el}</StaticRouter>);
const doc = (markup: string) => {
  const d = document.createElement("div");
  d.innerHTML = markup;
  return d;
};

describe("StickyRouteBar", () => {
  it("never truncates the price or 'zu viert', only the place name", () => {
    for (const route of SNAP_ROUTES) {
      const bar = doc(html(<StickyRouteBar route={route} />));
      const line = bar.querySelector("p")!;
      const truncated = line.querySelector(".truncate")!;
      expect(line.className).not.toContain("truncate");
      expect(truncated.textContent).toContain(route.city.name);
      expect(truncated.textContent).not.toMatch(/€|zu viert/);
      const price = [...line.children].find((c) => c !== truncated)!;
      expect(price.className).toContain("shrink-0");
      expect(price.textContent).toMatch(/€ p\.\u00a0P\. zu viert/);
    }
  });
});

describe("ResponsiveTable", () => {
  it("gives an empty cell no phone label", () => {
    const t = doc(
      html(
        <ResponsiveTable
          caption="Wege in die Stadt"
          headLabel="Weg"
          columns={[{ label: "Fahrzeit" }, { label: "Preis" }]}
          rows={[{ key: "a", head: "S-Bahn", cells: ["", "3,90 €"] }]}
        />,
      ),
    );
    const [time, price] = [...t.querySelectorAll("td")];
    expect(time.hasAttribute("data-label")).toBe(false);
    expect(time.className).toContain("max-md:hidden");
    expect(price.getAttribute("data-label")).toBe("Preis");
  });
});

describe("Breadcrumbs", () => {
  it("wraps instead of scrolling sideways, so the current page is never cut off", () => {
    const nav = doc(
      html(
        <Breadcrumbs
          crumbs={[
            { name: "Start", path: "/" },
            { name: "Flughäfen", path: "/flughafen" },
            { name: "Flughafen Frankfurt", path: "/flughafen/frankfurt" },
            { name: "Frankfurt am Main", path: "/flughafen/frankfurt/frankfurt" },
          ]}
        />,
      ),
    );
    const ol = nav.querySelector("ol")!;
    expect(ol.className).toContain("flex-wrap");
    expect(ol.className).not.toMatch(/overflow-x-auto|whitespace-nowrap/);
    expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe("Frankfurt am Main");
  });
});
