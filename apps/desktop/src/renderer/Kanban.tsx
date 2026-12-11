import clsx from "clsx";
import { Check, ChevronRight, Play, User, Users } from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import { DropdownMenu } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { taskStatus, type TaskStatus } from "../shared/kanban";
import { PRIORITIES, type AppState, type Priority, type Project, type RemoteTask, type Thread, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { NameInput } from "./NameInput";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { usePopupBounds } from "./popups";
import { statusQuery, useUpdateState } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { chatMenu, worktreeMenu, type TaskMenuActions } from "./taskMenu";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";
import { showError } from "./ui/ErrorPopups";

/**
 * Linear's statuses, as the board shows a task's (its TaskStatus, shared/kanban.ts: worked out, and shared with the team): Todo,
 * it waits on you; In Progress, an agent's at work on it; In Review, its agents are done, its pull request open or not;
 * Backlog, not started; Done, merged. Its groups, in this order.
 */
type Status = "todo" | "in_progress" | "in_review" | "backlog" | "done";
const STATUS: Record<TaskStatus, Status> = { needs_you: "todo", working: "in_progress", ready: "in_review", in_pr: "in_review", unassigned: "backlog", done: "done" };
const GROUPS: { id: Status; label: string }[] = [
  { id: "todo", label: "Todo" },
  { id: "in_progress", label: "In Progress" },
  { id: "in_review", label: "In Review" },
  { id: "backlog", label: "Backlog" },
  { id: "done", label: "Done" },
];

/** Each status's icon as Linear draws it, 14 square: a ring (dashed, Backlog's), half or three quarters filled as it goes; Done's, a disc with a check cut out. */
const RING = <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="2" />;
const DRAWN: Record<Status, ReactNode> = {
  todo: RING,
  in_progress: <>{RING}<path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" /></>,
  in_review: <>{RING}<path d="M7 7V3.5a3.5 3.5 0 1 1-3.5 3.5z" fill="currentColor" /></>,
  backlog: <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="1.571 1.571" strokeDashoffset="0.785" />,
  done: <path d="M7 0a7 7 0 1 0 0 14A7 7 0 0 0 7 0Zm4.1 5.1a.85.85 0 0 0-1.2-1.2L5.5 8.3 4.1 6.9a.85.85 0 0 0-1.2 1.2l2 2a.85.85 0 0 0 1.2 0Z" fill="currentColor" fillRule="evenodd" />,
};

/** A status's icon, in its color (styles.css). */
function StatusIcon({ status }: { status: Status }) {
  return (
    <svg className="status-icon" data-status={status} width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      {DRAWN[status]}
    </svg>
  );
}

/** A task: its swarm manager (the chat its row opens), all of its chats (its agents' on its branches too), and its subtasks. */
export interface KanbanTask {
  chat: Thread;
  chats: Thread[];
  /** Its agents made from backlog tasks, oldest first: rows of their own, under its. */
  subtasks: Thread[];
  worktreePath: string | null;
  group: TaskStatus;
  /** When any of its chats last changed. */
  changedAt: number;
}

/**
 * A project's tasks (null: the chats in no project, each one). In a repository, a task is a worktree the app made (not a
 * task's branch): its first chat open, its others, and its branches' agents' chats. Elsewhere, and for chats without a
 * folder (one added to the backlog, say), each chat is one.
 */
export function kanbanTasks(state: AppState, project: Project | null, statuses: Record<string, WorktreeStatus> | undefined): KanbanTask[] {
  const open = state.threads.filter((t) => t.projectId === (project?.id ?? null) && !t.archivedAt);
  const replying = new Set(state.replying);
  const task = (chats: Thread[], worktreePath: string | null): KanbanTask => {
    const merge = worktreePath ? statuses?.[worktreePath]?.merge : undefined;
    const group = taskStatus(chats, { replying, requests: state.requests, subagents: state.subagents, merge });
    // Its swarm manager first: its first chat with no role.
    const ordered = [...chats.filter((t) => !t.role), ...chats.filter((t) => t.role)];
    return { chat: ordered[0], chats: ordered, subtasks: chats.filter((t) => t.role === "subtask"), worktreePath, group, changedAt: Math.max(...chats.map((t) => t.updatedAt)) };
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

/** A row on the board: a task of this computer's, or one shared with the team from elsewhere (only to read). */
type Row = {
  key: string;
  title: string;
  group: TaskStatus;
  at: number;
  person: string | null;
  /** Who sees it: the team, or just whoever made it; null, a chat in no project (never shared). */
  shared: boolean | null;
  priority: Priority | undefined;
  pr: number | null;
  /** Its project's name, on a board of every project's. */
  place: string | null;
} & ({ kind: "local"; task: KanbanTask } | { kind: "remote"; task: RemoteTask } | { kind: "subtask"; chat: Thread });

/** Which rows show: by who sees them, and by who made them (null: everyone). */
interface Filter {
  seen: "all" | "shared" | "private";
  person: string | null;
}

const rank = (p: Priority | undefined) => (p ? PRIORITIES.indexOf(p) : PRIORITIES.length);

/** Which tasks a board shows: a project's; the chats in no project (nothing shared); or every project's (the sidebar's Projects). */
export type Scope = { kind: "project"; project: Project } | { kind: "none" } | { kind: "all" };

interface KanbanProps {
  state: AppState;
  scope: Scope;
  /** The new task's input box, kept at the bottom (none on every project's). */
  composer: ReactNode;
  /** A task's row clicked: its first chat. */
  onOpen(chat: Thread): void;
  /** A backlog task's Start. */
  onStart(chat: Thread): void;
  /** Someone else's task's row clicked, shared with the team: it, to read. */
  onOpenRemote(task: RemoteTask): void;
  /** The project's settings, from its ⋯. */
  onOpenSettings(projectId: string): void;
  /** Its name, double-clicked and typed in place. */
  onRenameProject(projectId: string, name: string): void;
  /** What a task's row's menu does. */
  actions: TaskMenuActions & { finishRename(threadId: string, title: string | null): void };
}

/** How long ago, as a few letters: "now", "5m", "3h", "2d", "4w", "1y". */
function since(at: number): string {
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

/**
 * A project's board, as Linear has one: its name, its filters (who sees a task, who made it) and ⋯ (its settings, and Just
 * me, which keeps the next task made off the team); its tasks in groups, most urgent then newest first, this computer's and
 * those shared from elsewhere (only to read); then the box that makes another.
 */
export function Kanban({ state, scope, composer, onOpen, onStart, onOpenRemote, onOpenSettings, onRenameProject, actions }: KanbanProps) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : project ? [project] : []), [scope.kind, project, state.projects]);
  const [renamingProject, setRenamingProject] = useState(false);
  // The task whose name is being typed in place (its chat's id), from its menu's Rename.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<Status>>(() => new Set(["done"]));
  // Each board's filters, kept as it's left.
  const [filters, setFilters] = useState<Readonly<Record<string, Filter>>>({});
  const scopeKey = project?.id ?? scope.kind;
  const filter = filters[scopeKey] ?? { seen: "all", person: null };
  const setFilter = (next: Filter) => setFilters((all) => ({ ...all, [scopeKey]: next }));
  // Its projects' worktrees' state (pull requests, merges), by worktree; a project's own board keeps it fresh.
  const statuses = useQueries({
    queries: projects.map((p) => ({ ...statusQuery(p.id), staleTime: 0, refetchInterval: project ? 5000 : false, refetchOnWindowFocus: true })),
    combine: (all): Record<string, WorktreeStatus> => Object.assign({}, ...all.map((q) => q.data ?? {})),
  });
  const openIn = useOpenIn();
  const update = useUpdateState();
  const incognito = useIncognito(project?.id);
  const me = state.cloud.me?.name ?? null;

  const rows = useMemo((): Row[] => {
    const placeOf = (projectId: string | null) => (scope.kind === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
    const tasks = scope.kind === "none" ? kanbanTasks(state, null, undefined) : projects.flatMap((p) => kanbanTasks(state, p, statuses));
    const local = tasks.map(
      (task): Row => ({
        kind: "local",
        task,
        key: task.chat.id,
        title: task.chat.title,
        group: task.group,
        at: task.changedAt,
        person: me ?? task.chat.creator?.name ?? null,
        shared: scope.kind === "none" ? null : task.chat.visibility === "shared",
        priority: task.chat.priority,
        pr: (task.worktreePath && statuses[task.worktreePath]?.pr?.number) || null,
        place: placeOf(task.chat.projectId),
      }),
    );
    const remote = state.remoteTasks
      .filter((t) => projects.some((p) => p.id === t.projectId))
      .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: task.status, at: task.updatedAt, person: task.creatorName, shared: true, priority: undefined, pr: task.prNumber, place: placeOf(task.projectId) }));
    return [...local, ...remote].sort((a, b) => rank(a.priority) - rank(b.priority) || b.at - a.at);
  }, [state, scope.kind, projects, statuses, me]);
  const people = [...new Set([me, ...rows.map((r) => r.person)])].filter((p): p is string => !!p && rows.some((r) => r.person === p));
  const shown = rows.filter((r) => (filter.seen === "all" || r.shared === (filter.seen === "shared")) && (!filter.person || r.person === filter.person));
  // A task's subtasks, each a row of its own right under its, in whatever state it's in.
  const replying = new Set(state.replying);
  const withSubtasks = (row: Row): Row[] => [
    row,
    ...(row.kind === "local" ? row.task.subtasks : []).map(
      (chat): Row => ({ kind: "subtask", chat, key: chat.id, title: chat.title, group: taskStatus([chat], { replying, requests: state.requests, subagents: state.subagents }), at: chat.updatedAt, person: row.person, shared: row.shared, priority: chat.priority, pr: null, place: null }),
    ),
  ];
  const groups = GROUPS.map((g) => ({ ...g, rows: shown.filter((r) => STATUS[r.group] === g.id).flatMap(withSubtasks) })).filter((g) => g.rows.length > 0);

  const fold = (id: Status) =>
    setFolded((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const setPriority = (threadId: string, priority: Priority | null) =>
    void update(
      () => api.setPriority(threadId, priority),
      (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? { ...t, priority: priority ?? undefined } : t)) }),
    ).catch((err: unknown) => showError("Couldn’t set its priority", err));
  const priorityMenu = (chat: Thread): MenuEntry[] =>
    [null, ...PRIORITIES].map((p) => ({ label: p ? PRIORITY_LABEL[p] : "No priority", icon: <PriorityIcon priority={p ?? undefined} />, checked: (chat.priority ?? null) === p, run: () => setPriority(chat.id, p) }));
  const menuOf = (row: Row): MenuEntry[] | null => {
    if (row.kind === "remote") return null;
    if (row.kind === "subtask") return [{ label: "Priority", submenu: priorityMenu(row.chat) }, "separator", ...chatMenu(row.chat, actions, () => setRenaming(row.chat.id))];
    const { task } = row;
    const where = projects.find((p) => p.id === task.chat.projectId);
    const worktree = task.worktreePath ? where?.worktrees.find((w) => w.path === task.worktreePath) : undefined;
    const onRename = () => setRenaming(task.chat.id);
    const unmerged = where?.worktrees.filter((w) => w.task === task.worktreePath && statuses[w.path]?.merge === "unmerged").length ?? 0;
    const own = where && worktree ? worktreeMenu(openIn, { projectId: where.id, worktree, chats: task.chats.filter((t) => t.worktreePath === worktree.path), unmerged, actions, onRename }) : chatMenu(task.chat, actions, onRename);
    return [{ label: "Priority", submenu: priorityMenu(task.chat) }, "separator", ...own];
  };

  return (
    <div className={clsx("kanban", incognito && "incognito")}>
      {/* Its title bar, as a task's (docs/design.md, Bar): its name, double-clicked to rename; a person after it in Just me. */}
      <header className="bar page-title board-bar">
        {renamingProject && project ? (
          <NameInput
            className="board-rename"
            label="Name"
            value={project.name}
            onDone={(name) => {
              setRenamingProject(false);
              if (name) onRenameProject(project.id, name);
            }}
          />
        ) : (
          <span className="bar-title board-title" onDoubleClick={() => project && setRenamingProject(true)}>
            {project ? project.name : scope.kind === "all" ? "All projects" : "No project"}
          </span>
        )}
        {incognito && (
          <Tip label="Just me: the next task isn't shared with your team">
            <span className="board-ghost" role="img" aria-label="Just me">
              <User size={14} />
            </span>
          </Tip>
        )}
      </header>
      {/* Its filters and a project's ⋯, at the top right of its column, kept there as its tasks scroll. */}
      {scope.kind !== "none" && (
        <div className="board-tools">
          <Filters filter={filter} people={people} onChange={setFilter} />
          {project && (
            <MoreMenu
              className="icon-button board-more"
              entries={[
                { label: "Settings…", run: () => onOpenSettings(project.id) },
                { label: "Just me", checked: incognito, run: () => setIncognito(project.id, !incognito) },
              ]}
            />
          )}
        </div>
      )}
      <div className="kanban-scroll">
        <div className="kanban-tasks">
          {groups.length === 0 && <p className="empty">{rows.length > 0 ? "No tasks match" : "No tasks yet"}</p>}
          {groups.map(({ id, label, rows: inGroup }) => (
            <section key={id} className="kanban-group" data-group={id}>
              <button type="button" className="kanban-heading" aria-expanded={!folded.has(id)} onClick={() => fold(id)}>
                <ChevronRight size={14} className={clsx("kanban-caret", !folded.has(id) && "open")} />
                <StatusIcon status={id} />
                <span className="label">{label}</span>
                <span className="kanban-count">{inGroup.length}</span>
              </button>
              {!folded.has(id) &&
                inGroup.map((row) => (
                  <TaskRow
                    key={row.key}
                    row={row}
                    shownIn={id}
                    menu={menuOf(row)}
                    priorityMenu={row.kind === "local" ? priorityMenu(row.task.chat) : row.kind === "subtask" ? priorityMenu(row.chat) : null}
                    renaming={renaming === row.key}
                    onRenamed={(title) => {
                      setRenaming(null);
                      actions.finishRename(row.key, title);
                    }}
                    onOpen={() => (row.kind === "remote" ? onOpenRemote(row.task) : onOpen(row.kind === "local" ? row.task.chat : row.chat))}
                    onStart={row.kind === "local" && row.group === "unassigned" ? () => onStart(row.task.chat) : null}
                  />
                ))}
            </section>
          ))}
        </div>
      </div>
      {composer}
    </div>
  );
}

