import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { Hero } from "@/components/home/Hero";
import { NightStory } from "@/components/home/NightStory";
import { HowSteps } from "@/components/home/HowSteps";
import { MoneyRules } from "@/components/home/MoneyRules";
import { RouteDirectory } from "@/components/home/RouteDirectory";
import { HomeFaqSection } from "@/components/home/HomeFaqSection";
import { ClosingCta } from "@/components/home/ClosingCta";
import { useScrollTopOnNavigate } from "@/components/home/useScrollTopOnNavigate";

/**
 * Home page. Prerendered (scripts/prerender.mjs) and hydrated: every section
 * reads only the committed route snapshot and content files, so the HTML is
 * complete without JavaScript and identical on hydration. The only motion is
 * the hero slideshow, which starts after load (src/components/home).
 */
const Index = () => {
  useScrollTopOnNavigate();
  return (
    <div className="flex min-h-screen flex-col">
      <Navbar />
      <main className="flex-1">
        <Hero />
        <NightStory />
        <HowSteps />
        <MoneyRules />
        <RouteDirectory />
        <HomeFaqSection />
        <ClosingCta />
      </main>
      <Footer />
    </div>
  );
};

export default Index;
