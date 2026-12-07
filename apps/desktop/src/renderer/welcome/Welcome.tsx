import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage } from "../api";
import { ErrorNote } from "../ErrorNote";
import { drawHalftone } from "./halftone";
import "./Welcome.css";

/**
 * The first run (docs/design.md, Layouts): Welcome to Dispatch, over the cube in dots with the V through it, and an email to
 * give. Continue keeps it, and the app opens.
 */
export function Welcome({ onDone }: { onDone(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const copy = useRef<HTMLElement>(null);
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  // The art, drawn for the window's size before it's first shown, and again as the window's resized or the theme's colors
  // change (its inks are the theme's).
  useLayoutEffect(() => {
    const el = root.current;
    const canvas = art.current;
    if (!el || !canvas) return;
    let drawn = "";
    let frame = 0;
    const draw = () => {
      const { width: w, height: h } = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const scheme = matchMedia("(prefers-color-scheme: dark)").matches;
      if (drawn === `${w}×${h}@${dpr} ${scheme}`) return;
      drawn = `${w}×${h}@${dpr} ${scheme}`;
      drawHalftone(canvas, { w, h, dpr, copyRight: copy.current?.getBoundingClientRect().right ?? 0 });
    };
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    draw();
    const resized = new ResizeObserver(later);
    resized.observe(el);
    const colors = matchMedia("(prefers-color-scheme: dark)");
    colors.addEventListener("change", later);
    return () => {
      resized.disconnect();
      colors.removeEventListener("change", later);
      cancelAnimationFrame(frame);
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    setError(null);
    api.finishSetup(email.trim()).then(onDone, (err: unknown) => {
      setSaving(false);
      setError(errorMessage(err));
    });
  };

  return (
    <div ref={root} className="welcome">
      <canvas ref={art} className="welcome-art" aria-hidden />
      <main ref={copy} className="welcome-copy">
        <h1>
          Welcome to
          <br />
          Dispatch
        </h1>
        <p>Write what you want as a spec, an item a line. Agents work through it, each in its own worktree.</p>
        <form className="welcome-form" onSubmit={submit} noValidate>
          <input
            className="input large"
            type="email"
            placeholder="Email"
            aria-label="Email"
            autoComplete="email"
            spellCheck={false}
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <button type="submit" className="button primary large" disabled={!valid || saving}>
            Continue
          </button>
        </form>
        {error && <ErrorNote className="welcome-error">{error}</ErrorNote>}
      </main>
    </div>
  );
}
