import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { WIDGET_SCHEME } from "../shared/widget";
import "./Widget.css";

/** The app's colors and fonts a visual is given, as CSS variables of the same names, so it fits the app, light or dark. */
const TOKENS = ["bg", "sidebar", "bubble", "text", "muted", "faint", "border", "accent", "on-accent", "busy", "added", "removed", "danger", "ui-font"];

const dark = matchMedia("(prefers-color-scheme: dark)");
const onTheme = (change: () => void) => {
  dark.addEventListener("change", change);
  return () => dark.removeEventListener("change", change);
};

/**
 * A visual an agent drew (its show_widget tool): its HTML or SVG, in a page of its own, with the app's colors and fonts as
 * CSS variables (drawn again as the app goes light or dark), in a sandboxed frame as tall as what's in it. The page comes
 * from its own scheme (see main.ts), with its own content security policy: its scripts run, libraries only from a few CDNs,
 * and it reaches nothing else. A link clicked in it opens as one in the app does (beside the chat; ⌘-clicked, outside).
 */
export function Widget({ html }: { html: string }) {
  const remote = useContext(Remote);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  const theme = useSyncExternalStore(onTheme, () => dark.matches);
  const src = useMemo(() => {
    const root = getComputedStyle(document.documentElement);
    const tokens = TOKENS.map((name) => `--${name}: ${root.getPropertyValue(`--${name}`).trim()};`).join(" ");
    return `${WIDGET_SCHEME}://page/?${new URLSearchParams({ html, tokens, theme: theme ? "dark" : "light" })}`;
  }, [html, theme]);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const { height: tall, link, outside } = (event.data ?? {}) as { height?: unknown; link?: unknown; outside?: unknown };
      if (typeof tall === "number" && Number.isFinite(tall)) setHeight(Math.ceil(tall));
      if (typeof link === "string") window.dispatchEvent(new CustomEvent("dispatch:open-link", { detail: { url: link, outside: outside === true } }));
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  if (remote) return null;
  return <iframe ref={frame} className="widget" title="Visual" sandbox="allow-scripts" src={src} style={{ height }} />;
}

/**
 * Inside someone else's task (RemoteTask), what's shown came from them, not from an agent here: its visuals aren't drawn, as
 * their scripts could open links in the app, or tell them who's looking.
 */
export const Remote = createContext(false);
