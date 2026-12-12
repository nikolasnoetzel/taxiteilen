import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, LogOut, Menu, Plus, X } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Logo } from "@/components/Logo";
import { isAppHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

/**
 * Site header. Every destination is a real link (also the CTAs), so the
 * prerendered pages can be navigated without JavaScript.
 *
 * The phone menu works without JavaScript too: until the app has mounted
 * (server render, hydration, or no JS at all) the toggle is a link to
 * #mobile-menu and the menu is in the HTML, hidden until it is the URL's
 * :target. After mount the toggle is the usual button with state, and the
 * menu is only rendered while open.
 */
const Navbar = () => {
  const [open, setOpen] = useState(false);
  const { user, signOut } = useAuth();
  // False on the server and during hydration; a Navbar mounted later (client
  // navigation) starts with the button right away.
  const [mounted, setMounted] = useState(isAppHydrated);
  useEffect(() => setMounted(true), []);

  // Escape closes the mobile menu
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => setOpen(false);

  const navLink =
    "text-sm font-medium text-muted-foreground hover:text-foreground transition-colors";
  // Full-width 52px rows, iOS-list style
  const mobileLink =
    "flex min-h-[52px] w-full items-center justify-between gap-3 border-b border-border/60 text-left text-base font-semibold transition-colors active:text-muted-foreground";
  const chevron = <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />;
  const toggleClass =
    "-mr-2.5 flex h-11 w-11 items-center justify-center rounded-full transition-colors active:bg-foreground/[0.06] md:hidden";

  return (
    <>
      <nav className="sticky top-0 z-50 glass border-b border-border/60 pt-[env(safe-area-inset-top)]">
        <div className="container flex h-16 items-center justify-between">
          <Logo className="h-11" />

          {/* Desktop */}
          <div className="hidden items-center gap-7 md:flex">
            <Link to="/flughafen" className={navLink}>Flughäfen</Link>
            <Link to="/so-funktionierts" className={navLink}>So funktioniert's</Link>
            {user && (
              <>
                <Link to="/dashboard" className={navLink}>Meine Fahrten</Link>
                <Link to="/konto" className={navLink}>Mein Konto</Link>
              </>
            )}
            {user ? (
              <div className="flex items-center gap-2">
                <Button size="sm" asChild>
                  <Link to="/fahrt-erstellen">
                    <Plus /> Fahrt anbieten
                  </Link>
                </Button>
                <Button variant="ghost" size="icon" onClick={signOut} title="Abmelden" aria-label="Abmelden">
                  <LogOut />
                </Button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" asChild>
                  <Link to="/auth">Anmelden</Link>
                </Button>
                <Button size="sm" asChild>
                  <Link to="/fahrt-erstellen">
                    <Plus /> Fahrt anbieten
                  </Link>
                </Button>
              </div>
            )}
          </div>

          {/* Mobile toggle (44×44). Before mount: a link to the :target menu below. */}
          {mounted ? (
            <button
              type="button"
              className={toggleClass}
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? "Menü schließen" : "Menü öffnen"}
              aria-expanded={open}
              aria-controls="mobile-menu"
            >
              {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          ) : (
            <a href="#mobile-menu" className={toggleClass} aria-label="Menü öffnen">
              <Menu className="h-5 w-5" />
            </a>
          )}
        </div>

        {/* Mobile menu */}
        {(open || !mounted) && (
          <div
            id="mobile-menu"
            className={cn(
              "max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-t border-border/60 glass animate-in fade-in-0 slide-in-from-top-2 duration-200 md:hidden",
              !mounted && "hidden max-md:target:block",
            )}
          >
            <div className="container pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1">
              <ul>
                <li>
                  <Link to="/flughafen" className={mobileLink} onClick={close}>
                    Flughäfen und Strecken {chevron}
                  </Link>
                </li>
                <li>
                  <Link to="/so-funktionierts" className={mobileLink} onClick={close}>
                    So funktioniert's {chevron}
                  </Link>
                </li>
                <li>
                  <Link to="/faq" className={mobileLink} onClick={close}>
                    Häufige Fragen {chevron}
                  </Link>
                </li>
                {user && (
                  <>
                    <li>
                      <Link to="/dashboard" className={mobileLink} onClick={close}>
                        Meine Fahrten {chevron}
                      </Link>
                    </li>
                    <li>
                      <Link to="/konto" className={mobileLink} onClick={close}>
                        Mein Konto {chevron}
                      </Link>
                    </li>
                  </>
                )}
              </ul>

              {user ? (
                <div className="flex flex-col gap-2 pt-4">
                  <Button className="w-full" asChild>
                    <Link to="/fahrt-erstellen" onClick={close}>
                      <Plus /> Fahrt anbieten
                    </Link>
                  </Button>
                  <Button
                    variant="ghost"
                    className="w-full text-muted-foreground"
                    onClick={() => { setOpen(false); signOut(); }}
                  >
                    <LogOut /> Abmelden
                  </Button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 pt-4">
                  <Button variant="outline" className="px-3" asChild>
                    <Link to="/auth" onClick={close}>Anmelden</Link>
                  </Button>
                  <Button className="px-3" asChild>
                    <Link to="/fahrt-erstellen" onClick={close}>Fahrt anbieten</Link>
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </nav>

      {/* Tap outside closes the mobile menu */}
      {open && (
        <div
          aria-hidden
          className="fixed inset-0 z-40 bg-foreground/20 animate-in fade-in-0 duration-200 md:hidden"
          onClick={close}
        />
      )}
    </>
  );
};

export default Navbar;
