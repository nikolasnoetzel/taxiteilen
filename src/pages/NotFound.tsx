import { Link, useLocation } from "react-router-dom";
import { useEffect } from "react";
import { ArrowRight } from "lucide-react";
import Navbar from "@/components/Navbar";
import { Button } from "@/components/ui/button";

const NotFound = () => {
  const location = useLocation();

  useEffect(() => {
    console.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen min-h-dvh flex-col">
      <Navbar />

      <main className="container flex flex-1 flex-col items-center justify-center py-16 text-center">
        {/* Route motif that ends in a question mark */}
        <div aria-hidden className="mb-8 flex w-44 items-center">
          <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-foreground" />
          <span className="route-dash h-[3px] flex-1" />
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent font-display text-lg font-bold text-accent-foreground">
            ?
          </span>
        </div>

        <p className="font-display text-sm font-bold tracking-wider text-muted-foreground">404</p>
        <h1 className="mt-2 text-3xl font-extrabold md:text-4xl">
          Seite nicht <span className="serif-accent">gefunden</span>
        </h1>
        <p className="mt-3 max-w-sm text-muted-foreground">
          Diese Seite gibt es nicht (mehr). Vielleicht hat sich im Link ein Tippfehler
          eingeschlichen.
        </p>

        <div className="mt-8 flex w-full max-w-xs flex-col gap-3 sm:w-auto sm:max-w-none sm:flex-row">
          <Button size="lg" className="w-full sm:w-auto" asChild>
            <Link to="/">Zur Startseite</Link>
          </Button>
          <Button size="lg" variant="outline" className="w-full sm:w-auto" asChild>
            <Link to="/suche">
              Fahrten finden <ArrowRight />
            </Link>
          </Button>
        </div>
      </main>
    </div>
  );
};

export default NotFound;
