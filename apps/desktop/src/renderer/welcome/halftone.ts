// The Welcome screen's art, the brand's "Halftone, dark, through" (brand/void-logo/hero/halftone.js): the Void cube with
// the V through its volume, resampled into a grid of square dots, each sized by how bright the cube is under its cell, in a
// sparse sky of dots. It bleeds off the window's right edge and fades out toward the words, none of it under them or within
// 40 of them. Its inks are the theme's text colors (it's drawn in the dark theme), over the page's own background.
import { drawThrough, rng } from "./voidCore";

/** Where the cube sits in a window w×h (css px): its front corner and its edge, as in the brand's welcome screens. */
function layout(w: number, h: number) {
  const narrow = w < 860;
  const edge = narrow ? Math.min(h * 0.46, w * 0.6) : Math.min(h * 0.575, w * 0.37);
  // The whole right face shows (it carries the V and the asteroid); the cube bleeds off the top and bottom.
  return { edge, cx: narrow ? w - edge * 0.5 : w * 0.975 - edge * 0.866, cy: h * (narrow ? 0.64 : 0.54) };
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A token's color (#rrggbb) as its channels. */
function token(name: string): [number, number, number] {
  const hex = getComputedStyle(document.documentElement).getPropertyValue(name).trim().replace("#", "");
  const n = parseInt(hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Draws the art into the canvas, sized to a window w×h (css px) at dpr, fading out toward words ending at `copyRight` (css px). */
export function drawHalftone(canvas: HTMLCanvasElement, { w, h, dpr, copyRight }: { w: number; h: number; dpr: number; copyRight: number }): void {
  const W = Math.round(w * dpr);
  const H = Math.round(h * dpr);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const L = layout(w, h);
  const pitch = Math.max(4.5, w / 205) * dpr; // device px
  const cols = Math.ceil(W / pitch) + 1;
  const rows = Math.ceil(H / pitch) + 1;
  const k = 4; // samples per cell side

  // The cube, drawn in cell space at k samples per cell on a transparent ground: alpha is coverage.
  const sample = new OffscreenCanvas(cols * k, rows * k);
  const sctx = sample.getContext("2d", { willReadFrequently: true });
  if (!sctx) return;
  const s = (k * dpr) / pitch;
  drawThrough(sctx, {
    cx: L.cx * s,
    cy: L.cy * s,
    edge: L.edge * s,
    shadow: false,
    outline: true,
    grainCells: Math.min(330, L.edge * s * 1.05),
    hairlineWidth: 0.0062,
    hairlineColor: "rgba(255,255,255,1)",
    outlineColor: "rgba(255,255,255,0.9)",
    stars: 1100,
    transmit: 1,
  });
  const px = sctx.getImageData(0, 0, cols * k, rows * k).data;

  ctx.clearRect(0, 0, W, H);
  const ink0 = token("--faint"); // the faintest dots
  const ink1 = token("--text"); // the brightest
  const sky = `rgba(${ink1.join(",")},0.85)`;
  const rand = rng(11);
  // None of it under the words, nor within 40 of them; past that, it fades in over a tenth of the window.
  const fade0 = (copyRight + 40) * dpr;
  const fade1 = (copyRight + 40 + w * 0.1) * dpr;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      // the k×k block's average: brightness (over what's covered) and coverage
      let sum = 0;
      let cov = 0;
      for (let y = 0; y < k; y++) {
        let o = ((j * k + y) * cols * k + i * k) * 4;
        for (let x = 0; x < k; x++, o += 4) {
          const a = px[o + 3] / 255;
          cov += a;
          sum += px[o] * a; // premultiplied
        }
      }
      cov /= k * k;
      const x = i * pitch + pitch / 2;
      const y = j * pitch + pitch / 2;
      const fade = smoothstep(fade0, fade1, x);
      const r = rand();
      let area = 0;
      let tone = 0;
      if (cov > 0.01) {
        tone = Math.min(1, Math.max(0, (sum / (cov * k * k) - 14) / 120));
        area = cov * tone ** 0.9 * 0.82;
      }
      // the sky around it: a few dots
      const field = cov < 0.5 && r < 0.022 ? 0.03 + 0.25 * rand() ** 3 : 0;
      area = Math.max(area, field) * fade;
      if (area <= 0.0005) continue;
      const side = pitch * Math.sqrt(area);
      if (cov > 0.01 && tone > 0) {
        const t = smoothstep(0.15, 1, tone);
        ctx.fillStyle = `rgb(${ink0.map((c, n) => Math.round(c + (ink1[n] - c) * t)).join(",")})`;
      } else ctx.fillStyle = sky;
      ctx.fillRect(x - side / 2, y - side / 2, side, side);
    }
  }
}
