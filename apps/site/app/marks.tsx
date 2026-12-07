"use client";

import { useEffect, useState } from "react";

/**
 * The Void cube in six of its renderings (brand/void-logo), framed alike: each cube 0.70 of its frame wide, in the middle of
 * it, on nothing, so the page's dark shows through (the 1-bit one in its black mode: its black pixels, and the white of the
 * stars between them; the stipple, its dark one; the glass galaxy, its light as how much shows).
 */
const MARKS = [
  { src: "/marks/1-bit-black.svg", name: "1-bit" },
  { src: "/marks/stipple-on-dark.svg", name: "stipple" },
  { src: "/marks/terminal-through-on-dark.webp", name: "terminal, through" },
  { src: "/marks/braille-through-on-dark.webp", name: "braille, through" },
  { src: "/marks/smoked-obsidian-on-dark.webp", name: "smoked obsidian" },
  { src: "/marks/glass-galaxy-on-dark.webp", name: "glass galaxy" },
];

/** A small mark that cuts from one rendering to the next, with no transition, every 3 s (still, with reduced motion). */
export default function Marks() {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setI((n) => (n + 1) % MARKS.length), 3000);
    return () => clearInterval(id);
  }, []);
  return (
    <div className="marks" role="img" aria-label={`The Void cube, ${MARKS[i].name}`}>
      {MARKS.map((m, k) => (
        // every one is in the page from the start, so a cut never waits on a download
        <img key={m.src} src={m.src} alt="" width={150} height={150} hidden={k !== i} />
      ))}
    </div>
  );
}
