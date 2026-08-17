import { defineConfig } from "vitest/config";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Injects a strict Content-Security-Policy into the built index.html only.
 * The BYOK web build keeps the user's Anthropic key in localStorage, so any
 * XSS is key theft (plan.md §2.3) — the production page must not be able to
 * load or send anything except to api.anthropic.com.
 *
 * Dev is exempt because Vite's HMR client needs inline scripts and websockets.
 */
function strictCsp(): Plugin {
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    // pdfjs and the aura canvas use blob:/data: for workers and images
    "worker-src 'self' blob:",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "connect-src 'self' https://api.anthropic.com",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
  return {
    name: "vibes:strict-csp",
    apply: "build",
    transformIndexHtml(html) {
      return html.replace(
        "<head>",
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`,
      );
    },
  };
}

export default defineConfig({
  plugins: [react(), strictCsp()],
  build: {
    target: "es2022",
    // BOARD view, pdf viewer and the audio engine are code-split via dynamic
    // import at the call sites; no extra config needed here.
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
