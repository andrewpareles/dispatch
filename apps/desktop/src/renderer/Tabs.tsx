import clsx from "clsx";
import { LoaderCircle, Plus, Search, SearchCheck, SearchX, X } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";
import type { Live, Result, Task } from "../shared/model";
import { call, on } from "./api";
import { MEDIUM, SMALL, Tip, useConfirm, useTheirs } from "./ui";

interface Props {
  task: Task;
  live: Live;
  /** Its agents' and reviewers' names, by their chats. */
  names: Record<string, string>;
  /** The agent or reviewer whose tab is shown; null: the swarm manager's. */
  shown: string | null;
  pick: (tab: string | null) => void;
  add: () => void;
  report: (cause: unknown) => void;
}

/** A reviewer's icon, which says its last verdict too: a magnifier, with a check (passed) or a cross (failed), turning as it reviews. */
function ReviewerIcon({ result }: { result: Result | undefined }): ReactElement {
  const verdict = result?.state ?? "none";
  switch (result?.state) {
    case "running":
      return <LoaderCircle size={SMALL} className="spin reviewer-icon" data-verdict={verdict} />;
    case "passed":
      return <SearchCheck size={SMALL} className="reviewer-icon" data-verdict={verdict} />;
    case "failed":
      return <SearchX size={SMALL} className="reviewer-icon" data-verdict={verdict} />;
    case "error":
    case undefined:
      return <Search size={SMALL} className="reviewer-icon" data-verdict={verdict} />;
  }
}

/** A reviewer's instructions: what it checks, and its file. */
interface Brief {
  text: string;
  path: string | null;
}

/** What goes when a reviewer's deleted: its instructions too, unless they're the project's (its other tasks have them). */
function reviewerGoes(brief: Brief | undefined): string {
  const theProjects = brief?.path ? !brief.path.includes("/tasks/") : false;
  return theProjects ? "The reviewer agent and all chats will be deleted. Its instructions stay in the project's settings." : "The reviewer agent and all chats and instructions will be deleted.";
}

/** What its reviewers check (their instructions, and their files), by their chats: what deleting one says goes. */
function useBriefs(task: Task): Record<string, Brief> {
  const [briefs, setBriefs] = useState<Record<string, Brief>>({});
  const ids = task.reviewers.join(",");
  useEffect(() => {
    const load = async () => {
      const pairs = await Promise.all(ids.split(",").filter(Boolean).map(async (id) => [id, (await call("brief", id)) ?? { text: "", path: null }] as const));
      setBriefs(Object.fromEntries(pairs));
    };
    void load();
    return on("board", (projectId) => {
      if (projectId === task.projectId) void load();
    });
  }, [ids, task.projectId]);
  return briefs;
}

/**
 * A task's tabs: its swarm manager's, then one for each of its agents (a dot: it waits on the user), then one for each of
 * its reviewers ("Reviewer N"), the same but for its icon, which says its last verdict; then + (⌘T) for a new agent. An agent's or a reviewer's ×, shown on hover, deletes it, once confirmed.
 */
export function Tabs({ task, live, names, shown, pick, add, report }: Props): ReactElement {
  const confirm = useConfirm();
  const theirs = useTheirs();
  const briefs = useBriefs(task);
  const waits = (id: string | null) => id !== null && live.requests.some((r) => r.chatId === id);
  const all = [...task.agents, ...task.reviewers];
  const remove = async (id: string) => {
    const detail = task.reviewers.includes(id) ? reviewerGoes(briefs[id]) : "The agent and all chats, worktrees and branches will be deleted.";
    if (!(await confirm({ title: `Delete “${names[id] ?? "it"}”?`, detail, action: "Delete" }))) return;
    // Shown in its place: the tab before it, else the one after, else the manager's.
    if (id === shown) pick(all.filter((a) => a !== id).at(Math.max(0, all.indexOf(id) - 1)) ?? null);
    await call("deleteAgent", id);
  };
  const tab = (id: string, reviewer: boolean) => (
    <div key={id} className={clsx("tab", "agent-tab", reviewer && "reviewer-tab", id === shown && "on")}>
      <button type="button" className="tab-pick" onClick={() => pick(id)}>
        {waits(id) && <span className="dot" />}
        {reviewer && <ReviewerIcon result={task.results[id]} />}
        <span className="tab-name">{names[id] ?? (reviewer ? "Reviewer" : "Agent")}</span>
      </button>
      {!theirs && (
        <button type="button" className="tab-close" aria-label={`Delete ${names[id] ?? "it"}`} onClick={() => void remove(id).catch(report)}>
          <X size={SMALL} />
        </button>
      )}
    </div>
  );
  return (
    <nav className="tabs">
      <button type="button" className={clsx("tab", shown === null && "on")} onClick={() => pick(null)}>
        {waits(task.manager) && <span className="dot" />}
        Swarm manager
      </button>
      {task.agents.map((id) => tab(id, false))}
      {task.reviewers.map((id) => tab(id, true))}
      {!theirs && (
        <Tip label="New agent (⌘T)">
          <button type="button" className="icon-button tab-add" aria-label="New agent" onClick={add}>
            <Plus size={MEDIUM} />
          </button>
        </Tip>
      )}
    </nav>
  );
}
