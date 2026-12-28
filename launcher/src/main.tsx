import { createRoot } from "react-dom/client";
import "@fontsource/cinzel-decorative/700.css";
import "@fontsource/forum/latin-400.css";
import "@fontsource/marcellus/latin-400.css";
import "@fontsource/alegreya-sans/latin-400.css";
import "@fontsource/alegreya-sans/latin-500.css";
import "@fontsource/alegreya-sans/latin-700.css";
import "./styles.css";
import App from "./App";
import { applyBranding } from "./branding";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";

applyBranding();
createRoot(document.getElementById("root")!).render(
  // StrictMode no se usa a propósito: en desarrollo monta/desmonta los efectos
  // dos veces y deja el segundo Viewer WebGL sin contexto sobre el mismo canvas.
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
