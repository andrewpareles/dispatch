import { CircleArrowUp, EyeOff } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { taskStatus, type TaskStatus } from "../shared/kanban";
import type { AppState, Project, RemoteTask, Thread, WorktreeStatus } from "../shared/types";
import { rollUp } from "./activity";
import { useOpenIn } from "./fileMenu";
import { ActivityDot, LineCounts } from "./Indicators";
import { NameInput } from "./NameInput";
import { BotBadges, BotsSection, latestRuns, useBots, useProjectRuns } from "./PrBots";
import { PrActionIcon } from "./prAction";
import { useProjectStatus } from "./queries";
import { MoreMenu, RightClickMenu } from "./RightClickMenu";
import { chatMenu, worktreeMenu, type TaskMenuActions } from "./taskMenu";
import { Tip } from "./Tip";
import { Caret } from "./ui/Caret";

const GROUPS: { id: TaskStatus; label: string }[] = [
  { id: "needs_you", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "ready", label: "Ready" },
  { id: "in_pr", label: "In PR" },
  { id: "unassigned", label: "Unassigned" },
  { id: "done", label: "Done" },
];

/** A task: its first chat (the one its row opens), and all of its chats, its agents' on its branches too. */
export interface KanbanTask {
  chat: Thread;
  chats: Thread[];
  worktreePath: string | null;
  group: TaskStatus;
  /** When any of its chats last changed. */
  changedAt: number;
}

/**
 * A project's tasks (null: the chats in no project, each one). In a repository, a task is a worktree the app made (not a
 * task's branch): its first chat open, its others, and its branches' agents' chats. Elsewhere, and for chats without a
 * folder (one added to Unassigned, say), each chat is one.
 */
export function kanbanTasks(state: AppState, project: Project | null, statuses: Record<string, WorktreeStatus> | undefined): KanbanTask[] {
  const open = state.threads.filter((t) => t.projectId === (project?.id ?? null) && !t.archivedAt);
  const replying = new Set(state.replying);
  const task = (chats: Thread[], worktreePath: string | null): KanbanTask => {
    const merge = worktreePath ? statuses?.[worktreePath]?.merge : undefined;
    const group = taskStatus(chats, { replying, requests: state.requests, subagents: state.subagents, merge });
    return { chat: chats[0], chats, worktreePath, group, changedAt: Math.max(...chats.map((t) => t.updatedAt)) };
  };
  const tasks: KanbanTask[] = [];
  const inWorktrees = project?.path && project.git;
  for (const chat of open) {
    if (inWorktrees && chat.worktreePath !== null) continue;
    tasks.push(task([chat], chat.worktreePath));
  }
  if (project && inWorktrees) {
    const chatsIn = (path: string) => open.filter((t) => t.worktreePath === path).sort((a, b) => a.createdAt - b.createdAt);
    for (const worktree of project.worktrees.filter((w) => !w.task)) {
      const own = chatsIn(worktree.path);
      if (own.length === 0) continue;
      const agents = project.worktrees.filter((w) => w.task === worktree.path).flatMap((w) => chatsIn(w.path));
      tasks.push(task([...own, ...agents], worktree.path));
    }
  }
  return tasks.sort((a, b) => b.changedAt - a.changedAt);
}

interface KanbanProps {
  state: AppState;
  /** null: projectless, the chats in no project (no review bots, nothing shared). */
  project: Project | null;
  /** The new chat's input box, kept at the bottom. */
  composer: ReactNode;
  /** A task's row clicked: its first chat. */
  onOpen(chat: Thread): void;
  /** An Unassigned task's Start. */
  onStart(chat: Thread): void;
  /** Someone else's task's row clicked, shared with the org: it, to read. */
  onOpenRemote(task: RemoteTask): void;
  /** A review bot's row clicked (its page), or + (null: a new bot's). */
  onOpenBot(botId: string | null): void;
  /** What a task's row's menu does, as its sidebar row's does (the sidebar's actions). */
  actions: TaskMenuActions & { finishRename(threadId: string, title: string | null): void };
}

/**
 * A project's home (docs/design.md, The Kanban): its tasks in groups, this computer's and those shared with the org picked
 * from elsewhere (only to read), newest first; then the input box that starts another.
 */
