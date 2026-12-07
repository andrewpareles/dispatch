"use client";

import { useEffect, useRef } from "react";

/**
 * The hero's backdrop: the sky and the cube (lib/void/monolith.js), loaded in the browser only. On a wide screen the
 * cube's top is level with the top of the copy's name, its capitals.
 */
export default function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stop = () => {};
    let gone = false;
    import("../lib/void/monolith.js").then(({ mountMonolith }) => {
      const canvas = ref.current;
      const name = document.querySelector<HTMLElement>(".copy h1");
      if (gone || !canvas) return;
      const caps = name ? 0.25 * parseFloat(getComputedStyle(name).fontSize) : 0; // its capitals' top, under its line's
      stop = mountMonolith(canvas, { topAt: () => (name ? name.getBoundingClientRect().top - canvas.getBoundingClientRect().top + caps : null) });
    });
    return () => {
      gone = true;
      stop();
    };
  }, []);
  return <canvas ref={ref} className="sky" aria-hidden="true" />;
}
