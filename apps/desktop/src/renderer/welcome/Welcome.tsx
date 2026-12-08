import { useQuery } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType, type FormEvent, type InputHTMLAttributes, type ReactNode } from "react";
import type { CodeKind, GitHubAccount, SetupState } from "../../shared/types";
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

/** Step 1's forms, as its first screen's buttons open them. */
type AccountForm = "sign up" | "log in";

/**
 * Getting started (docs/design.md, Layouts), before the app opens, a step at a time, each skipped once it's done. 1, a
 * Dispatch account: its first screen, over the cube in dots with the V through it, then signing up or logging in (an email
 * and a password, or Google); 2, GitHub (as the app signs in to it); 3, AI connections, where the app has them; 4, whether
 * to share usage data. Past the first screen, each in a column in the window's middle under the Braille cube. Then the app.
 */
export function Welcome({ state: first, onDone }: { state: SetupState; onDone(): void }) {
  const root = useRef<HTMLDivElement>(null);
  const art = useRef<HTMLCanvasElement>(null);
  const copy = useRef<HTMLElement>(null);
  const [state, setState] = useState(first);
  // What the first screen opened: null, the first screen itself.
  const [form, setForm] = useState<AccountForm | null>(null);
  // The email given, kept from one form to the other, through the first screen.
  const [email, setEmail] = useState(first.suggestedEmail ?? "");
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
  const landing = step === "account" && !form;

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
          <Landing onPick={setForm} />
        ) : (
          <>
            <div className="welcome-logo">
              <VoidBraille still pitch={2} />
            </div>
            {step === "account" && form && <AccountStep first={form} email={email} onEmail={setEmail} onSignedIn={setState} onBack={() => setForm(null)} />}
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

/** Getting started's first screen: the welcome, then Sign up or Log in, each opening its form. */
function Landing({ onPick }: { onPick(form: AccountForm): void }) {
  return (
    <Step title="Welcome to Dispatch" words="Log in to start working with specs, swarms, and dispatch agents">
      <div className="welcome-actions">
        <button type="button" className="button primary large" onClick={() => onPick("sign up")}>
          Sign up
        </button>
        <button type="button" className="button large" onClick={() => onPick("log in")}>
          Log in
        </button>
      </div>
    </Step>
  );
}

/** A field with its name over it (docs/design.md, Labeled field), and at the name's right what goes with it. */
function Field({ name, aside, ...input }: { name: string; aside?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="field">
      <div className="welcome-field-head">
        <label className="field-name" htmlFor={id}>
          {name}
        </label>
        {aside}
      </div>
      <input id={id} className="input large" {...input} />
    </div>
  );
}

/** A link that acts in place (docs/design.md, Link). */
function LinkButton({ children, onClick, disabled }: { children: ReactNode; onClick(): void; disabled?: boolean }) {
  return (
    <button type="button" className="link" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** Where step 1 is, past its first screen: signing up or logging in; a code emailed; a forgotten password; Google, in the browser. */
type AccountView = AccountForm | "code" | "forgot" | "new password" | "google";

/**
 * Step 1's forms: signing up or logging in (`first`, as the first screen's button chose), with an email and a password, or
 * Google (in the browser, then back). A new account's email is confirmed with the code emailed to it, as is choosing a new
 * password once it's forgotten. Back goes back to where it came from, the forms' to the first screen (`onBack`), as does
 * Google's Cancel to its form. The email's the screen's (`email`), kept through the first screen.
 */
function AccountStep({ first, email, onEmail: setEmail, onSignedIn, onBack }: { first: AccountForm; email: string; onEmail(email: string): void; onSignedIn(state: SetupState): void; onBack(): void }) {
  const [view, setView] = useState<AccountView>(first);
  // Where the code's Back (and Google's Cancel) go: the form it was, signing up or logging in.
  const [form, setForm] = useState<AccountForm>(first);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeKind, setCodeKind] = useState<CodeKind>("signup");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Google's sign-in going, by which click: only the last one's end is acted on (another begun in its place ends it).
  const googling = useRef(0);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const go = (next: AccountView) => {
    setError(null);
    if (next === "log in" || next === "sign up") setForm(next);
    setView(next);
  };
  /** Runs `work`, the step busy meanwhile; its error shown. */
  const run = <T,>(work: () => Promise<T>, then: (result: T) => void) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    work().then(
      (result) => {
        setBusy(false);
        then(result);
      },
      (err: unknown) => {
        setBusy(false);
        setError(errorMessage(err));
      },
    );
  };
  const askForCode = (kind: CodeKind) => {
    setCodeKind(kind);
    setCode("");
    go("code");
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (view === "log in") run(() => api.signIn(email.trim(), password), (result) => (result.confirm ? askForCode("signup") : onSignedIn(result.state)));
    else if (view === "sign up") run(() => api.signUp(email.trim(), password), () => askForCode("signup"));
    else if (view === "code")
      run(
        () => api.verifyCode(email.trim(), code, codeKind),
        (state) => {
          setPassword("");
          if (codeKind === "recovery") go("new password");
          else onSignedIn(state);
        },
      );
    else if (view === "forgot") run(() => api.forgotPassword(email.trim()), () => askForCode("recovery"));
    else if (view === "new password") run(() => api.newPassword(password), onSignedIn);
  };
  /** Google, in the browser: signed in, the next step; cancelled, back to the form quietly; failed, back to it, saying why. */
  const google = () => {
    const mine = ++googling.current;
    const from = form;
    setError(null);
    setView("google");
    api.signInWithGoogle().then(
      (state) => {
        if (mine !== googling.current) return;
        if (state) onSignedIn(state);
        else setView(from);
      },
      (err: unknown) => {
        if (mine !== googling.current) return;
        setView(from);
        setError(errorMessage(err));
      },
    );
  };
  const cancelGoogle = () => {
    googling.current++;
    void api.cancelGoogle();
    go(form);
  };
  const errorNote = error && <ErrorNote className="welcome-error">{error}</ErrorNote>;
  const back = (to: AccountView) => <LinkButton onClick={() => go(to)}>Back</LinkButton>;
  const titled = form === "sign up" ? "Sign up" : "Log in";

  if (view === "google") {
    return (
      <Step title={titled} words="Sign in with Google in your browser, and you’ll be back here." footer={<LinkButton onClick={cancelGoogle}>Cancel</LinkButton>}>
        <p className="sign-in-waiting welcome-waiting">
          <LoaderCircle size={14} className="spin" />
          Waiting for Google
        </p>
      </Step>
    );
  }
  if (view === "code") {
    const sendAgain = (
      <LinkButton disabled={busy} onClick={() => run(() => api.resendCode(email.trim(), codeKind), () => {})}>
        Send it again
      </LinkButton>
    );
    return (
      <Step
        title="Check your email"
        words={<>A code’s on its way to {email.trim()}.</>}
        footer={
          <>
            Didn’t get it? {sendAgain}
            <br />
            {back(codeKind === "recovery" ? "forgot" : form)}
          </>
        }
      >
        <form className="welcome-form" onSubmit={submit} noValidate>
          <Field name="Code" inputMode="numeric" autoComplete="one-time-code" placeholder="6-digit code" autoFocus value={code} onChange={(event) => setCode(event.target.value)} />
          <button type="submit" className="button primary large" disabled={code.trim().length < 6 || busy}>
            Continue
          </button>
        </form>
        {errorNote}
      </Step>
    );
  }
  if (view === "forgot") {
    return (
      <Step title="Forgot your password?" words="We’ll email you a code to choose a new one with." footer={back("log in")}>
        <form className="welcome-form" onSubmit={submit} noValidate>
          <Field name="Email" type="email" placeholder="Your email address" autoComplete="email" spellCheck={false} autoFocus value={email} onChange={(event) => setEmail(event.target.value)} />
          <button type="submit" className="button primary large" disabled={!validEmail || busy}>
            Send code
          </button>
        </form>
        {errorNote}
      </Step>
    );
  }
  if (view === "new password") {
    return (
      <Step title="Choose a new password">
        <form className="welcome-form" onSubmit={submit} noValidate>
          <Field name="New password" type="password" placeholder="Your new password" autoComplete="new-password" autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />
          <button type="submit" className="button primary large" disabled={!password || busy}>
            Continue
          </button>
        </form>
        {errorNote}
      </Step>
    );
  }
  const signingUp = view === "sign up";
  return (
    <Step
      title={titled}
      footer={
        <>
          {signingUp ? "Already have an account? " : "Don’t have an account? "}
          <LinkButton onClick={() => go(signingUp ? "log in" : "sign up")}>{signingUp ? "Log in" : "Sign up"}</LinkButton>
          <br />
          <LinkButton onClick={onBack}>Back</LinkButton>
        </>
      }
    >
      <form className="welcome-form" onSubmit={submit} noValidate>
        <Field name="Email" type="email" placeholder="Your email address" autoComplete="email" spellCheck={false} value={email} onChange={(event) => setEmail(event.target.value)} />
        <Field
          name="Password"
          aside={!signingUp && <LinkButton onClick={() => go("forgot")}>Forgot password?</LinkButton>}
          type="password"
          placeholder={signingUp ? "Choose a password" : "Your password"}
          autoComplete={signingUp ? "new-password" : "current-password"}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button type="submit" className="button primary large" disabled={!validEmail || !password || busy}>
          Continue
        </button>
      </form>
      <div className="divider welcome-or">or</div>
      <button type="button" className="button large" disabled={busy} onClick={google}>
        <GoogleMark />
        Continue with Google
      </button>
      {errorNote}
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
