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
import ScrollToTop from "./components/ScrollToTop.tsx";
// App pages: only rendered client-side (dist/spa.html). Imported eagerly on
// purpose: with React.lazy a page can mount after the auth state has already
// resolved, and Dashboard calls navigate() during its first render (a no-op in
// React Router), so a signed-out /dashboard stayed blank instead of going to
// /auth. Split them into chunks only after such pages navigate in an effect.
import SearchResults from "./pages/SearchResults.tsx";
import CreateRide from "./pages/CreateRide.tsx";
import RideDetail from "./pages/RideDetail.tsx";
import Dashboard from "./pages/Dashboard.tsx";
import Konto from "./pages/Konto.tsx";
import Admin from "./pages/Admin.tsx";
import Auth from "./pages/Auth.tsx";
import AuthConfirm from "./pages/AuthConfirm.tsx";
import StripeOnboarding from "./pages/StripeOnboarding.tsx";
import ResetPassword from "./pages/ResetPassword.tsx";

// Client-only app routes; the list lives in src/app-paths.ts (also used by DocumentHead and main.tsx).
export { APP_ROUTE_PATHS } from "./app-paths";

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
    <Route caseSensitive path="/impressum" element={<Impressum />} />
    <Route caseSensitive path="/flughafen" element={<AirportsIndex />} />
    <Route caseSensitive path="/flughafen/:airport" element={<AirportPage />} />
    <Route caseSensitive path="/flughafen/:airport/:city" element={<RoutePage />} />
    <Route caseSensitive path="/so-funktionierts" element={<HowItWorks />} />
    <Route caseSensitive path="/faq" element={<FaqPage />} />
    <Route caseSensitive path="/ueber-uns" element={<AboutPage />} />
    <Route caseSensitive path="/ratgeber/nachts-gelandet-kein-anschluss" element={<NightGuide />} />
    <Route caseSensitive path="/bildnachweise" element={<PhotoCredits />} />

    {/* Client-only app pages (served from dist/spa.html) */}
    <Route path="/suche" element={<SearchResults />} />
    <Route path="/search" element={<Navigate to="/suche" replace />} />
    <Route path="/fahrt-erstellen" element={<CreateRide />} />
    <Route path="/fahrt/:id" element={<RideDetail />} />
    <Route path="/dashboard" element={<Dashboard />} />
    <Route path="/konto" element={<Konto />} />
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
