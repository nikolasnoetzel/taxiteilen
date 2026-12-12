import { useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider } from "@/contexts/AuthContext";
import TermsGate from "@/components/TermsGate";
import { markAppHydrated } from "@/hooks/use-hydrated";
import AppRoutes from "./AppRoutes";

/**
 * A new QueryClient per app instance: one per browser tab, one per prerendered
 * page on the server (never share a cache between server renders).
 * Stage A2 can seed build-time data here (e.g. the routes snapshot via
 * queryClient.setQueryData(["routes"], …)) so prerendered HTML and the
 * hydrating client start from the same data.
 */
export function createQueryClient(): QueryClient {
  return new QueryClient();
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
