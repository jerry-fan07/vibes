/**
 * Aura controller — plan.md §5.2.
 *
 * Owns two rendering paths and nothing else:
 *
 *  · Baseline (no signal): four pre-composed CSS layers. This module writes a
 *    single `data-aura-state` attribute; aura.css does the rest. There is
 *    literally no JS on this path after mount.
 *
 *  · Reactive (a signal is set): one 240×160 canvas CSS-scaled to fill, with
 *    one rAF loop drawing 5 radial-gradient fills per frame (~38k pixels).
 *    The loop writes exactly one CSS variable on the root (`--level`), plus
 *    `--centroid` every third frame. No per-element style writes.
 *
 * Never touches `filter`, `width`, `top`, `box-shadow`, or blend modes.
 */

import type { AuraState } from "../lib/types";
import type { AuraController, AuraSignal } from "./types";

const CANVAS_W = 240;
const CANVAS_H = 160;

/** Fallbacks matching tokens.css, used if the tokens have not parsed yet. */
const FALLBACK_PALETTE: Record<AuraState, [string, string]> = {
  idle: ["#dfe5e3", "#e9e3d8"],
  listening: ["#c9d6dd", "#dfd9ce"],
  thinking: ["#cfc3dc", "#e2cdb9"],
  settled: ["#e8d3b8", "#dfc9c2"],
};

/** Which token pair each state pulls from. */
const TOKEN_VARS: Record<AuraState, [string, string]> = {
  idle: ["--aura-calm-a", "--aura-calm-b"],
  listening: ["--aura-listen-a", "--aura-listen-b"],
  thinking: ["--aura-think-a", "--aura-think-b"],
  settled: ["--aura-warm-a", "--aura-warm-b"],
};

type RGB = [number, number, number];

