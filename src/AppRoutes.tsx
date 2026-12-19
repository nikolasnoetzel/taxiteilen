import type { ComponentType } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
// Marketing pages: prerendered and hydrated (src/prerender/entries.ts).
// Imported eagerly: a prerendered page must hydrate in one pass, and a lazy
// component would suspend during hydration.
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
import ScrollToTop from "./components/ScrollToTop.tsx";
import { AppPage } from "./components/AppPage.tsx";
import { lazyPage } from "./lib/lazy-page.ts";

// App pages: only rendered client-side (dist/spa.html), so they are split into
// their own chunks and the prerendered pages do not download them. They are
// never part of a hydration: spa.html has an empty #root (createRoot), and a
// client-side navigation from a prerendered page mounts them later. Each one
// is wrapped in <AppPage> (Suspense with a page-shaped fallback). Pages that
// redirect must do it in an effect or with <Navigate> (Dashboard, Admin, Auth
// already do): a lazy page mounts after the auth state may have resolved.
const SearchResults = lazyPage(() => import("./pages/SearchResults.tsx"));
const CreateRide = lazyPage(() => import("./pages/CreateRide.tsx"));
const RideDetail = lazyPage(() => import("./pages/RideDetail.tsx"));
const Dashboard = lazyPage(() => import("./pages/Dashboard.tsx"));
const Konto = lazyPage(() => import("./pages/Konto.tsx"));
const Admin = lazyPage(() => import("./pages/Admin.tsx"));
const Auth = lazyPage(() => import("./pages/Auth.tsx"));
const AuthConfirm = lazyPage(() => import("./pages/AuthConfirm.tsx"));
const StripeOnboarding = lazyPage(() => import("./pages/StripeOnboarding.tsx"));
const ResetPassword = lazyPage(() => import("./pages/ResetPassword.tsx"));
const Nachzahlung = lazyPage(() => import("./pages/Nachzahlung.tsx"));

// Client-only app routes; the list lives in src/app-paths.ts (also used by DocumentHead and main.tsx).
export { APP_ROUTE_PATHS } from "./app-paths";

/**
 * AGB in a fixed version under /agb/<version> (AGB § 15 Abs. 2: Checkout and
 * the booking confirmation link the version of the ride). One page per entry
 * of VERSIONED_TERMS_PAGES (supabase/functions/_shared/terms-pages.ts).
 * receipt-2 is the current text of /agb; when a new version replaces AGB.tsx,
 * receipt-2 gets a frozen copy of its own here (src/test/terms-pages.test.ts).
 */
export const TERMS_VERSION_PAGES: Readonly<Record<string, ComponentType>> = { "receipt-2": AGB };

const AppRoutes = () => (
  <>
  <DocumentHead />
  <ScrollToTop />
  <Routes>
    {/* Prerendered marketing pages (see src/prerender/entries.ts). caseSensitive:
        /AGB is served 404.html by the host, so the client must render NotFound
        there too (src/hydration.ts). */}
    <Route caseSensitive path="/" element={<Index />} />
    <Route caseSensitive path="/datenschutz" element={<Datenschutz />} />
    <Route caseSensitive path="/agb" element={<AGB />} />
    {Object.entries(TERMS_VERSION_PAGES).map(([version, Page]) => (
      <Route key={version} caseSensitive path={`/agb/${version}`} element={<Page />} />
    ))}
    <Route caseSensitive path="/impressum" element={<Impressum />} />
    <Route caseSensitive path="/flughafen" element={<AirportsIndex />} />
    <Route caseSensitive path="/flughafen/:airport" element={<AirportPage />} />
    <Route caseSensitive path="/flughafen/:airport/:city" element={<RoutePage />} />
    <Route caseSensitive path="/so-funktionierts" element={<HowItWorks />} />
    <Route caseSensitive path="/faq" element={<FaqPage />} />
    <Route caseSensitive path="/ueber-uns" element={<AboutPage />} />
    <Route caseSensitive path="/ratgeber/nachts-gelandet-kein-anschluss" element={<NightGuide />} />
    <Route caseSensitive path="/bildnachweise" element={<PhotoCredits />} />

    {/* Client-only app pages (served from dist/spa.html), loaded on demand */}
    <Route path="/suche" element={<AppPage><SearchResults /></AppPage>} />
    <Route path="/search" element={<Navigate to="/suche" replace />} />
    <Route path="/fahrt-erstellen" element={<AppPage><CreateRide /></AppPage>} />
    <Route path="/fahrt/:id" element={<AppPage><RideDetail /></AppPage>} />
    <Route path="/dashboard" element={<AppPage><Dashboard /></AppPage>} />
    <Route path="/konto" element={<AppPage><Konto /></AppPage>} />
    <Route path="/admin" element={<AppPage><Admin /></AppPage>} />
    <Route path="/auth" element={<AppPage><Auth /></AppPage>} />
    <Route path="/auth/confirm" element={<AppPage><AuthConfirm /></AppPage>} />
    <Route path="/stripe-onboarding" element={<AppPage><StripeOnboarding /></AppPage>} />
    <Route path="/reset-password" element={<AppPage><ResetPassword /></AppPage>} />
    <Route path="/nachzahlung/:topupId" element={<AppPage><Nachzahlung /></AppPage>} />

    <Route path="*" element={<NotFound />} />
  </Routes>
  </>
);

export default AppRoutes;
