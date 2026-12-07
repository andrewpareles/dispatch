import type { ReactNode } from "react";
import {
  LuArrowUp,
  LuCheck,
  LuChevronDown,
  LuCirclePause,
  LuCornerDownRight,
  LuLoaderCircle,
  LuMessageSquare,
  LuPanelRight,
  LuSettings,
  LuSquarePen,
} from "react-icons/lu";

/**
 * The app, drawn in HTML as its window looks (apps/desktop: its tokens, sidebar and Spec view), with specs at work: worktrees
 * in the sidebar replying (a spinner), waiting on the user (an orange dot) or unread (a blue one), each with its changes'
 * line counts; one open on its Spec, items done, in the works, paused and one asking something; beside it, its changes and its
 * tests running. Still, but for the spinners.
 */
export default function AppPreview() {
  return (
    <div className="ap-window" role="img" aria-label="Dispatch: a sidebar of worktrees, each a spec its agent is working on, and one spec open, its items done, in progress and one asking a question">
      <aside className="ap-sidebar">
        <div className="ap-lights" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <Row icon={<LuSquarePen />} label="New chat" />
        <div className="ap-group">
          dispatch <LuChevronDown className="ap-caret" />
        </div>
        <Row icon={<Spinner />} label="checkout-flow" counts={[128, 14]} />
        <Row icon={<Dot kind="waiting" />} label="spec-tests" counts={[37, 0]} />
        <Row icon={<Spinner />} label="auth-refresh" counts={[214, 23]} selected />
        <Row icon={<Dot kind="unread" />} label="onboarding-copy" counts={[9, 2]} />
        <Row icon={<Spinner />} label="billing-webhooks" counts={[201, 36]} />
        <Row icon={<LuMessageSquare />} label="flaky-ci" />
        <div className="ap-group">
          site <LuChevronDown className="ap-caret" />
        </div>
        <Row icon={<Spinner />} label="pricing-page" counts={[86, 3]} />
        <Row icon={<Dot kind="waiting" />} label="docs-search" counts={[12, 0]} />
        <Row icon={<LuMessageSquare />} label="changelog" />
        <div className="ap-grow" />
        <Row icon={<LuSettings />} label="Settings" />
      </aside>

      <main className="ap-main">
        <div className="ap-bar">
          <span className="ap-tab active">Spec</span>
          <span className="ap-tab">Tests</span>
          <span className="ap-space" />
          <LuPanelRight className="ap-bar-icon" />
        </div>
        <div className="ap-spec">
          <Item n={1} state="done" text="Sign-in survives a restart: the refresh token's renewed before it expires." />
          <Item n={2} state="done" text="An expired session sends the user to sign in, then back to where they were." />
          <Item n={3} state="working" text="Refresh tokens rotate on every use; reusing an old one revokes its whole family.">
            <div className="ap-now">
              <LuCornerDownRight /> Editing <code>src/auth/rotate.ts</code>
            </div>
          </Item>
          <Item n={4} state="asking" text="Tokens are kept in the system keychain, where there is one.">
            <div className="ap-ask">
              <p>On Linux with no keyring, where should the tokens go?</p>
              <div className="ap-ask-options">
                <span>An encrypted file</span>
                <span>Ask at each launch</span>
              </div>
            </div>
          </Item>
          <Item n={5} state="working" text="Settings › Account signs out of every device." />
          <Item n={6} state="done" text="A new device signing in emails the user, with where it was." />
          <Item n={7} state="working" text="Sessions older than 30 days ask for the password again." />
          <Item n={8} state="paused" text="The account page shows the last sign-in, and where it was from." />
        </div>
        <div className="ap-composer">
          <div className="ap-input">
            <span>Add to the spec</span>
            <LuArrowUp className="ap-send" />
          </div>
          <div className="ap-pills">
            <span>Claude Opus 5.5</span>
            <span>Auto</span>
          </div>
        </div>
      </main>

      <aside className="ap-side">
        <div className="ap-bar">
          <span className="ap-tab active">Changes</span>
          <span className="ap-tab">Terminal</span>
        </div>
        <ul className="ap-files">
          <File name="refresh.ts" dir="src/auth" counts={[64, 12]} />
          <File name="rotate.ts" dir="src/auth" counts={[48, 0]} />
          <File name="keychain.ts" dir="src/auth" counts={[31, 4]} />
          <File name="session.ts" dir="src/auth" counts={[0, 7]} />
          <File name="rotate.test.ts" dir="test/auth" counts={[71, 0]} />
        </ul>
        <div className="ap-tests">
          <div className="ap-tests-head">pnpm test auth</div>
          <Test state="pass" name="renews before expiry" />
          <Test state="pass" name="expired → sign in" />
          <Test state="pass" name="returns to the page" />
          <Test state="pass" name="emails a new device" />
          <Test state="run" name="revokes reused family" />
          <Test state="run" name="rotates every refresh" />
        </div>
      </aside>
    </div>
  );
}

function Spinner() {
  return <LuLoaderCircle className="ap-spin" />;
}

function Dot({ kind }: { kind: "waiting" | "unread" }) {
  return <span className={`ap-dot ${kind}`} />;
}

function Row({ icon, label, counts, selected }: { icon: ReactNode; label: string; counts?: [number, number]; selected?: boolean }) {
  return (
    <div className={`ap-row${selected ? " selected" : ""}`}>
      <span className="ap-row-icon">{icon}</span>
      <span className="ap-row-label">{label}</span>
      {counts && <Counts counts={counts} />}
    </div>
  );
}

function Counts({ counts: [added, removed] }: { counts: [number, number] }) {
  return (
    <span className="ap-counts">
      {added > 0 && <span className="ap-added">+{added}</span>}
      {removed > 0 && <span className="ap-removed">−{removed}</span>}
    </span>
  );
}

function Item({ n, state, text, children }: { n: number; state: "done" | "working" | "asking" | "paused"; text: string; children?: ReactNode }) {
  const icon = { done: <LuCheck />, working: <Spinner />, asking: <Dot kind="waiting" />, paused: <LuCirclePause /> }[state];
  return (
    <div className={`ap-item ${state}`}>
      <div className="ap-line">
        <span className="ap-id">{n}</span>
        <span className="ap-state">{icon}</span>
        <span className="ap-text">{text}</span>
        <LuChevronDown className="ap-chevron" />
      </div>
      {children}
    </div>
  );
}

function File({ name, dir, counts }: { name: string; dir: string; counts: [number, number] }) {
  return (
    <li>
      <span className="ap-file-name">{name}</span>
      <span className="ap-file-dir">{dir}</span>
      <Counts counts={counts} />
    </li>
  );
}

function Test({ state, name }: { state: "pass" | "run"; name: string }) {
  return (
    <div className={`ap-test ${state}`}>
      {state === "pass" ? <LuCheck /> : <Spinner />}
      <span>{name}</span>
    </div>
  );
}
