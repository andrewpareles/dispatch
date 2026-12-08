import { useQuery } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import type { GitHubAccount, SetupState } from "../../shared/types";
import { api, errorMessage } from "../api";
import { ErrorNote } from "../ErrorNote";
import { accountQuery } from "../queries";
import { useGitHubSignIn } from "../SignIn";
import { VoidBraille } from "../ui/VoidBraille";
import { drawHalftone } from "./halftone";
import "../SignIn.css";
import "./Welcome.css";

/**
 * Step 3, AI connections: the Plugins page's ConnectStep (plugins/ConnectStep.tsx), where the app has it; it calls `onDone`
 * once what's chosen is brought over, or skipped. Found as the app's built: without it, the step's left out.
 */
const connectStep = Object.values(import.meta.glob<{ ConnectStep: ComponentType<{ onDone(): void }> }>("../plugins/ConnectStep.tsx"))[0];

/**
 * Getting started (docs/design.md, Layouts), before the app opens, a step at a time, each skipped once it's done. 1, a
 * Dispatch account, with Google: the first screen, over the cube in dots with the V through it; 2, GitHub (as the app signs
 * in to it); 3, AI connections, where the app has them; 4, whether to share usage data, each of these in a column in the
 * window's middle under the Braille cube. Then the app.
 */