export function Kanban({ state, project, composer, onOpen, onStart, onOpenRemote, onOpenBot, actions }: KanbanProps) {
  // The task whose name is being typed in place (its chat's id), from its menu's Rename.
  const [renaming, setRenaming] = useState<string | null>(null);
  const statuses = useProjectStatus(project?.id ?? null);
  // Its review bots, and their runs: each task's badges, by its pull request.
  const bots = useBots(project?.id ?? null);
  const runs = useProjectRuns(project?.id ?? null);
  const tasks = useMemo(() => kanbanTasks(state, project, statuses), [state, project, statuses]);
  const remote = useMemo(() => (project ? state.remoteTasks.filter((t) => t.projectId === project.id) : []), [state.remoteTasks, project]);
  const replying = useMemo(() => new Set(state.replying), [state.replying]);
  // A task here kept on this Mac: its crossed eye at its row's very left, and the space for it at every row's. Chats in no
  // project are never shared, so theirs have none.
  const eyeSlot = !!project && tasks.some((t) => t.chat.visibility !== "shared");
  const [doneOpen, setDoneOpen] = useState(false);
  return (
    <div className="kanban">
      <header className="bar">
        <span className="bar-title">{project ? `Project ${project.name}` : "projectless"}</span>
      </header>
      <div className="kanban-scroll">
        {/* Its tasks, in the middle of the space there is when they're few; its review bots at the bottom, apart from them. */}
        <div className="kanban-tasks">
          {GROUPS.map(({ id, label }) => {
            // This computer's and others', newest first.
            const inGroup = [
              ...tasks.filter((t) => t.group === id).map((task) => ({ at: task.changedAt, local: task, remote: null })),
              ...remote.filter((t) => t.status === id).map((task) => ({ at: task.updatedAt, local: null, remote: task })),
            ].sort((a, b) => b.at - a.at);
            if (inGroup.length === 0) return null;
            const folds = id === "done";
            const heading = (
              <>
                {label}
                <span className="count">{inGroup.length}</span>
                {folds && <Caret open={doneOpen} />}
              </>
            );
            return (
              <section key={id} className="kanban-group" data-group={id}>
                {folds ? (
                  <button type="button" className="divider kanban-fold" aria-expanded={doneOpen} onClick={() => setDoneOpen((open) => !open)}>
                    {heading}
                  </button>
                ) : (
                  <h2 className="divider">{heading}</h2>
                )}
                {(!folds || doneOpen) &&
                  inGroup.map(({ local: task, remote: theirs }) =>
                    task ? (
                      <TaskRow
                        key={task.chat.id}
                        task={task}
                        status={task.worktreePath ? statuses?.[task.worktreePath] : undefined}
                        unmerged={project?.worktrees.filter((w) => !!task.worktreePath && w.task === task.worktreePath && statuses?.[w.path]?.merge === "unmerged").length ?? 0}
                        eyeSlot={eyeSlot}
                        project={project}
                        actions={actions}
                        renaming={renaming === task.chat.id}
                        onRename={() => setRenaming(task.chat.id)}
                        onRenamed={(title) => {
                          setRenaming(null);
                          actions.finishRename(task.chat.id, title);
                        }}
                        replying={replying}
                        state={state}
                        badges={<BotBadges bots={bots} runs={latestRuns(runs, (task.worktreePath && statuses?.[task.worktreePath]?.pr?.number) || undefined)} />}
                        onOpen={() => onOpen(task.chat)}
                        onStart={() => onStart(task.chat)}
                      />
                    ) : (
                      theirs && (
                        <RemoteRow key={theirs.id} task={theirs} eyeSlot={eyeSlot} badges={<BotBadges bots={bots} runs={latestRuns(runs, theirs.prNumber ?? undefined)} />} onOpen={() => onOpenRemote(theirs)} />
                      )
                    ),
                  )}
              </section>
            );
          })}
        </div>
        {project && <BotsSection project={project} onOpen={onOpenBot} />}
      </div>
      {composer}
    </div>
  );
}

/** Someone else's task, shared with the org: its row as a task's is (docs/design.md, Task row), working while it is, with who made it. */
function RemoteRow({ task, eyeSlot, badges, onOpen }: { task: RemoteTask; eyeSlot: boolean; badges: ReactNode; onOpen(): void }) {
  return (
    <div
      className="list-item task-row"
      role="button"
      tabIndex={0}
      data-title={task.title}
      data-remote=""
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {/* Shared, so never crossed: the eye's space, while a task here is kept on its Mac. */}
      <PrivateMark kept={false} slot={eyeSlot} />
      {task.status === "working" ? (
        <span className="row-dot">
          <ActivityDot activity="replying" label="In progress" />
        </span>
      ) : task.status === "needs_you" ? (
        <span className="row-dot">
          <ActivityDot activity="waiting" label={`Waiting for ${task.creatorName}`} />
        </span>
      ) : (
        <span className="row-dot" />
      )}
      <span className="label">{task.title}</span>
      <span className="task-row-end">
        <span className="task-creator">{task.creatorName}</span>
        {badges}
      </span>
    </div>
  );
}

