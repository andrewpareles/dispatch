"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The app's preview, a little big as it comes into view, settling to its size as the page scrolls it up: --settled goes from
 * 0, its top at the screen's foot, to 1, its top a fifth of the way down the screen (globals.css scales it by that). With
 * reduced motion, it's its size from the start.
 */
export default function Showcase({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const settle = () => {
      frame = 0;
      const top = el.getBoundingClientRect().top;
      const settled = Math.min(1, Math.max(0, (innerHeight - top) / (innerHeight * 0.8)));
      el.style.setProperty("--settled", settled.toFixed(4));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(settle);
    };
    settle();
    addEventListener("scroll", later, { passive: true });
    addEventListener("resize", later);
    return () => {
      removeEventListener("scroll", later);
      removeEventListener("resize", later);
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div ref={ref} className="showcase-frame">
      {children}
    </div>
  );
}
