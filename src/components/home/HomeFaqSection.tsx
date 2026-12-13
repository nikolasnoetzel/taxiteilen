import { Link } from "react-router-dom";
import { ArrowRight, ChevronDown } from "lucide-react";
import homeFaq from "@/content/pages/home-faq";
import { filledFaq } from "@/content/catalog";
import { fill } from "@/content/template";

/**
 * Home FAQ from src/content/pages/home-faq.ts (numbers from data; see
 * HOME_RENDERS_CONTENT_FAQ). The home page carries no FAQPage JSON-LD: the
 * FAQ markup lives on /faq only, so no question is marked up twice.
 * Native <details>: the answers are in the prerendered HTML.
 */
const ITEMS = filledFaq(homeFaq.items, (s) => fill(s, { where: "home FAQ" }));

export function HomeFaqSection() {
  return (
    <section id="fragen" aria-labelledby="fragen-titel" className="scroll-mt-20 border-t border-border bg-card/50">
      <div className="container max-w-3xl py-16 md:py-24">
        <h2 id="fragen-titel" className="[text-wrap:balance] text-[2rem] font-bold leading-tight md:text-5xl">
          Häufige Fragen
        </h2>
        <div className="mt-6 md:mt-10">
          {ITEMS.map((it) => (
            <details key={it.q} name="faq" className="group border-b border-border">
              <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-4 py-4 text-left [&::-webkit-details-marker]:hidden">
                <h3 className="text-[17px] font-semibold leading-snug">{it.q}</h3>
                <ChevronDown
                  className="h-5 w-5 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
                  aria-hidden
                />
              </summary>
              <p className="pb-5 leading-relaxed text-muted-foreground">{it.a}</p>
            </details>
          ))}
        </div>
        <p className="mt-6">
          <Link
            to="/faq"
            className="inline-flex min-h-[44px] items-center gap-1.5 font-semibold underline-offset-4 hover:underline"
          >
            Alle Fragen und Antworten <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </p>
      </div>
    </section>
  );
}