/**
 * At a task row's very left: the crossed eye, for a task kept on this Mac; else, while another row on the Kanban has one, its
 * space, so the rows' titles line up (as Past chats leaves a logo's space).
 */
function PrivateMark({ kept, slot }: { kept: boolean; slot: boolean }) {
  if (!kept) return slot ? <span className="task-private-slot" aria-hidden /> : null;
  return (
    <Tip label="Only on this Mac">
      <span className="task-private" role="img" aria-label="Only on this Mac">
        <EyeOff size={14} />
      </span>
    </Tip>
  );
}

/**
 * A task's row (docs/design.md, Task row), as its sidebar row looks: the crossed eye at its very left if it's kept on this
 * Mac, its state, its title; then who made it, its review bots' badges, and its line counts or what its pull request needs next,
 * as at the sidebar row's end; or Start.
 */
function TaskRow({
  task,
  status,
  unmerged,
  eyeSlot,
  project,
  actions,
  renaming,
  onRename,
  onRenamed,
  replying,
  state,
  badges,
  onOpen,
  onStart,
}: {
  task: KanbanTask;
  status: WorktreeStatus | undefined;
  /** Another task on the Kanban is kept on this Mac: this one leaves its crossed eye's space too. */
  eyeSlot: boolean;
  /** Its branches with work not yet merged into it: merging them is what its pull request needs next. */
  unmerged: number;
  /** null: a chat in no project. */
  project: Project | null;
  actions: TaskMenuActions;
  /** Its name being typed in place, from its menu's Rename. */
  renaming: boolean;
  onRename(): void;
  onRenamed(title: string | null): void;
  replying: ReadonlySet<string>;
  state: AppState;
  /** Its review bots' badges, after its pull request's number. */
  badges: ReactNode;
  onOpen(): void;
  onStart(): void;
}) {
  const { chat } = task;
  const activity = rollUp(task.chats, replying, null, state.requests);
  // Its menu, right-clicked or from its ⋯, as its sidebar row's: its worktree's, in a repository; else its chat's.
  const openIn = useOpenIn();
  const worktree = task.worktreePath ? project?.worktrees.find((w) => w.path === task.worktreePath) : undefined;
  const menu =
    project && worktree
      ? worktreeMenu(openIn, { projectId: project.id, worktree, chats: task.chats.filter((t) => t.worktreePath === worktree.path), unmerged, actions, onRename })
      : chatMenu(chat, actions, onRename);
  return (
    <RightClickMenu entries={menu}>
      <div
        className="list-item task-row"
        role="button"
        tabIndex={0}
        data-title={chat.title}
        // Anywhere on it but its buttons opens it; its menu's entries do their own thing (React passes their clicks up to it,
        // though the menu isn't in it).
        onClick={(e) => {
          if (!renaming && e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest("button")) onOpen();
        }}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            onOpen();
          }
        }}
      >
        <PrivateMark kept={!!project && chat.visibility !== "shared"} slot={eyeSlot} />
        {/* Its state where its icon was: waiting on the user, a reply in progress, or unread; else its place, kept. */}
        <span className="row-dot">{activity && <ActivityDot activity={activity.activity} label={activity.label} />}</span>
        {renaming ? <NameInput className="row-input" label="Name" value={chat.title} onDone={onRenamed} /> : <span className="label">{chat.title}</span>}
        <span className="task-row-end">
          {chat.creator && <span className="task-creator">{chat.creator.name}</span>}
          {badges}
          {task.group === "unassigned" ? (
            <Tip label="Start">
              <button
                type="button"
                className="icon-button small"
                aria-label="Start"
                onClick={(e) => {
                  e.stopPropagation();
                  onStart();
                }}
              >
                <CircleArrowUp size={14} />
              </button>
            </Tip>
          ) : (
            // As at its sidebar row's end: its uncommitted lines, else what its pull request needs next.
            <>
              <LineCounts status={status} />
              <PrActionIcon status={status} unmerged={unmerged} />
            </>
          )}
          {/* Its ⋯, as a sidebar row's: shown on hover, its space kept so nothing moves. */}
          <span className="row-buttons">
            <MoreMenu entries={menu} />
          </span>
        </span>
      </div>
    </RightClickMenu>
  );
}
