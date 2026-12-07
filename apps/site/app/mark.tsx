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
  // Keep the still visible while the browser seeks and decodes the first frame.
  const [phase, setPhase] = useState<"still" | "starting" | "playing" | "resting">("still");
  const [showFilm, setShowFilm] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const busy = useRef(false);
  const frame = useRef<number | null>(null);
  const paint = useRef<number | null>(null);

  const cancelReveal = () => {
    if (frame.current !== null) video.current?.cancelVideoFrameCallback(frame.current);
    if (paint.current !== null) cancelAnimationFrame(paint.current);
    frame.current = null;
    paint.current = null;
  };

  useEffect(() => () => {
    busy.current = false;
    cancelReveal();
  }, []);

  useEffect(() => {
    if (phase !== "resting") return;
    const id = setTimeout(() => {
      busy.current = false;
      setPhase("still");
    }, REST);
    return () => clearTimeout(id);
  }, [phase]);

  const reset = () => {
    cancelReveal();
    busy.current = false;
    setShowFilm(false);
    setPhase("still");
  };

  const reveal = () => {
    const v = video.current;
    if (!v || !busy.current || phase !== "starting") return;
    cancelReveal();
    const ready = () => {
      frame.current = null;
      paint.current = null;
      if (!busy.current || v.paused || v.ended) return;
      setShowFilm(true);
      setPhase("playing");
    };
    if (typeof v.requestVideoFrameCallback === "function") {
      frame.current = v.requestVideoFrameCallback(ready);
    } else {
      // Older browsers: the playing event confirms data is available; allow it to paint first.
      paint.current = requestAnimationFrame(() => {
        paint.current = requestAnimationFrame(ready);
      });
    }
  };

  const play = () => {
    const v = video.current;
    if (busy.current || !v) return;
    busy.current = true;
    cancelReveal();
    setShowFilm(false);
    setPhase("starting");
    // Put the still back before resetting a previously played video to its first frame.
    paint.current = requestAnimationFrame(() => {
      paint.current = null;
      v.currentTime = 0;
      v.play().catch(reset);
    });
  };

  return (
    <button type="button" className="mark" aria-label="The Void cube, as stardust: play it" aria-busy={phase !== "still"} onClick={play}>
      <span className="mark-media" style={{ width: SIZE, height: SIZE, left: (150 - SIZE) / 2, top: (150 - SIZE) / 2 }}>
        <video
          ref={video}
          className="mark-film"
          src={FILM}
          poster={STILL}
          muted
          playsInline
          preload="auto"
          onPlaying={reveal}
          onError={reset}
          onEnded={() => {
            cancelReveal();
            setPhase("resting");
          }}
        />
        <img className="mark-still" src={STILL} alt="" aria-hidden="true" data-playing={showFilm} />
      </span>
    </button>
  );
}
