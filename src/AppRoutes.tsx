import { Navigate, Route, Routes } from "react-router-dom";
// Marketing pages: prerendered and hydrated (src/prerender/entries.ts).
import Index from "./pages/Index.tsx";
import Datenschutz from "./pages/Datenschutz.tsx";
import Impressum from "./pages/Impressum.tsx";
import AGB from "./pages/AGB.tsx";
import NotFound from "./pages/NotFound.tsx";
// SEO pages (src/content/catalog.ts lists every path; stage A2)
import AirportsIndex from "./pages/seo/AirportsIndex.tsx";
import AirportPage from "./pages/seo/AirportPage.tsx";
import RoutePage from "./pages/seo/RoutePage.tsx";
import HowItWorks from "./pages/seo/HowItWorks.tsx";
import FaqPage from "./pages/seo/FaqPage.tsx";
import AboutPage from "./pages/seo/AboutPage.tsx";
import NightGuide from "./pages/seo/NightGuide.tsx";
import PhotoCredits from "./pages/seo/PhotoCredits.tsx";
import DocumentHead from "./seo/DocumentHead.tsx";
// App pages: only rendered client-side (dist/spa.html). Imported eagerly on
// purpose: with React.lazy a page can mount after the auth state has already
// resolved, and Dashboard calls navigate() during its first render (a no-op in
// React Router), so a signed-out /dashboard stayed blank instead of going to
// /auth. Split them into chunks only after such pages navigate in an effect.
import SearchResults from "./pages/SearchResults.tsx";
import CreateRide from "./pages/CreateRide.tsx";
import RideDetail from "./pages/RideDetail.tsx";
import Dashboard from "./pages/Dashboard.tsx";
import Admin from "./pages/Admin.tsx";
import Auth from "./pages/Auth.tsx";
import AuthConfirm from "./pages/AuthConfirm.tsx";
import StripeOnboarding from "./pages/StripeOnboarding.tsx";
import ResetPassword from "./pages/ResetPassword.tsx";

/**
 * Client-only app routes. Every path here must also be rewritten to /spa in
 * vercel.json, otherwise a deep link 404s (scripts/serve-dist.mjs reads the
 * same vercel.json; src/test/prerender-routes.test.ts checks the list).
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

const AppRoutes = () => (
  <>
  <DocumentHead />
  <Routes>
    {/* Prerendered marketing pages (see src/prerender/entries.ts) */}
    <Route path="/" element={<Index />} />
    <Route path="/datenschutz" element={<Datenschutz />} />
    <Route path="/agb" element={<AGB />} />
    <Route path="/impressum" element={<Impressum />} />
    <Route path="/flughafen" element={<AirportsIndex />} />
    <Route path="/flughafen/:airport" element={<AirportPage />} />
    <Route path="/flughafen/:airport/:city" element={<RoutePage />} />
    <Route path="/so-funktionierts" element={<HowItWorks />} />
    <Route path="/faq" element={<FaqPage />} />
    <Route path="/ueber-uns" element={<AboutPage />} />
    <Route path="/ratgeber/nachts-gelandet-kein-anschluss" element={<NightGuide />} />
    <Route path="/bildnachweise" element={<PhotoCredits />} />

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
  </>
);

export default AppRoutes;
