import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
// Marketing pages: imported eagerly. They are prerendered and hydrated, and
// hydration must not suspend on a chunk that is not loaded yet.
import Index from "./pages/Index.tsx";
import Datenschutz from "./pages/Datenschutz.tsx";
import Impressum from "./pages/Impressum.tsx";
import AGB from "./pages/AGB.tsx";
import NotFound from "./pages/NotFound.tsx";

// App pages: only rendered client-side (dist/spa.html), split into their own
// chunks so visitors of the marketing pages do not download them.
const SearchResults = lazy(() => import("./pages/SearchResults.tsx"));
const CreateRide = lazy(() => import("./pages/CreateRide.tsx"));
const RideDetail = lazy(() => import("./pages/RideDetail.tsx"));
const Dashboard = lazy(() => import("./pages/Dashboard.tsx"));
const Admin = lazy(() => import("./pages/Admin.tsx"));
const Auth = lazy(() => import("./pages/Auth.tsx"));
const AuthConfirm = lazy(() => import("./pages/AuthConfirm.tsx"));
const StripeOnboarding = lazy(() => import("./pages/StripeOnboarding.tsx"));
const ResetPassword = lazy(() => import("./pages/ResetPassword.tsx"));

/**
 * Client-only app routes. Every path here must also be rewritten to /spa in
 * vercel.json (and scripts/serve-dist.mjs), otherwise a deep link 404s.
 * Keep in sync with SPA_REWRITE_SOURCES in src/prerender/entries.ts.
 */
export const APP_ROUTE_PATHS = [
  "/suche",
  "/search",
  "/fahrt-erstellen",
  "/fahrt/:id",
  "/dashboard",
  "/admin",
  "/auth",
  "/auth/confirm",
  "/stripe-onboarding",
  "/reset-password",
] as const;

/** Blank page while an app chunk loads (usually a few ms). */
const PageFallback = () => <div className="min-h-screen bg-background" aria-busy="true" />;

const AppRoutes = () => (
  <Suspense fallback={<PageFallback />}>
    <Routes>
      {/* Prerendered marketing pages (see src/prerender/entries.ts) */}
      <Route path="/" element={<Index />} />
      <Route path="/datenschutz" element={<Datenschutz />} />
      <Route path="/agb" element={<AGB />} />
      <Route path="/impressum" element={<Impressum />} />

      {/* Client-only app pages (served from dist/spa.html) */}
      <Route path="/suche" element={<SearchResults />} />
      <Route path="/search" element={<Navigate to="/suche" replace />} />
      <Route path="/fahrt-erstellen" element={<CreateRide />} />
      <Route path="/fahrt/:id" element={<RideDetail />} />
      <Route path="/dashboard" element={<Dashboard />} />
      <Route path="/admin" element={<Admin />} />
      <Route path="/auth" element={<Auth />} />
      <Route path="/auth/confirm" element={<AuthConfirm />} />
      <Route path="/stripe-onboarding" element={<StripeOnboarding />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      <Route path="*" element={<NotFound />} />
    </Routes>
  </Suspense>
);

export default AppRoutes;