/** Its filters, quiet at the title bar's right: only what's shared, or only what's just yours; and who made them, their faces. */
function Filters({ filter, people, onChange }: { filter: Filter; people: string[]; onChange(filter: Filter): void }) {
  const bounds = usePopupBounds();
  const seen = [
    { id: "shared", label: "Only shared with your team", icon: Users },
    { id: "private", label: "Only just you", icon: User },
  ] as const;
  const faces = filter.person ? [filter.person, ...people.filter((p) => p !== filter.person)] : people;
  const pick = (person: string | null) => onChange({ ...filter, person });
  return (
    <div className="board-filters">
      <div className="segmented" role="group" aria-label="Who sees them">
        {seen.map(({ id, label, icon: Icon }) => (
          <Tip key={id} label={label}>
            <button type="button" aria-label={label} aria-pressed={filter.seen === id} onClick={() => onChange({ ...filter, seen: filter.seen === id ? "all" : id })}>
              <Icon size={14} />
            </button>
          </Tip>
        ))}
      </div>
      {people.length > 0 && <DropdownMenu.Root>
        <Tip label="Who made them">
          <DropdownMenu.Trigger asChild>
            <button type="button" className="facepile" aria-label="Who made them" data-filtered={filter.person ? "" : undefined}>
              {faces.slice(0, 3).map((name, i) => (
                // The first on top, the others tucked under it.
                <span key={name} className={clsx("facepile-face", filter.person && name !== filter.person && "faded")} style={{ zIndex: 3 - i }}>
                  <Avatar name={name} />
                </span>
              ))}
              {faces.length > 3 && <span className="facepile-more">+{faces.length - 3}</span>}
            </button>
          </DropdownMenu.Trigger>
        </Tip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="menu" align="end" sideOffset={4} {...bounds}>
            <div className="menu-scroll">
              {[null, ...people].map((name) => (
                <DropdownMenu.Item key={name ?? ""} className="menu-item" onSelect={() => pick(name)}>
                  {name ? <Avatar name={name} /> : <Users size={14} />}
                  <span className="label">{name ?? "Everyone"}</span>
                  {filter.person === name && <Check size={14} className="menu-check" />}
                </DropdownMenu.Item>
              ))}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>}
    </div>
  );
}

