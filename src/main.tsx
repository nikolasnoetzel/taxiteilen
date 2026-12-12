import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App.tsx";
import { canHydrate } from "./hydration";
import "./index.css";

const container = document.getElementById("root")!;

// scripts/prerender.mjs marks prerendered pages with data-prerendered="true"
// and the path they were rendered for (data-path). Those are hydrated when
// the client renders the same page (see src/hydration.ts); dist/spa.html (app
// routes), the dev server and HTML served under another path (/AGB gets
// 404.html) are rendered from scratch.
if (
  container.dataset.prerendered === "true" &&
  container.firstElementChild &&
  canHydrate(container.dataset.path, window.location.pathname)
) {
  hydrateRoot(container, <App />);
} else {
  container.replaceChildren();
  createRoot(container).render(<App />);
}
