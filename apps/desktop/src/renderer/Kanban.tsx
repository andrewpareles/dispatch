import clsx from "clsx";
import { CircleAlert, CircleArrowUp, CircleCheck, CircleDashed, GitMerge, GitPullRequest, Laptop, LoaderCircle, Users, type LucideIcon } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { taskStatus, waitingFor, type TaskStatus } from "../shared/kanban";
import type { AppState, Project, RemoteTask, Thread, UserRequest, WorktreeStatus } from "../shared/types";
import { useOpenIn } from "./fileMenu";
import { LineCounts } from "./Indicators";
import { NameInput } from "./NameInput";
import { BotBadges, BotsSection, latestRuns, useBots, useProjectRuns } from "./PrBots";
import { PrActionIcon } from "./prAction";
import { useProjectStatus } from "./queries";
import { MoreMenu, RightClickMenu } from "./RightClickMenu";
import { chatMenu, worktreeMenu, type TaskMenuActions } from "./taskMenu";
import { ago } from "./time";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";
import { Caret } from "./ui/Caret";

/** The Kanban's groups, in order, each with its icon (docs/design.md, The Kanban): its color is its group's (ui.css). */
const GROUPS: { id: TaskStatus; label: string; icon: LucideIcon }[] = [
  { id: "needs_you", label: "Needs you", icon: CircleAlert },
  { id: "working", label: "Working", icon: LoaderCircle },
  { id: "ready", label: "Ready", icon: CircleCheck },
  { id: "in_pr", label: "In PR", icon: GitPullRequest },
  { id: "unassigned", label: "Unassigned", icon: CircleDashed },
  { id: "done", label: "Done", icon: GitMerge },
];

/** Where a task is: shared with the org, or kept on this Mac (docs/design.md, Place). */
type Place = "shared" | "private";

/** The Kanban's filters (docs/design.md, The Kanban): who made a task, and where it is; none on, all show. */
interface Filters {
  people: ReadonlySet<string>;
  places: ReadonlySet<Place>;
}

const NO_FILTERS: Filters = { people: new Set(), places: new Set() };

/** Each Kanban's filters, by project (null: No project's), kept while the app's open: back from a task, they're as they were. */
const filtersKept = new Map<string | null, Filters>();

function useFilters(projectId: string | null): [Filters, (next: Filters) => void] {
  const [filters, setFilters] = useState(() => filtersKept.get(projectId) ?? NO_FILTERS);
  // Another project's Kanban in its place: its own.
  const [shownFor, setShownFor] = useState(projectId);
  if (shownFor !== projectId) {
    setShownFor(projectId);
    setFilters(filtersKept.get(projectId) ?? NO_FILTERS);
  }
  const set = (next: Filters) => {
    filtersKept.set(projectId, next);
    setFilters(next);
  };
  return [filters, set];
}

const toggled = <T,>(set: ReadonlySet<T>, value: T): ReadonlySet<T> => {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
};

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
  /** null: No project, the chats in none (no PR reviewers, nothing shared). */
  project: Project | null;
  /** The new chat's input box, kept at the bottom. */
  composer: ReactNode;
  /** A task's row clicked: its first chat. */
  onOpen(chat: Thread): void;
  /** An Unassigned task's Start. */
  onStart(chat: Thread): void;
  /** Someone else's task's row clicked, shared with the org: it, to read. */
  onOpenRemote(task: RemoteTask): void;
  /** A PR reviewer's row clicked (its page), or + (null: a new bot's). */
  onOpenBot(botId: string | null): void;
  /** What a task's row's menu does, as its sidebar row's does (the sidebar's actions). */
  actions: TaskMenuActions & { finishRename(threadId: string, title: string | null): void };
}

/**
 * A project's home (docs/design.md, The Kanban): its tasks in groups, a table, this computer's and those shared with the org
 * picked from elsewhere (only to read), newest first; then the input box that starts another.
 */
