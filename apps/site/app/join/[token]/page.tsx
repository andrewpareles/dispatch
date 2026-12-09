"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { FaGoogle } from "react-icons/fa";
import { FiDownload } from "react-icons/fi";
import { supabase } from "../../../lib/supabase";
import { useDownload } from "../../downloads";
import styles from "../join.module.css";

/**
 * An org's invite link, void-dispatch.com/join/<token> (Settings › Share with friends, in the app): the visitor signs in to
 * Dispatch (Google, coming back here, or an email and a password, a new account confirmed with an emailed code), joins the org
 * (accept_invite()), and is shown which it was, with Dispatch's download.
 */

type Stage =
  | { name: "loading" }
  | { name: "sign in"; signUp: boolean }
  | { name: "confirm"; email: string }
  /** Signed in from before: they join as that account, or sign in as another. */
  | { name: "ready"; email: string }
  | { name: "joining" }
  | { name: "joined"; org: string; email: string }
  | { name: "failed" };

/** Supabase's errors, as the app says them (apps/desktop/src/main/account.ts). */
function said(error: unknown): string {
  const { message, code } = (error ?? {}) as { message?: string; code?: string };
  const known: Record<string, string> = {
    invalid_credentials: "Wrong email or password.",
    user_already_exists: "There’s already an account with that email. Log in instead.",
    otp_expired: "That code is wrong or has expired.",
    over_email_send_rate_limit: "Too many emails: wait a minute, then try again.",
    email_address_invalid: "That isn’t an email address.",
  };
  return (code && known[code]) || message || "Something went wrong: try again.";
}

/** Noted in the tab as this page sends them to Google, so only coming back from that joins at once. */
const GOOGLE = "dispatch:join-google";

/** Session storage, which a browser can refuse: then nothing's noted, and they're asked before joining. */
function noted<T>(use: () => T): T | null {
  try {
    return use();
  } catch {
    return null;
  }
}

