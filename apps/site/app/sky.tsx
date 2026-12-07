"use client";

import { useEffect, useRef } from "react";

/** The hero's backdrop: the sky and the glass cube (lib/void/monolith.js), loaded in the browser only. */
export default function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stop = () => {};
    let gone = false;
    import("../lib/void/monolith.js").then(({ mountMonolith }) => {
      if (!gone && ref.current) stop = mountMonolith(ref.current);
    });
    return () => {
      gone = true;
      stop();
    };
  }, []);
  return <canvas ref={ref} className="sky" aria-hidden="true" />;
}