function parseHex(value: string, fallback: string): RGB {
  const hex = (value || "").trim() || fallback;
  const m = /^#?([0-9a-f]{6})$/i.exec(hex) ?? /^#?([0-9a-f]{6})$/i.exec(fallback);
  if (!m) return [222, 222, 216];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Blob layout in the 240×160 field: mostly upper half and edges. */
const BLOBS: {
  x: number;
  y: number;
  r: number;
  alpha: number;
  /** How much of palette B (vs A) this blob leans toward. */
  mix: number;
  /** Drift phase/speed, in radians and radians-per-second. */
  px: number;
  py: number;
  sx: number;
  sy: number;
}[] = [
  { x: 0.16, y: 0.14, r: 0.62, alpha: 0.5, mix: 0.0, px: 0.0, py: 1.7, sx: 0.037, sy: 0.029 },
  { x: 0.82, y: 0.08, r: 0.54, alpha: 0.46, mix: 1.0, px: 2.1, py: 0.4, sx: 0.031, sy: 0.041 },
  { x: 0.5, y: 0.3, r: 0.7, alpha: 0.38, mix: 0.45, px: 4.0, py: 2.6, sx: 0.023, sy: 0.019 },
  { x: 0.06, y: 0.62, r: 0.42, alpha: 0.3, mix: 0.7, px: 1.2, py: 3.3, sx: 0.043, sy: 0.026 },
  { x: 0.95, y: 0.7, r: 0.44, alpha: 0.28, mix: 0.2, px: 5.1, py: 1.1, sx: 0.027, sy: 0.035 },
];

export function createAuraController(): AuraController {
  let container: HTMLElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx2d: CanvasRenderingContext2D | null = null;
  let rafId = 0;
  let state: AuraState = "idle";
  let signal: AuraSignal | null = null;

  // Smoothed audio drivers.
  let level = 0;
  let centroid = 0.5;
  let frame = 0;
  let lastDraw = 0;

  // Palette actually being painted, eased toward the current state's tokens so
  // a state change during the reactive path does not hard-cut colour.
  let palA: RGB = [223, 229, 227];
  let palB: RGB = [233, 227, 216];
  const targets: Record<AuraState, [RGB, RGB]> = {
    idle: [[223, 229, 227], [233, 227, 216]],
    listening: [[201, 214, 221], [223, 217, 206]],
    thinking: [[207, 195, 220], [226, 205, 185]],
    settled: [[232, 211, 184], [223, 201, 194]],
  };

  const reduceMotion =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;

  function readPalettes(): void {
    if (typeof window === "undefined") return;
    const cs = getComputedStyle(document.documentElement);
    (Object.keys(TOKEN_VARS) as AuraState[]).forEach((s) => {
      const [va, vb] = TOKEN_VARS[s];
      const [fa, fb] = FALLBACK_PALETTE[s];
      targets[s] = [
        parseHex(cs.getPropertyValue(va), fa),
        parseHex(cs.getPropertyValue(vb), fb),
      ];
    });
    palA = targets[state][0].slice() as RGB;
    palB = targets[state][1].slice() as RGB;
  }

  function makeLayer(name: string): HTMLDivElement {
    const el = document.createElement("div");
    el.className = `aura-layer aura-layer--${name}`;
    el.setAttribute("aria-hidden", "true");
    return el;
  }

  function ensureCanvas(): void {
    if (!container || canvas) return;
    const el = document.createElement("canvas");
    // Exactly 240×160 device pixels. Never scaled by devicePixelRatio — the
    // cheap bilinear upscale is the whole point.
    el.width = CANVAS_W;
    el.height = CANVAS_H;
    el.className = "aura-canvas";
    el.setAttribute("aria-hidden", "true");
    container.appendChild(el);
    canvas = el;
    ctx2d = el.getContext("2d", { alpha: true });
  }

  function draw(now: number): void {
    const c = ctx2d;
    if (!c) return;

    const reduced = reduceMotion?.matches === true;
    const raw = signal ? signal() : null;

    // Ease level/centroid. Slower attack under reduced motion.
    const k = reduced ? 0.35 : 0.16;
    const targetLevel = raw ? Math.max(0, Math.min(1, raw.level)) : 0;
    const targetCentroid = raw ? Math.max(0, Math.min(1, raw.centroid)) : 0.5;
    level += (targetLevel - level) * k;
    centroid += (targetCentroid - centroid) * (k * 0.5);

    // Ease the palette toward the current state's tokens (6 mults/frame).
    const [ta, tb] = targets[state];
    for (let i = 0; i < 3; i++) {
      palA[i] = lerp(palA[i], ta[i], 0.05);
      palB[i] = lerp(palB[i], tb[i], 0.05);
    }

    const t = reduced ? 0 : now / 1000;
    c.clearRect(0, 0, CANVAS_W, CANVAS_H);

    for (let i = 0; i < BLOBS.length; i++) {
      const b = BLOBS[i];
      // Centroid pushes the mix toward the brighter/darker end of the pair.
      const mix = Math.max(0, Math.min(1, b.mix * 0.6 + centroid * 0.4));
      const r = Math.round(lerp(palA[0], palB[0], mix));
      const g = Math.round(lerp(palA[1], palB[1], mix));
      const bl = Math.round(lerp(palA[2], palB[2], mix));

      const x = (b.x + Math.sin(t * b.sx * 6.283 + b.px) * 0.045) * CANVAS_W;
      const y = (b.y + Math.cos(t * b.sy * 6.283 + b.py) * 0.04) * CANVAS_H;
      const radius = b.r * CANVAS_H * (0.78 + level * 0.55);
      const alpha = b.alpha * (0.5 + level * 0.75);

      const grad = c.createRadialGradient(x, y, 0, x, y, radius);
      grad.addColorStop(0, `rgba(${r},${g},${bl},${alpha.toFixed(3)})`);
      grad.addColorStop(0.45, `rgba(${r},${g},${bl},${(alpha * 0.42).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r},${g},${bl},0)`);
      c.fillStyle = grad;
      // Fill only the blob's bounding box (clipped by the canvas) rather than
      // the whole field — keeps the per-frame pixel count near the budget.
      const x0 = Math.max(0, x - radius);
      const y0 = Math.max(0, y - radius);
      const x1 = Math.min(CANVAS_W, x + radius);
      const y1 = Math.min(CANVAS_H, y + radius);
      if (x1 > x0 && y1 > y0) c.fillRect(x0, y0, x1 - x0, y1 - y0);
    }

    // Exactly one CSS variable per frame on the root; centroid every third.
    const root = document.documentElement;
    root.style.setProperty("--level", level.toFixed(3));
    if (frame % 3 === 0) {
      root.style.setProperty("--centroid", centroid.toFixed(3));
    }
    frame++;
  }

  function loop(now: number): void {
    rafId = requestAnimationFrame(loop);
    // Reduced motion drops to ~10fps rather than stopping — the field still
    // reflects audio, it just does not shimmer.
    if (reduceMotion?.matches === true && now - lastDraw < 100) return;
    lastDraw = now;
    draw(now);
  }

  function startLoop(): void {
    if (rafId) return;
    lastDraw = 0;
    rafId = requestAnimationFrame(loop);
  }

  function stopLoop(): void {
    if (!rafId) return;
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function clearVars(): void {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.style.removeProperty("--level");
    root.style.removeProperty("--centroid");
  }

  const controller: AuraController = {
    mount(next: HTMLElement) {
      if (container === next) return;
      if (container) controller.unmount();

      container = next;
      container.classList.add("aura");
      container.setAttribute("aria-hidden", "true");
      container.dataset.auraState = state;
      container.dataset.auraMode = signal ? "reactive" : "baseline";

      container.appendChild(makeLayer("calm"));
      container.appendChild(makeLayer("listen"));
      container.appendChild(makeLayer("think"));
      container.appendChild(makeLayer("warm"));

      readPalettes();

      if (signal) {
        ensureCanvas();
        startLoop();
      }
    },

    unmount() {
      stopLoop();
      clearVars();
      if (canvas) {
        canvas.remove();
        canvas = null;
        ctx2d = null;
      }
      if (container) {
        container.querySelectorAll(".aura-layer").forEach((el) => el.remove());
        container.classList.remove("aura");
        delete container.dataset.auraState;
        delete container.dataset.auraMode;
        container = null;
      }
      level = 0;
      centroid = 0.5;
      frame = 0;
    },

    setState(next: AuraState) {
      if (next === state) return;
      state = next;
      // Baseline path: this attribute write is the entire state change. CSS
      // crossfades the layers; no JS runs again until the next transition.
      if (container) container.dataset.auraState = state;
    },

    setSignal(next: AuraSignal | null) {
      signal = next;
      if (!container) return;

      if (next) {
        ensureCanvas();
        container.dataset.auraMode = "reactive";
        startLoop();
      } else {
        stopLoop();
        clearVars();
        container.dataset.auraMode = "baseline";
        if (canvas) {
          canvas.remove();
          canvas = null;
          ctx2d = null;
        }
        level = 0;
        centroid = 0.5;
      }
    },
  };

  return controller;
}
