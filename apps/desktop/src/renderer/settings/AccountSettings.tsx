import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorMessage } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { ErrorNote } from "../ErrorNote";
import { showGettingStarted } from "../gettingStarted";
import "./Settings.css";

/**
 * Settings › Account: the Dispatch account signed in (its email), and signing out of it, after which the window shows getting
 * started again, to sign in.
 */
export function AccountSettings() {
  const confirm = useConfirm();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup }).data;
  const [error, setError] = useState<string | null>(null);
  // Its row from the first frame, the email once it's read: nothing under it moves as it comes.
  const signOut = () =>
    void confirm({ title: "Sign out of Dispatch?", description: "You sign in again before you go on.", action: "Sign out" }).then((yes) => {
      if (!yes) return;
      api.signOut().then(showGettingStarted, (err: unknown) => setError(errorMessage(err)));
    });
  return (
    <>
      <div className="setting">
        <span className="setting-label">Email</span>
        <span className="setting-value">{setup ? (setup.email ?? "Signed in") : ""}</span>
        <button type="button" className="button" disabled={!setup} onClick={signOut}>
          Sign out
        </button>
      </div>
      {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
    </>
  );
}
