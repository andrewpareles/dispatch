"use client";

import { useEffect, useRef, useState } from "react";

const FILM = "/marks/stardust.mp4";
const STILL = "/marks/stardust.webp"; // its first frame
const BOX = 100; // px: the mark's square
const SIZE = 88; // px: the film's square, its cube at rest 70 px across in the middle of the mark
const REST = 1500; // ms after it has played before a click plays it again

/**
 * The footer's mark: the Void cube as stardust (brand/void-logo/3d/particles-through.html), 100 px, its cube 0.70 of that
 * across. Clicked, it dissolves into a galaxy and gathers again, once: the brand's film, cut from rest back to rest. Its
 * ground is black: the still, and the film's frames as it plays, are drawn into a canvas and screened onto the page's
 * color there, so only their light shows, the film itself playing unseen under it. (Screened onto the page by CSS, its
 * black square could show in Safari on an iPhone.) Clicks while it plays and for 1.5 s after do nothing.
 */
export default function Stardust() {
  const [phase, setPhase] = useState<"still" | "playing" | "resting">("still");
  const canvas = useRef<HTMLCanvasElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const still = useRef<HTMLImageElement | null>(null);
  const ground = useRef("");
  const busy = useRef(false);
  const frame = useRef<number | null>(null);
  const shown = useRef(-1); // the film's time last drawn

  /** Draws `from` (the still, or the film's frame) into the canvas, screened onto the page's color. */
  const draw = (from: CanvasImageSource) => {
    const c = canvas.current;
    const context = c?.getContext("2d");
    if (!c || !context) return;
    context.imageSmoothingQuality = "high";
    context.globalCompositeOperation = "copy";
    context.drawImage(from, 0, 0, c.width, c.height);
    context.globalCompositeOperation = "screen";
    context.fillStyle = ground.current;
    context.fillRect(0, 0, c.width, c.height);
  };

  const stopFrames = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  /** Each new frame of the film into the canvas, as it plays. */
  const frames = () => {
    const v = video.current;
    frame.current = null;
    if (!v || !busy.current || v.ended) return;
    if (v.readyState >= v.HAVE_CURRENT_DATA && !v.seeking && v.currentTime !== shown.current) {
      shown.current = v.currentTime;
      draw(v);
    }
    frame.current = requestAnimationFrame(frames);
  };

  // The canvas at the screen's resolution, then the still in it once it's loaded.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = c.height = Math.round(SIZE * (window.devicePixelRatio || 1));
    ground.current = getComputedStyle(c).getPropertyValue("--bg");
    let gone = false;
    const image = new Image();
    image.src = STILL;
    image.decode().then(
      () => {
        if (gone) return;
        still.current = image;
        if (!busy.current) draw(image);
      },
      () => {},
    );
    return () => {
      gone = true;
      busy.current = false;
      stopFrames();
    };
  }, []);

  useEffect(() => {
    if (phase !== "resting") return;
    const id = setTimeout(() => {
      busy.current = false;
      setPhase("still");
    }, REST);
    return () => clearTimeout(id);
  }, [phase]);

  const rest = () => {
    stopFrames();
    if (still.current) draw(still.current);
  };

  const reset = () => {
    rest();
    busy.current = false;
    setPhase("still");
  };

  const play = () => {
    const v = video.current;
    if (busy.current || !v) return;
    busy.current = true;
    shown.current = -1;
    setPhase("playing");
    v.currentTime = 0;
    v.play().then(() => {
      stopFrames();
      frame.current = requestAnimationFrame(frames);
    }, reset);
  };

  return (
    <button type="button" className="mark" aria-label="The Void cube, as stardust: play it" aria-busy={phase !== "still"} onClick={play}>
      <span className="mark-media" style={{ width: SIZE, height: SIZE, left: (BOX - SIZE) / 2, top: (BOX - SIZE) / 2 }}>
        <video
          ref={video}
          className="mark-film"
          src={FILM}
          muted
          playsInline
          preload="auto"
          onError={reset}
          onEnded={() => {
            rest();
            setPhase("resting");
          }}
        />
        <canvas ref={canvas} className="mark-canvas" aria-hidden="true" />
      </span>
    </button>
  );
}
