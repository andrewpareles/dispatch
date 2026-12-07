"use client";

import { useEffect, useState } from "react";

/**
 * The Void cube in five of its renderings (brand/void-logo), framed alike: the same mark at the same size, each in light ink
 * on nothing, so the page's dark shows through.
 */
const MARKS = [
  { src: "/marks/1-bit-on-dark.svg", name: "1-bit" },
  { src: "/marks/engraving-on-dark.svg", name: "engraving" },
  { src: "/marks/terminal-through-on-dark.webp", name: "terminal, through" },
  { src: "/marks/braille-through-on-dark.webp", name: "braille, through" },
  { src: "/marks/smoked-obsidian-on-dark.webp", name: "smoked obsidian" },
];

/** A small mark that cuts from one rendering to the next, with no transition; a click cuts to the next one. */
export default function Marks() {
  const [i, setI] = useState(0);
  const next = () => setI((n) => (n + 1) % MARKS.length);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(next, 1600);
    return () => clearInterval(id);
  }, [i]);
  return (
    <button className="marks" type="button" onClick={next} aria-label={`The Void cube, ${MARKS[i].name}`}>
      {MARKS.map((m, k) => (
        // every one is in the page from the start, so a cut never waits on a download
        <img key={m.src} src={m.src} alt="" width={150} height={150} hidden={k !== i} />
      ))}
    </button>
  );
}
