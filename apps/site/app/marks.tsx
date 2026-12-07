"use client";

import { useEffect, useRef, useState } from "react";
import { paint, pose } from "../lib/void/tumble.js";

/** Where the cube's middle is in an image, and how many of its pixels make one unit (the cube spans -1 to 1). */
type Place = { cx: number; cy: number; scale: number };
/** A film of the brand's (its dark ground made black, screened onto the page), as a square of size px, from rest to rest. */
type Clip = { video: string; size: number };
/** A still painted on a cube that tumbles (lib/void/tumble.js): the still drawn at w × h, and a drawing grid px a side. */
type Cube = { texture: string; w: number; h: number; t: Place; grid: number; o: Place; pixel?: boolean };
type Mark = { name: string; still: string; clip?: Clip; cube?: Cube };

/**
 * The Void cube in eight of its renderings (brand/void-logo), framed alike: each cube at rest 105 px across (0.70 of the
 * 150 px mark), in its middle. The films are the brand's own, cut to one go from rest back to rest, their first frames
 * their stills; the 1-bit and stipple cubes tumble as the terminal and braille ones do.
 */
const MARKS: Mark[] = [
  // the 1-bit still's 84 × 96 pixels, its cube's middle at (42.11, 48), in a 110-pixel square at (13, 7)
  { name: "1-bit", still: "/marks/1-bit.svg", cube: { texture: "/marks/1-bit.png", w: 84, h: 96, t: { cx: 42.11, cy: 48, scale: 27.22 }, grid: 110, o: { cx: 55.11, cy: 55, scale: 27.22 }, pixel: true } },
  // the stipple's 247.43 units drawn 300 px a side: its middle at (150, 150), 61.24 units to one (its edge 100)
  { name: "stipple", still: "/marks/stipple-on-dark.svg", cube: { texture: "/marks/stipple-on-dark.svg", w: 300, h: 300, t: { cx: 150, cy: 150, scale: 74.25 }, grid: 300, o: { cx: 150, cy: 150, scale: 74.25 } } },
  { name: "stardust, through", still: "/marks/stardust-through.webp", clip: { video: "/marks/stardust-through.mp4", size: 132 } },
  { name: "assembly, through", still: "/marks/assembly-through.webp", clip: { video: "/marks/assembly-through.mp4", size: 267 } },
  { name: "terminal, through", still: "/marks/terminal-through.webp", clip: { video: "/marks/terminal-through.mp4", size: 131 } },
  { name: "braille, through", still: "/marks/braille-through.webp", clip: { video: "/marks/braille-through.mp4", size: 131 } },
  { name: "obsidian at night", still: "/marks/obsidian-night.webp", clip: { video: "/marks/obsidian-night.mp4", size: 125 } },
  { name: "glass galaxy", still: "/marks/glass-galaxy.webp", clip: { video: "/marks/glass-galaxy.mp4", size: 131 } },
];

const SHUTTER = 3000; // ms a still shows before the cut to the next
const TUMBLE = 4600; // ms

/** Each still a cube tumbles with, as pixels, fetched once. */
const textures = new Map<string, Promise<ImageData>>();
function texture(c: Cube): Promise<ImageData> {
  let p = textures.get(c.texture);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const cv = document.createElement("canvas");
        cv.width = c.w;
        cv.height = c.h;
        const g = cv.getContext("2d")!;
        g.drawImage(img, 0, 0, c.w, c.h);
        resolve(g.getImageData(0, 0, c.w, c.h));
      };
      img.onerror = reject;
      img.src = c.texture;
    });
    textures.set(c.texture, p);
  }
  return p;
}

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A square of size px in the middle of the 150 px mark. */
const centered = (size: number) => ({ width: size, height: size, left: (150 - size) / 2, top: (150 - size) / 2 });

/**
 * A small mark that cuts from one rendering to the next every 3 s, in an order shuffled each visit. Clicked, the one
 * showing plays once, from rest back to rest, stays for half of that, and then the next comes up, to be clicked in turn.
 * With reduced motion nothing moves on its own.
 */
