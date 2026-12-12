import { createRoot, hydrateRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";

const container = document.getElementById("root")!;

// scripts/prerender.mjs marks prerendered pages with data-prerendered="true".
// Those are hydrated; dist/spa.html (app routes) and the dev server have an
// empty #root and are rendered from scratch.
if (container.dataset.prerendered === "true" && container.firstElementChild) {
  hydrateRoot(container, <App />);
} else {
  createRoot(container).render(<App />);
}
