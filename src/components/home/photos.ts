/**
 * Photos on the home page: hero slideshow (hero-1 … hero-6), the night
 * section (problem-1 … problem-3) and the default OG image. One record per
 * photo with its credit; /bildnachweise lists all of them
 * (src/pages/seo/PhotoCredits.tsx).
 *
 * The files in public/images/hero and public/images/home were made once with
 * sharp from the originals in images/shortlist.json (metadata stripped):
 *   hero-N-{640,960,1440,1920}.{avif,webp,jpg}  landscape, native aspect
 *   hero-N-p-{480,720,960…}.{avif,webp}         3:5 portrait crop for phones
 *   problem-N-{480,800,1200}.{avif,webp,jpg}     4:5 crop
 * Widths, crops and object positions are in photo-manifest.json.
 */
import manifest from "./photo-manifest.json";

export interface PhotoCredit {
  /** Shortlist id, e.g. "C26". */
  id: string;
  /** Anchor on /bildnachweise. */
  anchor: string;
  alt: string;
  /** Title of the original, where the source has one. */
  title?: string;
  author: string;
  authorUrl?: string;
  licence: string;
  licenceUrl: string;
  sourceUrl: string;
  /** What we changed (CC BY-SA: must be stated). */
  modifications: string;
  /** Licence requires a credit (CC BY-SA). */
  creditRequired: boolean;
  /** Short credit for the hero caption, e.g. "Norbert Nagel, CC BY-SA 3.0". */
  short: string;
  /** Where the photo is used. */
  usedOn: string[];
  /** Capture or publication note from the source, shown on /bildnachweise. */
  taken?: string;
}

const UNSPLASH = { licence: "Unsplash-Lizenz", licenceUrl: "https://unsplash.com/license" } as const;
const CC_BY_SA_3 = {
  licence: "CC BY-SA 3.0",
  licenceUrl: "https://creativecommons.org/licenses/by-sa/3.0/deed.de",
} as const;
const CC0 = { licence: "CC0 1.0", licenceUrl: "https://creativecommons.org/publicdomain/zero/1.0/deed.de" } as const;

const SIZED = "verkleinert, für Smartphones zusätzlich ein Ausschnitt im Hochformat";

export const CREDITS: Record<string, PhotoCredit> = {
  C09: {
    id: "C09",
    anchor: "foto-c09",
    alt: "Hellelfenbeinfarbene Mercedes-Taxis warten in einer Reihe unter dem Vordach am Flughafen München.",
    author: "stux (Pixabay), via Wikimedia Commons",
    authorUrl: "https://pixabay.com/en/airport-international-munich-178192/",
    ...CC0,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:%D0%A2%D0%B0%D0%BA%D1%81%D0%B8_%D0%B2_%D0%9C%D1%8E%D0%BD%D1%85%D0%B5%D0%BD%D0%B5.jpg",
    modifications: `${SIZED}; im Vorschaubild abgedunkelt und mit Schrift versehen`,
    creditRequired: false,
    short: "stux / Pixabay, CC0",
    usedOn: ["Startseite (erstes Bild oben)", "Vorschaubild für Links (og/default.jpg)"],
    taken: "Aufnahme vom 1.9.2013",
  },
  U07: {
    id: "U07",
    anchor: "foto-u07",
    alt: "Taxis warten nachts vor dem beleuchteten Nationaltheater in München.",
    author: "Marc Rentschler",
    authorUrl: "https://unsplash.com/@marcrnt",
    ...UNSPLASH,
    sourceUrl: "https://unsplash.com/photos/a-large-building-with-a-lot-of-cars-parked-in-front-of-it-TGMOAdu2rQM",
    modifications: SIZED,
    creditRequired: false,
    short: "Marc Rentschler / Unsplash",
    usedOn: ["Startseite (Bildfolge oben)"],
  },
  C26: {
    id: "C26",
    anchor: "foto-c26",
    alt: "Lichtspuren auf der nächtlichen Autobahn A5, am Horizont leuchtet der Frankfurter Flughafen.",
    title: "A5 with Frankfurt airport on the horizon - Autobahn A5 mit Flughafen Frankfurt am Horizont - 02",
    author: "Norbert Nagel",
    authorUrl: "https://commons.wikimedia.org/wiki/User:NorbertNagel",
    ...CC_BY_SA_3,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:A5_with_Frankfurt_airport_on_the_horizon_-_Autobahn_A5_mit_Flughafen_Frankfurt_am_Horizont_-_02.jpg",
    modifications: "zugeschnitten und verkleinert",
    creditRequired: true,
    short: "Norbert Nagel, CC BY-SA 3.0",
    usedOn: ["Startseite (Bildfolge oben)"],
    taken: "Aufnahme vom 15.12.2013",
  },
  C02: {
    id: "C02",
    anchor: "foto-c02",
    alt: "Hellelfenbeinfarbenes Mercedes-Taxi mit geöffneter Tür am Taxistand des Flughafens Berlin-Tegel.",
    title: "Taxis at EDDT",
    author: "Matti Blume",
    authorUrl: "https://commons.wikimedia.org/wiki/User:MB-one",
    ...CC_BY_SA_3,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Taxis_at_EDDT.jpg",
    modifications: "zugeschnitten und verkleinert",
    creditRequired: true,
    short: "Matti Blume, CC BY-SA 3.0",
    usedOn: ["Startseite (Bildfolge oben)"],
    taken: "Aufnahme vom 17.2.2007",
  },
  U10: {
    id: "U10",
    anchor: "foto-u10",
    alt: "Taxi mit leuchtendem Dachschild bei Nacht in Berlin.",
    author: "Frank Weichkopf",
    authorUrl: "https://unsplash.com/@f_weichkopf",
    ...UNSPLASH,
    sourceUrl: "https://unsplash.com/photos/yellow-taxi-cab-on-road-during-night-time-re726QcSzzQ",
    modifications: SIZED,
    creditRequired: false,
    short: "Frank Weichkopf / Unsplash",
    usedOn: ["Startseite (Bildfolge oben)"],
  },
  U01: {
    id: "U01",
    anchor: "foto-u01",
    alt: "Leuchtendes gelbes Taxischild auf dem Dach eines Taxis bei Nacht.",
    author: "Waldemar Brandt",
    authorUrl: "https://unsplash.com/@waldemarbrandt67w",
    ...UNSPLASH,
    sourceUrl: "https://unsplash.com/photos/yellow-taxi-light-sign-kYbYIWdJRh0",
    modifications: SIZED,
    creditRequired: false,
    short: "Waldemar Brandt / Unsplash",
    usedOn: ["Startseite (Bildfolge oben)"],
  },
  U03: {
    id: "U03",
    anchor: "foto-u03",
    alt: "Ein Taxi fährt nachts auf regennasser Straße davon, die Rücklichter spiegeln sich im Asphalt.",
    author: "Christian Lue",
    authorUrl: "https://unsplash.com/@christianlue",
    ...UNSPLASH,
    sourceUrl: "https://unsplash.com/photos/black-car-on-road-during-night-time-wPDCjEgsLJ0",
    modifications: "zugeschnitten und verkleinert",
    creditRequired: false,
    short: "Christian Lue / Unsplash",
    usedOn: ["Startseite (Abschnitt „Wenn du nach Mitternacht landest“)"],
  },
  U49: {
    id: "U49",
    anchor: "foto-u49",
    alt: "Silhouette eines Reisenden, der mit Koffer allein im Terminal des Frankfurter Flughafens wartet.",
    author: "Mario Scheibl",
    authorUrl: "https://unsplash.com/@aguyonecam",
    ...UNSPLASH,
    sourceUrl: "https://unsplash.com/photos/5dVniW4b4Vc",
    modifications: "zugeschnitten und verkleinert",
    creditRequired: false,
    short: "Mario Scheibl / Unsplash",
    usedOn: ["Startseite (Abschnitt „Wenn du nach Mitternacht landest“)"],
  },
  U40: {
    id: "U40",
    anchor: "foto-u40",
    alt: "Schild „Ausgang Exit, Terminal 1 A–E, F“ im Flughafen München.",
    author: "Waldemar Brandt",
    authorUrl: "https://unsplash.com/@waldemarbrandt67w",
    ...UNSPLASH,
    sourceUrl: "https://unsplash.com/photos/ausgang-exit-signage-kHBtydeNIpM",
    modifications: "zugeschnitten und verkleinert",
    creditRequired: false,
    short: "Waldemar Brandt / Unsplash",
    usedOn: ["Startseite (Abschnitt „Wenn du nach Mitternacht landest“)"],
  },
};