export default function Marks() {
  const [order, setOrder] = useState(MARKS);
  const [i, setI] = useState(0);
  // still: showing, clickable; starting: clicked, its first frame on the way; playing: moving
  const [phase, setPhase] = useState<"still" | "starting" | "playing">("still");
  const [dwell, setDwell] = useState(SHUTTER); // how long this still stays: half as long once it has played
  const [reduced, setReduced] = useState(false);
  const [tumbles, setTumbles] = useState(0); // a cube's clicks: each starts its tumble
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const canvas = useRef<HTMLCanvasElement>(null);
  const m = order[i];

  useEffect(() => {
    setReduced(matchMedia("(prefers-reduced-motion: reduce)").matches);
    setOrder(shuffled(MARKS));
  }, []);

  // played, it rests for half the usual time before the next
  const played = () => {
    setPhase("still");
    setDwell(SHUTTER / 2);
  };
  // it couldn't play: straight on to the next
  const next = () => {
    setPhase("still");
    setDwell(SHUTTER);
    setI((n) => (n + 1) % MARKS.length);
  };

  // still, the next one once its time is up
  useEffect(() => {
    if (phase !== "still" || reduced) return;
    const id = setTimeout(() => {
      setDwell(SHUTTER);
      setI((n) => (n + 1) % MARKS.length);
    }, dwell);
    return () => clearTimeout(id);
  }, [i, phase, dwell, reduced]);

  // the one showing gets ready to play at once: its film loads, or its still's pixels
  useEffect(() => {
    if (m.clip) videos.current.get(m.name)?.load();
    if (m.cube) texture(m.cube).catch(() => {});
  }, [m]);

  // a cube: its tumble on the canvas, from the still (painted before the still's hidden) back to it, then the next
  useEffect(() => {
    const c = m.cube;
    if (!tumbles || !c) return;
    let raf = 0;
    let gone = false;
    texture(c).then((tex) => {
      const g = canvas.current?.getContext("2d");
      if (gone || !g) return;
      const out = g.createImageData(c.grid, c.grid);
      const frames = (TUMBLE / 1000) * 15; // the 1-bit one steps at 15 a second
      const draw = (s: number) => {
        paint(out, c.o, tex, c.t, pose(c.pixel ? Math.floor(s * frames) / frames : s));
        g.putImageData(out, 0, 0);
      };
      draw(0);
      setPhase("playing");
      const t0 = performance.now();
      const step = (now: number) => {
        if (gone) return;
        const s = Math.min(1, (now - t0) / TUMBLE);
        draw(s);
        if (s < 1) raf = requestAnimationFrame(step);
        else played();
      };
      raf = requestAnimationFrame(step);
    }, next);
    return () => {
      gone = true;
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once a click, for the cube showing then
  }, [tumbles]);

  const play = () => {
    if (phase !== "still") return;
    setPhase("starting");
    if (m.cube) return setTumbles((n) => n + 1);
    const v = videos.current.get(m.name);
    if (!v) return next();
    v.currentTime = 0;
    v.play().catch(next);
  };

  return (
    <button type="button" className="marks" aria-label={`The Void cube, ${m.name}: play it`} aria-busy={phase !== "still"} onClick={play}>
      {order.map((k, n) => (
        // every one is in the page from the start, its still loaded, so a cut never waits on a download
        <span key={k.name} className="mark" hidden={n !== i}>
          {k.clip ? (
            <video
              ref={(v) => {
                if (v) videos.current.set(k.name, v);
                else videos.current.delete(k.name);
              }}
              className="mark-film"
              src={k.clip.video}
              poster={k.still}
              muted
              playsInline
              preload={n === i ? "auto" : "none"}
              style={centered(k.clip.size)}
              onPlaying={() => setPhase("playing")}
              onEnded={played}
            />
          ) : (
            <>
              <img src={k.still} alt="" width={150} height={150} hidden={n === i && phase === "playing"} />
              {n === i && phase !== "still" && <canvas ref={canvas} className={k.cube?.pixel ? "pixel" : undefined} width={k.cube?.grid} height={k.cube?.grid} />}
            </>
          )}
        </span>
      ))}
    </button>
  );
}
