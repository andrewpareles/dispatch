import { useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import clsx from "clsx";
import { RefreshCw } from "lucide-react";
import { useState } from "react";
import type { RequestAnswer, TestGroup, TestState, TestSuite, UserRequest } from "../shared/types";
import { FileLink, useFileLinks } from "./fileLinks";
import { testsQuery } from "./queries";
import { Requests } from "./SpecView";
import { TipIf } from "./Tip";
import { EmptyState } from "./ui/EmptyState";
import "./TestsView.css";

/** What Refresh asks the agent. */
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
  /** Asks the chat's agent to find the worktree's tests and record them (FIND_TESTS). None before there's a chat (a new
   * chat's page, or another agent's chat), where Refresh is disabled and says to start one. */
  onRefresh?(): void;
  /** A reply's going, which the button waits for. */
  busy?: boolean;
}

/**
 * The Tests tab: over the suites, how many passed, failed and haven't run, as a test run reports them, and at the right
 * Refresh, which has the agent find the tests again; a bar of each's share under them. Then the worktree's suites, as its
 * .void/tests.json caches them, a line each: its name, what it tests and, at its right, how it went when the agent last ran
 * it, with what failed under it. With none, the tab's empty (none found, or none looked for yet), Refresh in its middle.
 * Then what waits on the user.
 */
export function TestsView({ worktree, fresh, messages, requests, onAnswer, onRefresh, busy }: TestsViewProps) {
  const tests = useQuery({ ...testsQuery(worktree ?? ""), enabled: worktree !== null, refetchOnWindowFocus: true }).data;
  const suites = worktree !== null && tests?.suites ? Object.entries(tests.suites) : null;
  const any = !!suites && suites.length > 0;
  // A suite's state by its path (its name, or a grouped one's "group/name"); a new worktree's are all cleared.
  const stateOf = (path: string) => (fresh ? null : (tests?.states[path] ?? null));
  // How they went, counted: each suite, a grouped one's too (a group isn't one).
  const counts: Record<Shown, number> = { passed: 0, failed: 0, cleared: 0 };
  for (const [name, entry] of suites ?? []) for (const path of "suites" in entry ? Object.keys(entry.suites).map((child) => `${name}/${child}`) : [name]) counts[shownOf(stateOf(path))]++;
  // Nothing while they're read.
  const read = worktree === null || tests !== undefined;
  // With no chat to ask, disabled, its tooltip saying why (aria-disabled, so it can still be pointed at).
  const refresh = (look: string) => (
    <TipIf label={onRefresh ? undefined : "Start a chat to refresh"}>
      <button type="button" className={clsx("button tests-refresh", look)} disabled={busy} aria-disabled={!onRefresh || undefined} onClick={onRefresh}>
        <RefreshCw size={14} />
        Refresh
      </button>
    </TipIf>
  );
  return (
    <div className="tests-view">
      {any && (
        <>
          {/* As a test run reports them: how many passed, failed and haven't run; Refresh at the right; a bar of each's share. */}
          <div className="tests-head">
            <div className="tests-summary">
              {SHOWN.filter((state) => counts[state] > 0).map((state) => (
                <span key={state} className="tests-count" data-state={state}>
                  {counts[state]} {LABELS[state]}
                </span>
              ))}
            </div>
            {refresh("ghost small")}
          </div>
          <div className="tests-bar">
            {SHOWN.filter((state) => counts[state] > 0).map((state) => (
              <span key={state} data-state={state} style={{ flexGrow: counts[state] }} />
            ))}
          </div>
          <ol className="tests">
            {suites.map(([name, entry]) =>
              "suites" in entry ? <GroupRow key={name} name={name} group={entry} stateOf={stateOf} /> : <SuiteRow key={name} name={name} suite={entry} state={stateOf(name)} />,
            )}
          </ol>
        </>
      )}
      {!any && read && <EmptyState action={refresh("")}>{suites?.length === 0 ? "No tests found" : "Not scanned for tests yet"}</EmptyState>}
      <Requests messages={messages} requests={requests} onAnswer={onAnswer} />
    </div>
  );
}

/** How a suite went, as shown: passed, failed, or (cleared) not run since. */
type Shown = "passed" | "failed" | "cleared";
const SHOWN: Shown[] = ["passed", "failed", "cleared"];
const LABELS: Record<Shown, string> = { passed: "passed", failed: "failed", cleared: "not run" };
const shownOf = (state: TestState | null): Shown => state?.state ?? "cleared";

/** How it went, as a word at the line's right, as a test run says it. */
function StateWord({ state }: { state: TestState | null }) {
  return <span className="test-state">{LABELS[shownOf(state)]}</span>;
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
        <button type="button" className="test-text" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="test-name">{name}</span>
          <span className="test-description">{group.description}</span>
        </button>
        <StateWord state={rolled} />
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
        <button type="button" className={clsx("test-text", open && "expanded")} aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="test-name">{name}</span>
          <span className="test-description">{suite.description}</span>
        </button>
        <StateWord state={state} />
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
