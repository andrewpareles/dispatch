"use client";

import { useEffect, useState } from "react";

/** The Void cube in five of its renderings (brand/void-logo), framed alike: the same mark at the same size, each on its own ground. */
const MARKS = [
  { src: "/marks/1-bit.svg", name: "1-bit", ground: "light" },
  { src: "/marks/engraving.svg", name: "engraving", ground: "light" },
  { src: "/marks/terminal-through.webp", name: "terminal, through", ground: "dark" },
  { src: "/marks/braille-through.webp", name: "braille, through", ground: "dark" },
  { src: "/marks/smoked-obsidian.webp", name: "smoked obsidian", ground: "light" },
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
    <button className="marks" type="button" onClick={next} aria-label={`The Void cube, ${MARKS[i].name}`} data-ground={MARKS[i].ground}>
      {MARKS.map((m, k) => (
        // every one is in the page from the start, so a cut never waits on a download
        <img key={m.src} src={m.src} alt="" width={180} height={180} hidden={k !== i} />
      ))}
    </button>
  );
}