export default function Join() {
  const { token } = useParams<{ token: string }>();
  const [stage, setStage] = useState<Stage>({ name: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const download = useDownload();

  async function join() {
    setStage({ name: "joining" });
    setError(null);
    const { data, error } = await supabase().rpc("accept_invite", { token });
    const org = (data as { org_name: string }[] | null)?.[0]?.org_name;
    if (error || !org) {
      setError(error ? said(error) : "That invite link didn’t join an org.");
      setStage({ name: "failed" });
      return;
    }
    const { data: signedIn } = await supabase().auth.getUser();
    setStage({ name: "joined", org, email: signedIn.user?.email ?? "" });
  }

  useEffect(() => {
    // Back from Google, where this page sent them (noted in this tab as it did): the code, which the client exchanges for a
    // session as it starts, then takes out of the address; or Google's error, taken out here. A link that only looks like
    // that (with a code of its own) joins nobody: they're asked first.
    const back = new URLSearchParams(window.location.search);
    const sentToGoogle = noted(() => sessionStorage.getItem(GOOGLE)) === token;
    noted(() => sessionStorage.removeItem(GOOGLE));
    const fromGoogle = sentToGoogle && (back.has("code") || back.has("error"));
    const googleError = back.get("error_description") ?? back.get("error");
    void (async () => {
      const { error: exchangeError } = await supabase().auth.initialize();
      const { data } = await supabase().auth.getSession();
      if (googleError) window.history.replaceState(null, "", window.location.pathname);
      const user = data.session?.user;
      if (user && fromGoogle && !exchangeError && !googleError) return void (await join());
      if (user) return setStage({ name: "ready", email: user.email ?? "" });
      if (fromGoogle) setError(googleError ?? (exchangeError ? said(exchangeError) : "Google didn’t sign you in."));
      setStage({ name: "sign in", signUp: false });
    })();
  }, []);

  async function google() {
    setBusy(true);
    setError(null);
    noted(() => sessionStorage.setItem(GOOGLE, token));
    const { error } = await supabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/join/${token}` } });
    // Else the browser's on its way to Google.
    if (error) {
      setError(said(error));
      setBusy(false);
    }
  }

  async function signIn(event: FormEvent, signUp: boolean) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (signUp) {
        const { data, error } = await supabase().auth.signUp({ email, password });
        if (error) throw error;
        // An email that has an account already gets one that isn't, with no identities, and no email.
        if (data.user && data.user.identities?.length === 0) throw { code: "user_already_exists" };
        if (data.session) return void (await join());
        setCode("");
        setStage({ name: "confirm", email });
        return;
      }
      const { error } = await supabase().auth.signInWithPassword({ email, password });
      if (error?.code === "email_not_confirmed") {
        await supabase().auth.resend({ type: "signup", email });
        setCode("");
        setStage({ name: "confirm", email });
        return;
      }
      if (error) throw error;
      await join();
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent, address: string) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.verifyOtp({ email: address, token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setError(said(error));
    else await join();
  }

  async function resend(address: string) {
    setError(null);
    const { error } = await supabase().auth.resend({ type: "signup", email: address });
    setError(error ? said(error) : null);
  }

  async function signOut() {
    await supabase().auth.signOut();
    setError(null);
    setStage({ name: "sign in", signUp: false });
  }

  const problem = error && <p className={styles.error}>{error}</p>;
  let body;
  switch (stage.name) {
    case "loading":
    case "joining":
      body = (
        <>
          <h1 className={styles.title}>Join an org on Dispatch</h1>
          <p className={styles.text}>{stage.name === "joining" ? "Joining…" : "One moment…"}</p>
        </>
      );
      break;
    case "sign in":
      body = (
        <>
          <h1 className={styles.title}>Join an org on Dispatch</h1>
          <p className={styles.text}>Sign in to Dispatch to join it.</p>
          <button className={`button ${styles.action}`} onClick={google} disabled={busy}>
            <FaGoogle aria-hidden="true" />
            Continue with Google
          </button>
          <div className={styles.or}>or</div>
          <form className={styles.form} onSubmit={(event) => signIn(event, stage.signUp)}>
            <input className={styles.input} type="email" placeholder="Email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
            <input
              className={styles.input}
              type="password"
              placeholder="Password"
              autoComplete={stage.signUp ? "new-password" : "current-password"}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button className={`button primary ${styles.action}`} disabled={busy}>
              {stage.signUp ? "Sign up" : "Log in"}
            </button>
          </form>
          {problem}
          <div className={styles.links}>
            <span>
              {stage.signUp ? "Have an account? " : "No account yet? "}
              <button className={styles.link} onClick={() => (setError(null), setStage({ name: "sign in", signUp: !stage.signUp }))}>
                {stage.signUp ? "Log in" : "Sign up"}
              </button>
            </span>
          </div>
        </>
      );
      break;
    case "confirm":
      body = (
        <>
          <h1 className={styles.title}>Check your email</h1>
          <p className={styles.text}>
            Enter the code sent to <strong>{stage.email}</strong>.
          </p>
          <form className={styles.form} onSubmit={(event) => confirm(event, stage.email)}>
            <input className={styles.input} inputMode="numeric" autoComplete="one-time-code" placeholder="Code" required value={code} onChange={(event) => setCode(event.target.value)} />
            <button className={`button primary ${styles.action}`} disabled={busy}>
              Confirm
            </button>
          </form>
          {problem}
          <div className={styles.links}>
            <button className={styles.link} onClick={() => resend(stage.email)}>
              Send it again
            </button>
            <button className={styles.link} onClick={() => (setError(null), setStage({ name: "sign in", signUp: true }))}>
              Use another email
            </button>
          </div>
        </>
      );
      break;
    case "ready":
      body = (
        <>
          <h1 className={styles.title}>Join an org on Dispatch</h1>
          <p className={styles.text}>
            You’re signed in as <strong>{stage.email}</strong>.
          </p>
          <button className={`button primary ${styles.action}`} onClick={join}>
            Join it
          </button>
          <div className={styles.links}>
            <button className={styles.link} onClick={signOut}>
              Use another account
            </button>
          </div>
        </>
      );
      break;
    case "joined":
      body = (
        <>
          <h1 className={styles.title}>You joined {stage.org}</h1>
          <p className={styles.text}>
            Open Dispatch signed in as <strong>{stage.email}</strong> to see its tasks.
          </p>
          <a className="button primary" href={download.href} onClick={download.onClick}>
            <FiDownload aria-hidden="true" />
            Download Dispatch
          </a>
          <div className={styles.links}>
            <span>
              Not you?{" "}
              <button className={styles.link} onClick={signOut}>
                Sign out
              </button>
            </span>
          </div>
        </>
      );
      break;
    case "failed":
      body = (
        <>
          <h1 className={styles.title}>Couldn’t join the org</h1>
          {problem}
          <button className={`button ${styles.action}`} onClick={join}>
            Try again
          </button>
          <div className={styles.links}>
            <button className={styles.link} onClick={signOut}>
              Use another account
            </button>
          </div>
        </>
      );
      break;
  }

  return (
    <main className={styles.page}>
      <div className={styles.column}>
        <Link className={styles.home} href="/">
          Dispatch
        </Link>
        {body}
      </div>
    </main>
  );
}
