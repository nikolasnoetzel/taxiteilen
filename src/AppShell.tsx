import { Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { QuietBoundary } from "@/components/AppPage";
import { lazyPage } from "@/lib/lazy-page";
import { markAppHydrated } from "@/hooks/use-hydrated";
import { ROUTES_QUERY_KEY, ROUTES_SNAPSHOT_UPDATED_AT, routesFromSnapshot } from "@/hooks/use-routes";
import AppRoutes from "./AppRoutes";

// The consent overlay (Radix AlertDialog) is only ever needed by a signed-in
// account, so its code is a separate chunk that visitors of the prerendered
// pages never download.
const TermsGate = lazyPage(() => import("@/components/TermsGate"));

/**
 * Mounts TermsGate once someone is signed in. The user is always null on the
 * server and during hydration (AuthProvider sets it in an effect), so the
 * lazy component never takes part in a hydration. If its chunk cannot be
 * loaded, nothing is shown: the app pages are chunks too and show their own
 * error, the content pages need no consent.
 */
function SignedInTermsGate() {
  const { user } = useAuth();
  if (!user) return null;
  return (
    <QuietBoundary key={user.id}>
      <Suspense fallback={null}>
        <TermsGate />
      </Suspense>
    </QuietBoundary>
  );
}

/**
 * A new QueryClient per app instance: one per browser tab, one per prerendered
 * page on the server (never share a cache between server renders).
 *
 * The ["routes"] query is seeded from the committed route snapshot on both
 * sides, so the prerendered search bar (home hero, /suche) has its Von/Nach
 * options in the HTML and the client hydrates the same markup. The seed is
 * dated to the snapshot, i.e. already stale: useRoutes() refetches the live
 * routes right after mount.
 */
export function createQueryClient(): QueryClient {
  const client = new QueryClient();
  client.setQueryData(ROUTES_QUERY_KEY, routesFromSnapshot(), { updatedAt: ROUTES_SNAPSHOT_UPDATED_AT });
  return client;
}

/**
 * Everything the app needs except the router. The router is supplied by the
 * entry: BrowserRouter in src/main.tsx (client), StaticRouter in
 * src/entry-server.tsx (prerender). Both render this exact tree.
 */
export function AppShell({ queryClient }: { queryClient: QueryClient }) {
  useEffect(() => {
    markAppHydrated();
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      {/* No TooltipProvider: no page uses a Tooltip, and the provider alone put
          Radix Tooltip and Floating UI into every page's bundle. Add it back
          around the page that needs one. */}
      <Sonner position="top-center" />
      <AuthProvider>
        <SignedInTermsGate />
        <AppRoutes />
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default AppShell;
