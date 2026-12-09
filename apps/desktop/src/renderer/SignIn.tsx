import { useEffect, useRef, useState, type ReactElement, type SyntheticEvent } from "react";
import type { Account, Provider } from "../shared/ipc";
import { call, errorText } from "./api";
import { Modal } from "./ui";

const PROVIDER_NAMES: Record<Provider, string> = { github: "GitHub", google: "Google" };

/**
 * Signing in with GitHub or Google, which waits on the browser: the one waited on, and how to start one. Meanwhile every
 * way to sign in still works, that one again too (the last one started is the one waited on).
 */
function useBrowserSignIn(setProblem: (problem: string | null) => void): { waiting: Provider | null; continueWith: (provider: Provider) => void } {
  const [waiting, setWaiting] = useState<Provider | null>(null);
  const tries = useRef(0);
  const continueWith = (provider: Provider) => {
    const mine = ++tries.current;
    setWaiting(provider);
    setProblem(null);
    call("signInWith", provider)
      .catch((cause: unknown) => setProblem(errorText(cause)))
      .finally(() => tries.current === mine && setWaiting(null));
  };
  return { waiting, continueWith };
}

/**
 * Signing in: with GitHub or Google, as the cloud has them, or with a code sent by email (a new email gets an account).
 * Once someone's signed in, by any of them, `onSignedIn` runs, once.
 */
export function SignIn({ account, onSignedIn, onClose }: { account: Account; onSignedIn: () => void; onClose: () => void }): ReactElement {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { waiting, continueWith } = useBrowserSignIn(setProblem);
  const done = useRef(false);
  useEffect(() => {
    if (!account.person || done.current) return;
    done.current = true;
    onSignedIn();
  }, [account.person, onSignedIn]);
  const run = (work: Promise<void>) => {
    setBusy(true);
    setProblem(null);
    work.catch((cause: unknown) => setProblem(errorText(cause))).finally(() => setBusy(false));
  };
  // A code's asked for once it's sent to the email as it's written now.
  const sent = sentTo !== null && sentTo === email.trim();
  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (sent) run(call("signIn", email, code));
    else run(call("sendCode", email).then(() => setSentTo(email.trim())));
  };
  return (
    <Modal title="Sign in" className="sign-in" onClose={onClose}>
      <div className="sign-in-body">
        {account.providers.map((p) => (
          <button key={p} type="button" className="button" disabled={busy} onClick={() => continueWith(p)}>
            {waiting === p ? `Waiting for ${PROVIDER_NAMES[p]}…` : `Continue with ${PROVIDER_NAMES[p]}`}
          </button>
        ))}
        <form className="sign-in-form" onSubmit={submit}>
          <input type="email" aria-label="Email" placeholder="Email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          {sent && <input aria-label="Code" placeholder="Code from the email" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />}
          <button type="submit" className="button primary" disabled={busy || !email.trim() || (sent && !code.trim())}>
            {sent ? "Sign in" : "Email me a code"}
          </button>
        </form>
        {problem && <p className="problem">{problem}</p>}
      </div>
    </Modal>
  );
}
