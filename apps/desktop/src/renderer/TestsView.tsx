import { useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import clsx from "clsx";
import { Check, RefreshCw, X } from "lucide-react";
import { useState } from "react";
import type { RequestAnswer, TestGroup, TestState, TestSuite, UserRequest } from "../shared/types";
import { FileLink, useFileLinks } from "./fileLinks";
import { testsQuery } from "./queries";
import { Requests } from "./SpecView";
import "./TestsView.css";

/** What the button with none cached asks the agent. */
export const FIND_TESTS = "Find this worktree's tests, and record them with test_suites (none, if it has none).";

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
 * under it; or cleared, nothing. Under them, always, a button to have the agent find them again
 * (Find tests, with none cached; with none found, that there are none). Then what waits on the user.
 */
export function TestsView({ worktree, fresh, messages, requests, onAnswer, onFind, busy }: TestsViewProps) {
  const tests = useQuery({ ...testsQuery(worktree ?? ""), enabled: worktree !== null, refetchOnWindowFocus: true }).data;
  const suites = worktree !== null && tests?.suites ? Object.entries(tests.suites) : null;
  const any = !!suites && suites.length > 0;
  // A suite's state by its path (its name, or a grouped one's "group/name"); a new worktree's are all cleared.
  const stateOf = (path: string) => (fresh ? null : (tests?.states[path] ?? null));
  return (
    <div className="tests-view">
      {any && (
        <ol className="tests">
          {suites.map(([name, entry]) =>
            "suites" in entry ? <GroupRow key={name} name={name} group={entry} stateOf={stateOf} /> : <SuiteRow key={name} name={name} suite={entry} state={stateOf(name)} />,
          )}
        </ol>
      )}
      {/* Nothing while they're read. */}
      {(worktree === null || tests !== undefined) && (
        <div className="tests-find">
          {suites?.length === 0 && <span className="empty">No tests found</span>}
          <button type="button" className="button" disabled={busy} onClick={onFind}>
            <RefreshCw size={13} />
            {any ? "Refresh tests" : "Find tests"}
          </button>
        </div>
      )}
      <Requests messages={messages} requests={requests} onAnswer={onAnswer} />
    </div>
  );
}

/** Passed, failed, or (cleared) nothing, its room kept. */
function StateIcon({ state }: { state: TestState | null }) {
  if (state?.state === "passed") return <Check size={14} className="test-state" role="img" aria-label="Passed" />;
  if (state?.state === "failed") return <X size={14} className="test-state" role="img" aria-label="Failed" />;
  return <span className="test-state" />;
}

/**
 * A group of suites: a line, with how they went rolled up (failed if any did, passed once all did),
 * then its suites, a level in, which a click on it hides and shows again.
 */
function GroupRow({ name, group, stateOf }: { name: string; group: TestGroup; stateOf(path: string): TestState | null }) {
  const [open, setOpen] = useState(true);
  const states = Object.keys(group.suites).map((suite) => stateOf(`${name}/${suite}`));
  const rolled: TestState | null = states.some((s) => s?.state === "failed")
    ? { state: "failed", message: "" }
    : states.every((s) => s?.state === "passed")
      ? { state: "passed" }
      : null;
  return (
    <li className="test-suite test-group" data-state={rolled?.state ?? "cleared"}>
      <div className="test-line">
        <StateIcon state={rolled} />
        <button type="button" className="test-text" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="test-name">{name}</span>
          <span className="test-description">{group.description}</span>
        </button>
      </div>
      {open && (
        <ol className="tests tests-grouped">
          {Object.entries(group.suites).map(([suite, entry]) => (
            <SuiteRow key={suite} name={suite} suite={entry} state={stateOf(`${name}/${suite}`)} />
          ))}
        </ol>
      )}
    </li>
  );
}

function SuiteRow({ name, suite, state }: { name: string; suite: TestSuite; state: TestState | null }) {
  // Its files too, rather than a line.
  const [open, setOpen] = useState(false);
  return (
    <li className="test-suite" data-state={state?.state ?? "cleared"}>
      <div className="test-line">
        <StateIcon state={state} />
        <button type="button" className={clsx("test-text", open && "expanded")} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="test-name">{name}</span>
          <span className="test-description">{suite.description}</span>
        </button>
      </div>
      {state?.state === "failed" && <div className="test-failure">{state.message}</div>}
      {open && <SuiteFiles files={suite.files} />}
    </li>
  );
}

/** A suite's test files, each a link to it, as files a reply mentions are: clicked, it opens beside the chat. */
function SuiteFiles({ files }: { files: string[] }) {
  const links = useFileLinks(files.map((file) => `\`${file}\``).join("\n"));
  return (
    <ul className="test-files">
      {files.map((file) => {
        const found = links?.found[file];
        return (
          <li key={file}>
            {found && links ? (
              <FileLink file={found} line={null} target={links.target}>
                {file}
              </FileLink>
            ) : (
              file
            )}
          </li>
        );
      })}
    </ul>
  );
}
