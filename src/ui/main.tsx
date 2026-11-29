import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  applyAppearanceToDocument,
  readCachedAppearance,
} from "./lib/appearance";

const initialAppearance =
  window.initialAppearance ??
  readCachedAppearance() ??
  DEFAULT_APPEARANCE_PREFERENCES;

applyAppearanceToDocument(initialAppearance);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
