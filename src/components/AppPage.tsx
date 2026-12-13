import { Component, Suspense, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Loader2, RotateCw } from "lucide-react";
import Navbar from "@/components/Navbar";
import { Button } from "@/components/ui/button";

function PageShell({ children, busy }: { children: ReactNode; busy?: boolean }) {
  return (
    <div className="flex min-h-screen min-h-dvh flex-col">
      <Navbar />
      <main
        className="container flex flex-1 flex-col items-center justify-center gap-4 py-16 text-center text-muted-foreground"
        aria-busy={busy || undefined}
        data-page-loading={busy ? "" : undefined}
      >
        {children}
      </main>
    </div>
  );
}

/** Shown while an app page's chunk loads (usually a split second). */
function PageLoading() {
  return (
    <PageShell busy>
      <p className="flex items-center">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> Wird geladen …
      </p>
    </PageShell>
  );
}

class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <PageShell>
        <h1 className="text-2xl font-extrabold text-foreground md:text-3xl">Die Seite konnte nicht geladen werden</h1>
        <p className="max-w-sm">Prüf deine Internetverbindung und lade die Seite neu.</p>
        <Button className="mt-2 w-full sm:w-auto" onClick={() => window.location.reload()}>
          <RotateCw /> Seite neu laden
        </Button>
      </PageShell>
    );
  }
}

/** Renders nothing instead of a child that failed (e.g. a chunk that could not be loaded). */
export class QuietBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * Wrapper for a lazy app page: a page-shaped fallback (Navbar + spinner)
 * while the chunk loads, and an error message with a reload button if it
 * cannot be loaded. Keyed by path, so a failed page does not stick to the
 * next one.
 */
export function AppPage({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <PageErrorBoundary key={pathname}>
      <Suspense fallback={<PageLoading />}>{children}</Suspense>
    </PageErrorBoundary>
  );
}
