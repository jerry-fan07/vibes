import React from "react";
import { createRoot } from "react-dom/client";

// Self-hosted fonts (subsets ship with the bundle — no third-party requests)
import "@fontsource/newsreader/400.css";
import "@fontsource/newsreader/400-italic.css";
import "@fontsource/newsreader/500.css";
import "@fontsource/ibm-plex-mono/400.css";
import "@fontsource/ibm-plex-mono/500.css";

import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/aura.css";
import "./styles/transcript.css";
import "./styles/board.css";
import "./styles/walk.css";
import "./styles/evidence.css";
import "./styles/responsive.css";

import { App } from "./App";

if (new URLSearchParams(location.search).has("perf")) {
  void import("./perf/fpsMeter").then((m) => m.startFpsMeter());
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