export function Kanban({ state, project, composer, onOpen, onStart, onOpenRemote, onOpenBot, actions }: KanbanProps) {
  // The task whose name is being typed in place (its chat's id), from its menu's Rename.
  const [renaming, setRenaming] = useState<string | null>(null);
  const statuses = useProjectStatus(project?.id ?? null);
  // Its PR reviewers, and their runs: each task's badges, by its pull request.
  const bots = useBots(project?.id ?? null);
  const runs = useProjectRuns(project?.id ?? null);
  const tasks = useMemo(() => kanbanTasks(state, project, statuses), [state, project, statuses]);
  const remote = useMemo(() => (project ? state.remoteTasks.filter((t) => t.projectId === project.id) : []), [state.remoteTasks, project]);
  const replying = useMemo(() => new Set(state.replying), [state.replying]);
  // The groups folded: Done at first; any, by its heading. A group's rows are drawn once it's first open, then kept, so they
  // slide shut and open (a folded one's out of reach).
  const [folded, setFolded] = useState<ReadonlySet<TaskStatus>>(() => new Set(["done"]));
  const [opened, setOpened] = useState<ReadonlySet<TaskStatus>>(() => new Set(GROUPS.map((g) => g.id).filter((id) => id !== "done")));
  const fold = (id: TaskStatus) => {
    setFolded((was) => toggled(was, id));
    setOpened((was) => (was.has(id) ? was : new Set([...was, id])));
  };
  // Who made a task of this computer's (the person column): you, by the account's name as it is now.
  const me = state.cloud.me?.name ?? null;
  const personOf = (task: KanbanTask) => me ?? task.chat.creator?.name ?? null;
  const placeOf = (task: KanbanTask): Place => (project && task.chat.visibility === "shared" ? "shared" : "private");
  const [filters, setFilters] = useFilters(project?.id ?? null);
  const shows = (person: string | null, place: Place) =>
    (filters.people.size === 0 || (person !== null && filters.people.has(person))) && (filters.places.size === 0 || filters.places.has(place));
  // Who made its tasks, to filter by: you first, then the others as they come.
  const people = [...new Set([...tasks.map(personOf), ...remote.map((t) => t.creatorName)].filter((name): name is string => !!name))];
  // Where, to filter by: a project's tasks are shared or this Mac's; No project's are all this Mac's.
  const places: Place[] = project ? ["shared", "private"] : [];
  // Its groups with tasks the filters show: this computer's and others', newest first.
  const groups = GROUPS.map((group) => ({
    ...group,
    inGroup: [
      ...tasks.filter((t) => t.group === group.id && shows(personOf(t), placeOf(t))).map((task) => ({ at: task.changedAt, local: task, remote: null })),
      ...remote.filter((t) => t.status === group.id && shows(t.creatorName, "shared")).map((task) => ({ at: task.updatedAt, local: null, remote: task })),
    ].sort((a, b) => b.at - a.at),
  })).filter((group) => group.inGroup.length > 0);
  return (
    <div className="kanban">
      <header className="bar">
        <span className="bar-title">{project ? `Project ${project.name}` : "No project"}</span>
      </header>
      <div className="kanban-scroll">
        {/* Its tasks from the top, a table under its filters and head; its PR reviewers at the bottom, apart from them. */}
        <div className="kanban-tasks">
          {(tasks.length > 0 || remote.length > 0) && (places.length > 0 || people.length > 0) && (
            <KanbanFilters people={people} places={places} filters={filters} onChange={setFilters} />
          )}
          {groups.length > 0 && <KanbanHead />}
          {groups.length === 0 && (tasks.length > 0 || remote.length > 0) && <p className="empty">No tasks</p>}
          {groups.map(({ id, label, icon: Icon, inGroup }) => {
            const open = !folded.has(id);
            return (
              <section key={id} className="kanban-group" data-group={id}>
                {/* Its caret, icon and name (no count, no line): clicked, it folds or opens, its rows sliding shut or open. */}
                <button type="button" className="divider bare kanban-heading" aria-expanded={open} aria-controls={`kanban-rows-${id}`} onClick={() => fold(id)}>
                  <Caret open={open} />
                  <Icon size={14} className={clsx("kanban-group-icon", id === "working" && "spin")} />
                  <span className="label">{label}</span>
                </button>
                <div id={`kanban-rows-${id}`} className="kanban-rows" data-open={open} inert={!open}>
                  <div className="kanban-rows-inner">
                  {opened.has(id) && inGroup.map(({ local: task, remote: theirs }) =>
                    task ? (
                      <TaskRow
                        key={task.chat.id}
                        task={task}
                        status={task.worktreePath ? statuses?.[task.worktreePath] : undefined}
                        unmerged={project?.worktrees.filter((w) => !!task.worktreePath && w.task === task.worktreePath && statuses?.[w.path]?.merge === "unmerged").length ?? 0}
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
                        person={me ?? task.chat.creator?.name ?? null}
                        badges={<BotBadges bots={bots} runs={latestRuns(runs, (task.worktreePath && statuses?.[task.worktreePath]?.pr?.number) || undefined)} />}
                        onOpen={() => onOpen(task.chat)}
                        onStart={() => onStart(task.chat)}
                      />
                    ) : (
                      theirs && (
                        <RemoteRow key={theirs.id} task={theirs} badges={<BotBadges bots={bots} runs={latestRuns(runs, theirs.prNumber ?? undefined)} />} onOpen={() => onOpenRemote(theirs)} />
                      )
                    ),
                  )}
                  </div>
                </div>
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

/** The table's head (docs/design.md, The Kanban): its columns' names, over its rows, in their columns. */
function KanbanHead() {
  return (
    <div className="kanban-head" aria-hidden>
      <span>Task</span>
      <span className="kanban-head-end">Changes</span>
      <span>PR</span>
      <span>By</span>
      <span className="kanban-head-end">Updated</span>
      <span />
    </div>
  );
}

/**
 * The Kanban's filters, a row over its table at its right (docs/design.md, The Kanban): where (the org's icon, shared; a
 * laptop, this Mac; a project's only) and who (each one's Avatar, their name its tooltip). Clicked, only theirs show, as many
 * as are on; none on, all do.
 */
function KanbanFilters({ people, places, filters, onChange }: { people: string[]; places: Place[]; filters: Filters; onChange(next: Filters): void }) {
  return (
    <div className="kanban-filters">
      {places.length > 0 && (
        <span className="kanban-filter">
          {places.map((place) => {
            const label = place === "shared" ? "Shared with your org" : "Only on this Mac";
            const on = filters.places.has(place);
            return (
              <Tip key={place} label={label}>
                <button type="button" className={clsx("icon-button small", on && "on")} aria-label={label} aria-pressed={on} onClick={() => onChange({ ...filters, places: toggled(filters.places, place) })}>
                  {place === "shared" ? <Users size={14} /> : <Laptop size={14} />}
                </button>
              </Tip>
            );
          })}
        </span>
      )}
      {people.length > 0 && (
        <span className="kanban-filter">
          {people.map((name) => (
            <Tip key={name} label={name}>
              <button type="button" className="avatar-toggle" aria-label={name} aria-pressed={filters.people.has(name)} onClick={() => onChange({ ...filters, people: toggled(filters.people, name) })}>
                <Avatar name={name} />
              </button>
            </Tip>
          ))}
        </span>
      )}
    </div>
  );
}

/** Someone else's task, shared with the org: its row as a task's is (docs/design.md, Task row), its columns the same, working while it is. */
function RemoteRow({ task, badges, onOpen }: { task: RemoteTask; badges: ReactNode; onOpen(): void }) {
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
      <span className="task-title">
        <TaskPlace shared />
        <span className="label">{task.title}</span>
      </span>
      <span className="task-changes" />
      <span className="task-pr">
        {task.prNumber && <span>#{task.prNumber}</span>}
        {badges}
      </span>
      <TaskPerson name={task.creatorName} />
      <span className="task-time">{ago(task.updatedAt, true)}</span>
      <span className="task-actions" />
    </div>
  );
}


/** Where a task is (docs/design.md, Place), before its title, set as it's made: shared with the org, the org's icon (as the org switcher's); kept on this Mac, a laptop. */
function TaskPlace({ shared }: { shared: boolean }) {
  const label = shared ? "Shared with your org" : "Only on this Mac";
  return (
    <Tip label={label}>
      <span className="task-place" role="img" aria-label={label}>
        {shared ? <Users size={14} /> : <Laptop size={14} />}
      </span>
    </Tip>
  );
}

/** Who made a task (docs/design.md, Task row): their avatar alone, their name its tooltip. */
function TaskPerson({ name }: { name: string | null }) {
  return (
    <span className="task-person">
      {name && (
        <Tip label={name}>
          <span className="task-person-avatar" role="img" aria-label={name}>
            <Avatar name={name} />
          </span>
        </Tip>
      )}
    </span>
  );
}

/** What a task waits on you for, in a few words (its first chat that does, as its notification says it): its row's why. */
function waitsOn(task: KanbanTask, replying: ReadonlySet<string>, requests: UserRequest[]): string | null {
  for (const chat of task.chats) {
    const what = waitingFor(chat, { requests, replying: replying.has(chat.id) });
    if (what) return what;
  }
  return null;
}

/**
 * A task's row (docs/design.md, Task row), a table's, every row's columns the same: its state; where it is (the org's icon,
 * shared; a laptop, kept on this Mac) and its title; its uncommitted lines; its pull request (what it needs next, its number, its PR
 * reviewers' badges); who made it; when it last changed; Start (Unassigned) and its ⋯.
 */
function TaskRow({
  task,
  status,
  unmerged,
  project,
  actions,
  renaming,
  onRename,
  onRenamed,
  replying,
  state,
  person,
  badges,
  onOpen,
  onStart,
}: {
  task: KanbanTask;
  status: WorktreeStatus | undefined;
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
  /** Who made it. */
  person: string | null;
  /** Its PR reviewers' badges, after its pull request's number. */
  badges: ReactNode;
  onOpen(): void;
  onStart(): void;
}) {
  const { chat } = task;
  // Why it needs you, after its title, while it does.
  const why = waitsOn(task, replying, state.requests);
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
        {/* Shared with the org, or kept on this Mac (chats in no project always are); then its title. */}
        <span className="task-title">
          <TaskPlace shared={!!project && chat.visibility === "shared"} />
          {renaming ? <NameInput className="row-input" label="Name" value={chat.title} onDone={onRenamed} /> : <span className="label">{chat.title}</span>}
          {why && <span className="task-why">{why}</span>}
        </span>
        <span className="task-changes">
          <LineCounts status={status} />
        </span>
        {/* Its pull request: what it needs next, its number, its PR reviewers' badges. */}
        <span className="task-pr">
          <PrActionIcon status={status} unmerged={unmerged} />
          {status?.pr && <span>#{status.pr.number}</span>}
          {badges}
        </span>
        <TaskPerson name={person} />
        <span className="task-time">{ago(task.changedAt, true)}</span>
        <span className="task-actions">
          {task.group === "unassigned" && (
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