/**
 * A task's row, as Linear's: its priority (its own tasks', clicked, a menu to change it) and its group's icon; its title (its
 * pull request's number after it); who sees it, who made it and when it last changed; Start (a backlog task's) and ⋯, on hover.
 */
function TaskRow({
  row,
  shownIn,
  menu,
  priorityMenu,
  renaming,
  onRenamed,
  onOpen,
  onStart,
}: {
  row: Row;
  /** The group it's listed under, whose heading has its status's icon. */
  shownIn: Status;
  /** Its menu, right-clicked or from its ⋯; null, someone else's (only to read). */
  menu: MenuEntry[] | null;
  priorityMenu: MenuEntry[] | null;
  renaming: boolean;
  onRenamed(title: string | null): void;
  onOpen(): void;
  onStart: (() => void) | null;
}) {
  // Its status is its group's heading's; only a subtask's own, under its task's group, is shown on it, if it's another (still).
  const sub = row.kind === "subtask";
  const own = sub && STATUS[row.group] !== shownIn ? STATUS[row.group] : null;
  const line = (
    <div
      className={clsx("list-item task-row", sub && "sub")}
      role="button"
      tabIndex={0}
      data-title={row.title}
      data-remote={row.kind === "remote" ? "" : undefined}
      // Anywhere on it but its buttons opens it (React passes its menus' clicks up to it, though they're not in it).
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
      {/* A subtask's: a branch from its task's row, as Linear marks a sub-issue, where a task's priority is. */}
      <span className="task-priority">
        {!sub && priorityMenu && (
          <MoreMenu entries={priorityMenu} label={`Priority: ${row.priority ? PRIORITY_LABEL[row.priority] : "None"}`} className="row-button">
            <PriorityIcon priority={row.priority} />
          </MoreMenu>
        )}
      </span>
      <span className="task-title">
        {own && <StatusIcon status={own} />}
        {sub && row.priority && <PriorityIcon priority={row.priority} />}
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <span className="label">{row.title}</span>}
        {row.pr && <span className="tag">#{row.pr}</span>}
        {row.place && <span className="tag">{row.place}</span>}
      </span>
      <span className="task-share">
        {row.shared !== null && (
          <Tip label={row.shared ? "Shared with your team" : "Just you: not shared with your team"}>
            <span className="task-share-icon" role="img" aria-label={row.shared ? "Shared with your team" : "Just you"}>
              {row.shared ? <Users size={14} /> : <User size={14} />}
            </span>
          </Tip>
        )}
      </span>
      <span className="task-person">
        {row.person && (
          <Tip label={row.person}>
            <span className="task-avatar">
              <Avatar name={row.person} />
            </span>
          </Tip>
        )}
      </span>
      <span className="task-time">{since(row.at)}</span>
      <span className="task-actions">
        <span className="row-buttons">
          {onStart && (
            <Tip label="Start">
              <button type="button" className="row-button" aria-label="Start" onClick={onStart}>
                <Play size={14} />
              </button>
            </Tip>
          )}
          {menu && <MoreMenu entries={menu} />}
        </span>
      </span>
    </div>
  );
  return menu ? <RightClickMenu entries={menu}>{line}</RightClickMenu> : line;
}
