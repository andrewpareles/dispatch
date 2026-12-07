import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { GitHubAccount } from "../shared/types";
import { api, errorMessage } from "./api";
import { ErrorNote } from "./ErrorNote";
import { accountQuery } from "./queries";
import "./SignIn.css";

/**
 * The app until there's a GitHub account, each new project being a private repository on it (docs/design.md, Sign in). Signing
 * in goes through the browser, as the GitHub CLI does it: a code to enter on GitHub's page, then approving it there. With no
 * GitHub CLI, how to get it.
 */
export function SignIn({ account }: { account: GitHubAccount }) {
  const client = useQueryClient();
  const [signingIn, setSigningIn] = useState(false);
  const [code, setCode] = useState<{ code: string; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Cancelled: its call ends in an error, which isn't one.
  const cancelled = useRef(false);
  useEffect(() => api.onGitHubCode((code, url) => setCode({ code, url })), []);

  const signIn = () => {
    cancelled.current = false;
    setError(null);
    setCode(null);
    setSigningIn(true);
    api.signInToGitHub().then(
      (next) => client.setQueryData(accountQuery.queryKey, next),
      (err: unknown) => {
        if (!cancelled.current) setError(errorMessage(err));
        setSigningIn(false);
        setCode(null);
      },
    );
  };
  const cancel = () => {
    cancelled.current = true;
    void api.cancelGitHubSignIn();
  };

  return (
    <main className="sign-in">
      {!account.gh ? (
        <>
          <h1 className="sign-in-title">Sign in to GitHub</h1>
          <p className="sign-in-text">Dispatch signs in with the GitHub CLI, which isn’t installed. Install it, then try again.</p>
          <code className="sign-in-command">brew install gh</code>
          <button type="button" className="button large" onClick={() => void client.refetchQueries({ queryKey: accountQuery.queryKey })}>
            Try again
          </button>
        </>
      ) : code ? (
        <>
          <h1 className="sign-in-title">Enter this code on GitHub</h1>
          <p className="sign-in-code">{code.code}</p>
          <button
            type="button"
            className="button primary large"
            onClick={() => {
              void navigator.clipboard.writeText(code.code).catch(() => {});
              void api.openExternal(code.url);
            }}
          >
            Copy code and open GitHub
          </button>
          <p className="sign-in-waiting">
            <LoaderCircle size={14} className="spin" />
            Waiting for you to approve it
          </p>
          <button type="button" className="button ghost" onClick={cancel}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <h1 className="sign-in-title">Sign in to GitHub</h1>
          <p className="sign-in-text">Each project you make is a private repository on your GitHub.</p>
          <button type="button" className="button primary large" disabled={signingIn} onClick={signIn}>
            {signingIn && <LoaderCircle size={14} className="spin" />}
            Sign in with GitHub
          </button>
        </>
      )}
      {error && <ErrorNote className="sign-in-error">{error}</ErrorNote>}
    </main>
  );
}
