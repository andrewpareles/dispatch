import clsx from "clsx";
import { Ellipsis, FileDiff, GitPullRequest, Search, X } from "lucide-react";
import { useCallback, useState, type ReactElement } from "react";
import type { TaskPatch } from "../shared/ipc";
import type { Board, Live, Task } from "../shared/model";
import { ImportanceMenu, PersonMenu } from "./Board";
import { call, useAppSettings, useTitles } from "./api";
import { ChatView } from "./ChatView";
import { Composer } from "./Composer";
import { taskMenu, type TaskActions } from "./menus";
import { OpenIn } from "./OpenIn";
import { Note } from "./Note";
import { Tabs } from "./Tabs";
import { LARGE, MEDIUM, Menu, Modal, SMALL, Theirs, theirsOf, TitleInput, useKeys, useTheirs } from "./ui";

/**
 * A task over its board: its strip, then its tabs (its swarm manager's, one for each of its agents, and + or ⌘T for a new
 * agent, there at once). Before it's started, the manager's tab is its spec, and a box to write to it, which starts it.
 */
export function TaskView({ task, board, live, actions }: { task: Task; board: Board; live: Live; actions: TaskActions & { close: () => void } }): ReactElement {
  // A tab is an agent's or a reviewer's chat, or null for the manager's. At first: an agent's that waits on the user, else the manager's.
  const [tab, setTab] = useState<string | null>(() => task.agents.find((id) => live.requests.some((r) => r.chatId === id)) ?? null);
  const [changes, setChanges] = useState<string | null>(null);
  const tabs = [...task.agents, ...task.reviewers];
  const names = useTitles(tabs);
  const shown = tab !== null && tabs.includes(tab) ? tab : null;
  const chatId = shown ?? task.manager;
  const { close, report } = actions;
  const add = useCallback(() => void call("newAgent", task.id).then(setTab, report), [task.id, report]);
  // Escape closes it, unless a dialog, menu or popover over it took the Escape first (Radix marks it handled); ⌘T, a new agent.
  useKeys(
    useCallback(
      (e: KeyboardEvent) => {
        if (e.key === "Escape" && !e.defaultPrevented) close();
        if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "t" || e.repeat || document.querySelector(".modal")) return;
        e.preventDefault();
        add();
      },
      [close, add],
    ),
  );
  const showChanges = () => {
    if (chatId) call("changes", chatId).then(setChanges, report);
  };
  return (
    <Theirs.Provider value={theirsOf(task, board)}>
      <div className="task-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div className="task" role="dialog" aria-label={task.title}>
          <Strip task={task} board={board} chatId={chatId} actions={{ ...actions, changes: showChanges }} />
          <Tabs task={task} live={live} names={names} shown={shown} pick={setTab} add={add} report={report} />
          {chatId === null ? (
            <Backlog task={task} report={report} />
          ) : (
            <ChatView key={chatId} chatId={chatId} live={live} top={top(task, { shown, report })} placeholder={shown === null ? "Write to the swarm manager" : `Write to ${names[shown] ?? "the agent"}`} onOpenAgent={(id) => tabs.includes(id) && setTab(id)} />
          )}
        </div>
        {changes !== null && <Changes diff={changes} onClose={() => setChanges(null)} />}
      </div>
    </Theirs.Provider>
  );
}

/** What's at the very top of a tab: the manager's, its spec; a reviewer's, when reviewers run, then its instructions; an agent's, nothing. */
function top(task: Task, at: { shown: string | null; report: (cause: unknown) => void }): ReactElement | null {
  if (at.shown === null) return <Note kind="spec" id={task.id} projectId={task.projectId} report={at.report} />;
  if (!task.reviewers.includes(at.shown)) return null;
  return (
    <>
      <p className="reviewer-hint">
        <Search size={SMALL} /> Reviewer agents run after other agents finish
      </p>
      <Note kind="brief" id={at.shown} projectId={task.projectId} report={at.report} />
    </>
  );
}

/** Its title, importance, person; the shown chat's worktree (its open button, its changes); its pull request, its menu. Its status is the board's. */
function Strip({ task, board, chatId, actions }: { task: Task; board: Board; chatId: string | null; actions: TaskActions & { close: () => void; changes: () => void } }): ReactElement {
  const update = (patch: TaskPatch) => void call("updateTask", task.id, patch).catch(actions.report);
  const locked = useTheirs() !== null;
  return (
    <header className="strip">
      {locked ? <span className="strip-title title-input">{task.title}</span> : <TitleInput value={task.title} onDone={(title) => update({ title })} className="strip-title" />}
      <ImportanceMenu value={task.importance} locked={locked} onPick={(importance) => update({ importance })} />
      <PersonMenu value={task.person} people={board.people} locked={locked} onPick={(person) => update({ person })} />
      {/* Its worktree's on its person's Mac. */}
      {chatId && !locked && <OpenIn target={{ kind: "worktree", chatId }} report={actions.report} />}
      {chatId && !locked && (
        <button type="button" className="button" onClick={actions.changes}>
          <FileDiff size={MEDIUM} /> Changes
        </button>
      )}
      {task.pr.state === "open" && (
        <a className="button strip-pr" href={task.pr.url} target="_blank" rel="noreferrer">
          <GitPullRequest size={MEDIUM} /> #{task.pr.number}
        </a>
      )}
      {!locked && (
        <Menu
          trigger={
            <button type="button" className="icon-button strip-more" aria-label="Task">
              <Ellipsis size={LARGE} />
            </button>
          }
          items={taskMenu(task, actions)}
        />
      )}
      <button type="button" className="icon-button" aria-label="Close" onClick={actions.close}>
        <X size={LARGE} />
      </button>
    </header>
  );
}

/** Not started: the spec its swarm manager will start on, and the box to write to it, which starts it. */
function Backlog({ task, report }: { task: Task; report: (cause: unknown) => void }): ReactElement {
  // Its box's model: the one picked for it, else the app's for new tasks.
  const appModel = useAppSettings(0)?.model ?? null;
  return (
    <div className="chat">
      <div className="messages">
        <div className="messages-inner backlog">
          <Note kind="spec" id={task.id} projectId={task.projectId} report={report} />
        </div>
      </div>
      <Composer
        placeholder="Write to the swarm manager to start it"
        onSend={(text) => call("startTask", task.id, text)}
        onStop={null}
        model={{ value: task.model ?? appModel, pick: (model) => void call("pickModel", { kind: "task", taskId: task.id }, model) }}
      />
    </div>
  );
}

/** What its worktree changed, as a diff. */
function Changes({ diff, onClose }: { diff: string; onClose: () => void }): ReactElement {
  return (
    <Modal title="Changes" className="changes" onClose={onClose}>
      <pre className="diff">
        {diff.split("\n").map((line, i) => (
          <span key={i} className={clsx(line.startsWith("+") && "added", line.startsWith("-") && "removed", /^(diff|@@)/.test(line) && "hunk")}>
            {line}
            {"\n"}
          </span>
        ))}
        {!diff.trim() && "No changes yet."}
      </pre>
    </Modal>
  );
}
