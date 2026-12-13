import { Link } from "react-router-dom";
import { Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Closing call to action: a concrete next step, no slogan (copy/home.md "Abschluss"). */
export function ClosingCta() {
  return (
    <section aria-labelledby="cta-titel" className="border-t border-border">
      <div className="container py-12 md:py-20">
        <div className="rounded-[2rem] bg-accent px-6 py-10 text-accent-foreground sm:px-10 md:px-14 md:py-16">
          <h2 id="cta-titel" className="[text-wrap:balance] text-[2rem] font-bold leading-tight md:text-5xl">
            Wann landest du?
          </h2>
          <p className="mt-4 max-w-xl text-[17px] leading-relaxed md:text-lg">
            Such deine Strecke und schau, ob schon jemand fährt. Wenn nicht, leg die Fahrt an, bevor du in den Flieger
            steigst.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button size="lg" className="w-full sm:w-auto" asChild>
              <Link to="/suche">
                <Search /> Fahrten finden
              </Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              className="w-full border-accent-foreground/30 hover:border-accent-foreground hover:bg-accent-foreground/[0.06] sm:w-auto"
              asChild
            >
              <Link to="/fahrt-erstellen">
                <Plus /> Fahrt anbieten
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
