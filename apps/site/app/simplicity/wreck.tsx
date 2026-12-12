"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./simplicity.module.css";

/**
 * The crowded tool (clutter.tsx), giving out: once it's well in view it starts to smoke, a little, then more, and then it jolts
 * and a spring pops out of it, wobbling till it settles, sticking out (simplicity.module.css). With reduced motion, the spring's
 * there from the start and nothing moves.
 */
export default function Wreck({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setLive(true);
        seen.disconnect();
      },
      { threshold: 0.4 },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return (
    <div ref={ref} className={`${styles.wreck}${live ? ` ${styles.live}` : ""}`}>
      {children}
      <div className={styles.smoke} aria-hidden="true">
        {Array.from({ length: 10 }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <svg className={styles.spring} viewBox="0 0 26 76" aria-hidden="true">
        <defs>
          <linearGradient id="spring-steel" x1="0" x2="1">
            <stop offset="0" stopColor="#6b7280" />
            <stop offset="0.45" stopColor="#f3f4f6" />
            <stop offset="1" stopColor="#4b5563" />
          </linearGradient>
        </defs>
        <path d="M13 76 V68 L3 63 L23 56 L3 49 L23 42 L3 35 L23 28 L3 21 L23 14 L13 9 V4" fill="none" stroke="url(#spring-steel)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="13" cy="4" r="3" fill="#d1d5db" />
      </svg>
    </div>
  );
}
