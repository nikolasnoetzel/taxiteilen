import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import TermsGate from "@/components/TermsGate";
import { markAppHydrated } from "@/hooks/use-hydrated";
import { ROUTES_QUERY_KEY, ROUTES_SNAPSHOT_UPDATED_AT, routesFromSnapshot } from "@/hooks/use-routes";
import AppRoutes from "./AppRoutes";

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
      <TooltipProvider>
        <Sonner position="top-center" />
        <AuthProvider>
          <TermsGate />
          <AppRoutes />
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default AppShell;