/** Every photo on the site, in the order of /bildnachweise. */
export const ALL_CREDITS: PhotoCredit[] = Object.values(CREDITS);

// ---------------------------------------------------------------- hero

export interface HeroSlide {
  /** 1-based slot number, file prefix hero-N. */
  n: number;
  credit: PhotoCredit;
  width: number;
  height: number;
  /** object-position for the landscape files and for the portrait crops. */
  posL: string;
  posP: string;
  /** srcset strings. */
  avif: string;
  webp: string;
  jpg: string;
  portraitAvif: string;
  portraitWebp: string;
  /** Fallback <img src>. */
  src: string;
}

const HERO_DIR = "/images/hero";
const set = (prefix: string, widths: number[], ext: string) => widths.map((w) => `${prefix}-${w}.${ext} ${w}w`).join(", ");

export const HERO_SLIDES: HeroSlide[] = manifest.heroes.map((h, i) => {
  const n = i + 1;
  const base = `${HERO_DIR}/hero-${n}`;
  return {
    n,
    credit: CREDITS[h.id],
    width: h.width,
    height: h.height,
    posL: h.posL,
    posP: h.posP,
    avif: set(base, h.widths, "avif"),
    webp: set(base, h.widths, "webp"),
    jpg: set(base, h.widths, "jpg"),
    portraitAvif: set(`${base}-p`, h.portrait.widths, "avif"),
    portraitWebp: set(`${base}-p`, h.portrait.widths, "webp"),
    src: `${base}-960.jpg`,
  };
});

/** Same query as the CSS in src/index.css (.hero-img). */
export const PORTRAIT_MEDIA = "(max-aspect-ratio: 3/4)";

// ---------------------------------------------------------------- night section

export interface StoryPhoto {
  n: number;
  credit: PhotoCredit;
  avif: string;
  webp: string;
  jpg: string;
  src: string;
  /** Intrinsic size of the largest file (4:5). */
  width: number;
  height: number;
}

export const STORY_PHOTOS: StoryPhoto[] = manifest.problems.map((p, i) => {
  const n = i + 1;
  const base = `/images/home/problem-${n}`;
  const largest = p.widths[p.widths.length - 1];
  return {
    n,
    credit: CREDITS[p.id],
    avif: set(base, p.widths, "avif"),
    webp: set(base, p.widths, "webp"),
    jpg: set(base, p.widths, "jpg"),
    src: `${base}-${p.widths.includes(800) ? 800 : p.widths[0]}.jpg`,
    width: largest,
    height: Math.round(largest / p.aspect),
  };
});