export function Welcome({ state: first, onDone }: { state: SetupState; onDone(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const copy = useRef<HTMLElement>(null);
  const [state, setState] = useState(first);
  const github = useQuery(accountQuery).data;
  const [Connect, setConnect] = useState<ComponentType<{ onDone(): void }> | null>(null);
  useEffect(() => {
    if (!connectStep || state.connectionsDone) return;
    // Not loaded, the step's skipped this time rather than holding up the rest.
    connectStep().then(
      (loaded) => setConnect(() => loaded.ConnectStep),
      () => setState((now) => ({ ...now, connectionsDone: true })),
    );
  }, []);
  // The steps in order, each with whether it's done; undefined, not known yet (GitHub's account, being read).
  const steps: [string, boolean | undefined][] = [
    ["account", !!state.email],
    ["github", github?.signedIn],
    ["connections", !connectStep || state.connectionsDone || (Connect ? false : undefined)],
    ["usage", state.usageAsked],
  ];
  const next = steps.find(([, done]) => done !== true);
  const step = !next ? "done" : next[1] === undefined ? null : next[0];
  useEffect(() => {
    if (step === "done") onDone();
  }, [step]);
  const landing = step === "account";

  // The first screen's art, drawn for the window's size as it shows, and again as the window's resized or the theme's colors
  // change (its inks are the theme's).
  useLayoutEffect(() => {
    const el = root.current;
    const canvas = art.current;
    if (!landing || !el || !canvas) return;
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
  }, [landing]);

  return (
    <div ref={root} className={landing ? "welcome landing" : "welcome"}>
      {landing && <canvas ref={art} className="welcome-art" aria-hidden />}
      <main ref={copy} className={step === "connections" ? "welcome-copy wide" : "welcome-copy"}>
        {landing ? (
          <AccountStep onSignedIn={setState} />
        ) : (
          <>
            <div className="welcome-logo">
              <VoidBraille still pitch={2} />
            </div>
            {step === "github" && github && <GitHubStep account={github} />}
            {step === "connections" && Connect && (
              <div className="welcome-connections">
                <Connect onDone={() => void api.finishConnections().then(setState, () => setState({ ...state, connectionsDone: true }))} />
              </div>
            )}
            {step === "usage" && <UsageStep onAnswered={setState} />}
          </>
        )}
      </main>
    </div>
  );
}

/** A step's title and words, what it asks, then a line of what else it offers (its links). */
function Step({ title, words, footer, children }: { title: ReactNode; words?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return (
    <>
      <h1>{title}</h1>
      {words && <p>{words}</p>}
      {children}
      {footer && <p className="welcome-footer">{footer}</p>}
    </>
  );
}

/** A link that acts in place (docs/design.md, Link). */
function LinkButton({ children, onClick }: { children: ReactNode; onClick(): void }) {
  return (
    <button type="button" className="link" onClick={onClick}>
      {children}
    </button>
  );
}

/**
 * Step 1, the first screen: a Dispatch account, with Google, in the browser, then back. While it's open there, Waiting for
 * Google and Cancel; signed in, the next step; cancelled, as it was, quietly; failed, saying why.
 */
function AccountStep({ onSignedIn }: { onSignedIn(state: SetupState): void }) {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Google's sign-in going, by which click: only the last one's end is acted on (another begun in its place ends it).
  const googling = useRef(0);
  const google = () => {
    const mine = ++googling.current;
    setError(null);
    setWaiting(true);
    api.signInWithGoogle().then(
      (state) => {
        if (mine !== googling.current) return;
        setWaiting(false);
        if (state) onSignedIn(state);
      },
      (err: unknown) => {
        if (mine !== googling.current) return;
        setWaiting(false);
        setError(errorMessage(err));
      },
    );
  };
  const cancel = () => {
    googling.current++;
    void api.cancelGoogle();
    setWaiting(false);
  };
  return (
    <Step title="Welcome to Dispatch" words="Log in to start working with specs, swarms, and dispatch agents">
      <div className="welcome-actions">
        {waiting ? (
          <>
            <button type="button" className="button primary large" disabled>
              <LoaderCircle size={14} className="spin" />
              Waiting for Google
            </button>
            <button type="button" className="button large" onClick={cancel}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="button primary large" onClick={google}>
            <GoogleMark />
            Continue with Google
          </button>
        )}
      </div>
      {error && <ErrorNote className="welcome-error">{error}</ErrorNote>}
    </Step>
  );
}

/** Google's G, in its colors, for Continue with Google. */
function GoogleMark() {
  return (
    <svg width="14" height="14" viewBox="0 0 48 48" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/** Step 2, GitHub, as the app signs in to it (useGitHubSignIn); with no GitHub CLI, how to get it. */
function GitHubStep({ account }: { account: GitHubAccount }) {
  const { signingIn, code, error, signIn, cancel, copyAndOpen, retry } = useGitHubSignIn();
  const errorNote = error && <ErrorNote className="welcome-error">{error}</ErrorNote>;
  if (!account.gh) {
    return (
      <Step title="Your GitHub" words="Dispatch signs in with the GitHub CLI, which isn’t installed. Install it, then try again.">
        <code className="sign-in-command welcome-command">brew install gh</code>
        <div className="welcome-actions">
          <button type="button" className="button primary large" onClick={retry}>
            Try again
          </button>
        </div>
      </Step>
    );
  }
  if (code) {
    return (
      <Step title="Enter this code on GitHub" footer={<LinkButton onClick={cancel}>Cancel</LinkButton>}>
        <p className="sign-in-code welcome-code">{code.code}</p>
        <div className="welcome-actions">
          <button type="button" className="button primary large" onClick={() => copyAndOpen(code)}>
            Copy code and open GitHub
          </button>
        </div>
        <p className="sign-in-waiting welcome-waiting">
          <LoaderCircle size={14} className="spin" />
          Waiting for you to approve it
        </p>
      </Step>
    );
  }
  return (
    <Step title="Your GitHub" words="Dispatch opens your pull requests, and makes new projects’ repositories, as you.">
      <div className="welcome-actions">
        <button type="button" className="button primary large" disabled={signingIn} onClick={signIn}>
          {signingIn && <LoaderCircle size={14} className="spin" />}
          Sign in with GitHub
        </button>
      </div>
      {errorNote}
    </Step>
  );
}

/** The last step: whether to share usage data, the same as Settings' Privacy mode (on is not sharing). */
function UsageStep({ onAnswered }: { onAnswered(state: SetupState): void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = (share: boolean) => {
    setBusy(true);
    api.answerUsage(share).then(onAnswered, (err: unknown) => {
      setBusy(false);
      setError(errorMessage(err));
    });
  };
  return (
    <Step title="Usage data" words="Which features get used, never your code, prompts or file names. Privacy mode, in Settings, turns it off.">
      <div className="welcome-actions">
        <button type="button" className="button primary large" disabled={busy} onClick={() => answer(true)}>
          Share usage data
        </button>
        <button type="button" className="button large" disabled={busy} onClick={() => answer(false)}>
          Not now
        </button>
      </div>
      {error && <ErrorNote className="welcome-error">{error}</ErrorNote>}
    </Step>
  );
}
