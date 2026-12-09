import { useEffect, useRef } from "react";
import largeText from "../assets/void-braille.json?raw";
import smallText from "../assets/void-braille-small.json?raw";

/** A cell's dots, as Braille numbers them: a cell is two dots wide and four tall, each row's left bit and right. */
const BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

/**
 * The brand's Braille cube (brand/void-logo/ascii, its make-spinner.mjs) at a size: one loop of its tumble, held as the icon a
 * moment, then turning once and settling back. Each frame is its cells in order: their Braille characters, and their gray, 0
 * to 9. Its dots `pitch` apart, in CSS pixels; drawn as far as they ever reach, from the first column and row of dots they do.
 */
function cube(text: string, pitch: number) {
  const loop = JSON.parse(text) as { cols: number; rows: number; fps: number; frames: string[]; tones: string[] };
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const dots of loop.frames) {
    for (let k = 0; k < dots.length; k++) {
      const bits = dots.charCodeAt(k) - 0x2800;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 2; i++) {
          if (!(bits & BITS[j][i])) continue;
          const x = (k % loop.cols) * 2 + i;
          const y = Math.floor(k / loop.cols) * 4 + j;
          [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)];
        }
      }
    }
  }
  return { loop, pitch, left, top, width: (right - left + 1) * pitch, height: (bottom - top + 1) * pitch };
}

/**
 * Large, on the opening screen: the cube six cells tall (make-spinner's default), its dots 3 apart, 72 by 78. Small, where an
 * agent's at work: two and a half (--size 2.5), its dots 1.5 apart, 15 by 18.
 */
const LARGE = cube(largeText, 3);
const SMALL = cube(smallText, 1.5);

/**
 * A loader (docs/design.md, Braille cube): the Void cube in Braille dots, tumbling, drawn as the brand's page draws them
 * (ascii-canvas.js): round dots on an even grid, each cell as bright as its gray, in the color of what's around it. Still, as
 * the icon, for reduced motion.
 */
export function VoidBraille({ small = false }: { small?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const { loop, pitch, left, top, width, height } = small ? SMALL : LARGE;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const radius = pitch * 0.36;
    const draw = (at: number) => {
      const dots = loop.frames[at];
      const tones = loop.tones[at];
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = getComputedStyle(canvas).color;
      for (let k = 0; k < dots.length; k++) {
        const bits = dots.charCodeAt(k) - 0x2800;
        if (!bits) continue;
        ctx.globalAlpha = 0.25 + 0.75 * ((tones.charCodeAt(k) - 48) / 9);
        const x0 = (k % loop.cols) * 2 - left;
        const y0 = Math.floor(k / loop.cols) * 4 - top;
        ctx.beginPath();
        for (let j = 0; j < 4; j++) {
          for (let i = 0; i < 2; i++) {
            if (!(bits & BITS[j][i])) continue;
            const x = (x0 + i + 0.5) * pitch;
            const y = (y0 + j + 0.5) * pitch;
            ctx.moveTo(x + radius, y);
            ctx.arc(x, y, radius, 0, Math.PI * 2);
          }
        }
        ctx.fill();
      }
    };
    draw(0);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let at = 0;
    const timer = setInterval(() => draw((at = (at + 1) % loop.frames.length)), 1000 / loop.fps);
    return () => clearInterval(timer);
  }, [small]);
  const { width, height } = small ? SMALL : LARGE;
  return <canvas ref={ref} className="void-braille" style={{ width, height }} aria-hidden />;
}
