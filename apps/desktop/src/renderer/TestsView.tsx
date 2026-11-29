import { useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import clsx from "clsx";
import { Check, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import type { RequestAnswer, TestState, TestSuite, UserRequest } from "../shared/types";
import { testsQuery } from "./queries";
import { Requests } from "./SpecView";
import "./TestsView.css";

/** What the button with none cached asks the agent. */
export const FIND_TESTS = "Find this worktree's tests, and record them with test_suites.";

interface TestsViewProps {
  /** The worktree whose tests these are; null for none (a chat with no folder), which has none. */
  worktree: string | null;
  /** A new worktree's, to be made from `worktree`: its suites, each cleared, as the new one will have them. */
  fresh?: boolean;
  /** The chat's messages, where what waits on the user has its calls. */
  messages: UIMessage[];
  /** Tool calls in this chat waiting for the user. */
  requests: UserRequest[];
  onAnswer(id: string, answer: RequestAnswer): void;
  /** Asks the agent to find the worktree's tests and record them (FIND_TESTS). */
  onFind(): void;
  /** A reply's going, which the button waits for. */
  busy?: boolean;
}

/**
 * The Tests tab: the worktree's test suites, as its .void/tests.json caches them, a line each, as a
 * spec's items are, with how each went when the agent last ran it: passed; failed, with what failed
 * under it; or cleared, nothing. With none cached, a button to have the agent find them. Then what
 * waits on the user.
 */
export function TestsView({ worktree, fresh, messages, requests, onAnswer, onFind, busy }: TestsViewProps) {
  const tests = useQuery({ ...testsQuery(worktree ?? ""), enabled: worktree !== null, refetchOnWindowFocus: true }).data;
  // Nothing while they're read.
  const none = worktree === null || (tests !== undefined && !tests.suites);
  return (
    <div className="tests-view">
      {worktree !== null && tests?.suites ? (
        <ol className="tests">
          {Object.entries(tests.suites).map(([name, suite]) => (
            <SuiteRow key={name} name={name} suite={suite} state={fresh ? null : (tests.states[name] ?? null)} />
          ))}
        </ol>
      ) : (
        none && (
          <button type="button" className="button tests-find" disabled={busy} onClick={onFind}>
            <RefreshCw size={13} />
            Find tests
          </button>
        )
      )}
      <Requests messages={messages} requests={requests} onAnswer={onAnswer} />
    </div>
  );
}

function SuiteRow({ name, suite, state }: { name: string; suite: TestSuite; state: TestState | null }) {
  // Its files too, rather than a line.
  const [open, setOpen] = useState(false);
  return (
    <li className="test-suite" data-state={state?.state ?? "cleared"}>
      <div className="test-line">
        {state?.state === "passed" ? (
          <Check size={14} className="test-state" role="img" aria-label="Passed" />
        ) : state?.state === "failed" ? (
          <X size={14} className="test-state" role="img" aria-label="Failed" />
        ) : (
          <span className="test-state" />
        )}
        <button type="button" className={clsx("test-text", open && "expanded")} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="test-name">{name}</span>
          <span className="test-description">{suite.description}</span>
        </button>
      </div>
      {state?.state === "failed" && <div className="test-failure">{state.message}</div>}
      {open && (
        <ul className="test-files">
          {suite.files.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
      )}
    </li>
  );
}
