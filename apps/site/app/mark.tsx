"use client";

import { useEffect, useRef, useState } from "react";

const FILM = "/marks/stardust.mp4";
const STILL = "/marks/stardust.webp"; // its first frame
const SIZE = 132; // px: the film's square, its cube at rest 105 px across in the middle of the 150 px mark
const REST = 1500; // ms after it has played before a click plays it again

/**
 * The footer's mark: the Void cube as stardust (brand/void-logo/3d/particles-through.html), 150 px, its cube 0.70 of that
 * across. Clicked, it dissolves into a galaxy and gathers again, once: the brand's film, cut from rest back to rest, its
 * ground black and screened onto the page. Clicks while it plays and for 1.5 s after do nothing.
 */
export default function Stardust() {
  // still: clickable; playing: from the click until it ends; resting: just played
  const [phase, setPhase] = useState<"still" | "playing" | "resting">("still");
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (phase !== "resting") return;
    const id = setTimeout(() => setPhase("still"), REST);
    return () => clearTimeout(id);
  }, [phase]);

  const play = () => {
    const v = video.current;
    if (phase !== "still" || !v) return;
    setPhase("playing");
    v.currentTime = 0;
    v.play().catch(() => setPhase("still"));
  };

  return (
    <button type="button" className="mark" aria-label="The Void cube, as stardust: play it" aria-busy={phase !== "still"} onClick={play}>
      <video
        ref={video}
        className="mark-film"
        src={FILM}
        poster={STILL}
        muted
        playsInline
        preload="auto"
        style={{ width: SIZE, height: SIZE, left: (150 - SIZE) / 2, top: (150 - SIZE) / 2 }}
        onEnded={() => setPhase("resting")}
      />
    </button>
  );
}
