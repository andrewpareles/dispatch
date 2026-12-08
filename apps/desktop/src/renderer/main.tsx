// The design tokens and components first, so each screen's own styles (imported with it) place them.
import "./tokens.css";
import "./ui.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LucideProvider } from "lucide-react";
import { Tooltip } from "radix-ui";
import clsx from "clsx";
import { StrictMode, useEffect, useRef, useState, type ComponentType, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import type { SetupState } from "../shared/types";
import { api } from "./api";
import { App } from "./App";
import { ConfirmProvider } from "./ConfirmDialog";
import { onGettingStarted } from "./gettingStarted";
import { VoidBraille } from "./ui/VoidBraille";
import { accountQuery, stateKey, statusQuery } from "./queries";
import "./styles.css";

// Data only changes through our own calls, which update the cache; git status polls (see queries.ts).
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } },
});

document.documentElement.dataset.platform = api.platform;

/** How long the window waits for its projects' git status, at most, before it shows without it. */
const STATUS_WAIT = 4000;

/** Getting started (welcome/Welcome.tsx), loaded only for it. */
type WelcomeScreen = ComponentType<{ state: SetupState; onDone(): void }>;

/** Whether getting started shows rather than the app: known as soon as it starts reading. */
let firstRun = false;

/**
 * What the window first shows, read before it's drawn: on the first run, the Welcome screen; then the app's state, and its
 * projects' git status (their changes' line counts, their pull requests), each until it's read or fails, for a few seconds
 * at most. So the window shows with them, rather than with them coming in a moment after.
 */
async function readFirst(): Promise<{ welcome: WelcomeScreen; setup: SetupState } | null> {
  const setup = await api.setup().catch(() => null);
  firstRun = setup?.needed ?? false;
  const welcome = setup?.needed ? { welcome: (await import("./welcome/Welcome")).Welcome, setup } : null;
  // The GitHub account too: signed out, once the Welcome's done (if it shows), the window shows the page to sign in on rather
  // than the app.
  const account = queryClient.prefetchQuery(accountQuery);
  const state = await queryClient.fetchQuery({ queryKey: stateKey, queryFn: () => api.getState() }).catch(() => null);
  const statuses = Promise.allSettled((state?.projects ?? []).map((project) => queryClient.prefetchQuery(statusQuery(project.id))));
  await Promise.race([Promise.all([statuses, account]), new Promise((wait) => setTimeout(wait, STATUS_WAIT))]);
  return welcome;
}

/**
 * Getting started, until it's done; then the app (which asks to sign in to GitHub first, if need be). Signed out of Dispatch
 * (Settings › Account), getting started again.
 */
function Root({ welcome: first }: { welcome: { welcome: WelcomeScreen; setup: SetupState } | null }) {
  const [welcome, setWelcome] = useState(first);
  useEffect(
    () =>
      onGettingStarted((setup) => {
        void import("./welcome/Welcome").then(({ Welcome }) => setWelcome({ welcome: Welcome, setup }));
      }),
    [],
  );
  if (!welcome) return <App />;
  const Welcome = welcome.welcome;
  return <Welcome state={welcome.setup} onDone={() => setWelcome(null)} />;
}

/** How long what the window first shows may take to read before the loader fades in, so a quick start shows none. */
const LOADER_AFTER = 300;
/** Once the loader's there, how long it shows at least, so it never flashes; then how long it takes to fade out. */
const LOADER_AT_LEAST = 600;
const LOADER_FADE = 200;

// Read from the start, before anything's drawn.
const reading = readFirst().catch(() => null);

/**
 * The sidebar's width as the app will draw it: as last dragged (react-resizable-panels saves the layout, App's "sidebar", as
 * each panel's share of the window), else as it starts (App's sidebar Panel).
 */
function sidebarWidth(): number {
  try {
    const saved = JSON.parse(localStorage.getItem("react-resizable-panels:sidebar") ?? "null");
    if (typeof saved?.sidebar === "number") return Math.round((saved.sidebar / 100) * window.innerWidth);
  } catch {}
  return 264;
}

/** The window shows once (main.ts waits for it): the frame after next, by when this one's painted. */
let shown = false;
function showWindow(): void {
  if (shown) return;
  shown = true;
  requestAnimationFrame(() => requestAnimationFrame(() => api.windowDrawn()));
}

/**
 * What the window shows first (docs/design.md, Loading): the app once what it shows is read, the window showing with it. If
 * that takes a moment, meanwhile the loader: the window shows with the sidebar's column empty (but before the Welcome
 * screen) and the loader in the middle of the rest, fading in; once the app's read and drawn under it, and it's shown long
 * enough, it fades out to the app.
 */
function Boot() {
  const [read, setRead] = useState<{ welcome: { welcome: WelcomeScreen; setup: SetupState } | null } | null>(null);
  const [loading, setLoading] = useState<"not yet" | "shown" | "going" | "gone">("not yet");
  const since = useRef(0);
  useEffect(() => {
    let done = false;
    void reading.then((welcome) => {
      done = true;
      setRead({ welcome });
    });
    const later = setTimeout(() => {
      if (done) return;
      since.current = performance.now();
      setLoading("shown");
    }, LOADER_AFTER);
    return () => clearTimeout(later);
  }, []);
  useEffect(() => {
    if (read || loading === "shown") showWindow();
  }, [read, loading]);
  useEffect(() => {
    if (!read || loading !== "shown") return;
    const going = setTimeout(() => setLoading("going"), Math.max(0, LOADER_AT_LEAST - (performance.now() - since.current)));
    return () => clearTimeout(going);
  }, [read, loading]);
  useEffect(() => {
    if (loading !== "going") return;
    const gone = setTimeout(() => setLoading("gone"), LOADER_FADE);
    return () => clearTimeout(gone);
  }, [loading]);
  return (
    <>
      {read && <Root welcome={read.welcome} />}
      {(loading === "shown" || loading === "going") && (
        <div
          className={clsx("loading", loading === "going" && "going")}
          role="progressbar"
          aria-label="Loading"
          style={{ "--loading-sidebar": `${sidebarWidth()}px` } as CSSProperties}
        >
          {/* The Welcome screen to come has none. */}
          {!firstRun && <div className="loading-sidebar" />}
          <div className="loading-main">
            <span className="loading-mark">
              <VoidBraille />
            </span>
          </div>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Icons' lines 1.75 wide, finer than lucide's 2 (docs/design.md); an icon that sets its own keeps it. */}
      <LucideProvider strokeWidth={1.75}>
        {/* Tooltips have nothing to click, so close them as soon as the pointer leaves the trigger;
            otherwise one on a hover-only button can linger after the button hides. */}
        <Tooltip.Provider delayDuration={400} skipDelayDuration={200} disableHoverableContent>
          <ConfirmProvider>
            <Boot />
          </ConfirmProvider>
        </Tooltip.Provider>
      </LucideProvider>
    </QueryClientProvider>
  </StrictMode>,
);
