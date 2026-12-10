import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { showError } from "../ui/ErrorPopups";
import { showGettingStarted } from "../gettingStarted";
import { useGitHubLink } from "../gitHubLink";
import "./Settings.css";

/** Where void-dispatch, the PR reviewers' GitHub App, is put on repositories, or its access to them changed. */
const BOTS_ACCESS = "https://github.com/apps/void-dispatch/installations/new";

/**
 * Settings › Account: the Dispatch account signed in (its email), and signing out of it, after which the window shows getting
 * started again, to sign in; the GitHub account linked to it, which PR reviewers go by, or Connect, linking one; and the
 * repositories void-dispatch can review, configured on GitHub.
 */
export function AccountSettings() {
  const confirm = useConfirm();
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup }).data;
  const github = useGitHubLink();
  // Its row from the first frame, the email once it's read: nothing under it moves as it comes.
  const signOut = () =>
    void confirm({ title: "Sign out of Dispatch?", description: "You sign in again before you go on.", action: "Sign out" }).then((yes) => {
      if (!yes) return;
      api.signOut().then(showGettingStarted, (err: unknown) => showError("Couldn’t sign out", err));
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
      <div className="setting">
        <span className="setting-label">GitHub</span>
        <span className="setting-value">{github.login ? `@${github.login}` : github.connecting ? "Waiting for GitHub…" : ""}</span>
        {github.connecting ? (
          <button type="button" className="button" onClick={github.cancel}>
            Cancel
          </button>
        ) : (
          github.login === null && (
            <button type="button" className="button" onClick={github.connect}>
              Connect
            </button>
          )
        )}
      </div>
      <div className="setting">
        <span className="setting-label">Repos</span>
        <span className="setting-value">void-dispatch’s access</span>
        <button type="button" className="button" onClick={() => void api.openExternal(BOTS_ACCESS).catch((err: unknown) => showError("Couldn’t open GitHub", err))}>
          Configure
        </button>
      </div>
    </>
  );
}
