import { useEffect, useRef } from "react";
import loopText from "../assets/void-braille.json?raw";

/**
 * The brand's Braille cube (brand/void-logo/ascii, its make-spinner.mjs): one loop of its tumble, held as the icon a moment,
 * then turning once and settling back. Each frame is its cells in order: their Braille characters, and their gray, 0 to 9.
 */
const loop = JSON.parse(loopText) as { cols: number; rows: number; fps: number; frames: string[]; tones: string[] };

/** The dots' pitch, in CSS pixels: a cell is two dots wide and four tall, as Braille's are. */
const PITCH = 3;
const BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

/**
 * A loader (docs/design.md, Braille cube): the Void cube in Braille dots, tumbling, drawn as the brand's page draws them
 * (ascii-canvas.js): round dots on an even grid, each cell as bright as its gray, in the color of what's around it. Still, as
 * the icon, for reduced motion.
 */
export function VoidBraille() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const width = loop.cols * PITCH * 2;
    const height = loop.rows * PITCH * 4;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const radius = PITCH * 0.36;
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
        const x0 = (k % loop.cols) * PITCH * 2;
        const y0 = Math.floor(k / loop.cols) * PITCH * 4;
        ctx.beginPath();
        for (let j = 0; j < 4; j++) {
          for (let i = 0; i < 2; i++) {
            if (!(bits & BITS[j][i])) continue;
            const x = x0 + (i + 0.5) * PITCH;
            const y = y0 + (j + 0.5) * PITCH;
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
  }, []);
  return <canvas ref={ref} className="void-braille" style={{ width: loop.cols * PITCH * 2, height: loop.rows * PITCH * 4 }} aria-hidden />;
}
