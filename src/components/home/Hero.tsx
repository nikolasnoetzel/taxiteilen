import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { SearchBar } from "@/components/SearchBar";
import { Button } from "@/components/ui/button";
import { HeroSlideshow, HeroSlideshowControls, HeroSlideshowProvider } from "./HeroSlideshow";

/**
 * Home hero: photo slideshow behind a dark scrim, one headline, the search bar
 * as the main action ("Fahrten finden") and "Fahrt anbieten" next to it.
 * Everything is in the prerendered HTML and visible without JavaScript; no
 * entrance animation (the H1 must never start at opacity 0).
 */
export function Hero() {
  return (
    <HeroSlideshowProvider>
      <section aria-labelledby="hero-titel" className="relative isolate overflow-hidden bg-night text-white">
        <HeroSlideshow />

        <div className="container relative z-[5] flex min-h-[calc(100svh-4rem)] flex-col justify-end pb-16 pt-28 md:min-h-[min(780px,calc(100svh-4rem))] md:justify-center md:pb-24 md:pt-24">
          <div className="max-w-3xl">
            <h1
              id="hero-titel"
              className="text-[2.5rem] font-extrabold leading-[1.04] [text-wrap:balance] sm:text-6xl lg:text-7xl"
            >
              Spät gelandet? Teil dir das Taxi in die Stadt.
            </h1>
            <p className="mt-4 max-w-xl text-[17px] leading-relaxed text-white/85 md:mt-6 md:text-xl">
              Wenn Bahn und Bus nicht mehr fahren, wird ein Taxi allein teuer. Auf TaxiTeilen findest du Leute, die vom selben
              Flughafen in deine Richtung wollen. Ihr teilt euch den echten Taxipreis zu gleichen Teilen.
            </p>
          </div>

          <div className="mt-7 max-w-4xl md:mt-10">
            <div className="text-foreground">
              <SearchBar />
            </div>
            <div className="mt-4 flex items-center justify-between gap-4 sm:justify-start">
              <p className="text-[15px] text-white/80">Du fliegst sowieso?</p>
              <Button variant="accent" className="shrink-0" asChild>
                <Link to="/fahrt-erstellen">
                  <Plus /> Fahrt anbieten
                </Link>
              </Button>
            </div>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-white/65">
              Bezahlt wird per Karte, Apple Pay oder Google Pay. Bis 24 Stunden vor der Abfahrt kostenlos stornierbar.
            </p>
          </div>
        </div>

        {/* After the content in DOM order: pause button (top right) and photo credit (bottom left). */}
        <HeroSlideshowControls />
      </section>
    </HeroSlideshowProvider>
  );
}
