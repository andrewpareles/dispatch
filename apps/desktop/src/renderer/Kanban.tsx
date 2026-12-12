import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { Check, Play, User, Users } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { taskStatus, type TaskStatus } from "../shared/kanban";
import { PRIORITIES, type AppState, type MergeState, type Priority, type Project, type Recurring, type RemoteTask, type Thread, type Worktree, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { Group } from "./BoardGroup";
import { byOrder, useBoardOrder, type Drag } from "./boardOrder";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { NameInput } from "./NameInput";
import { EVERY } from "./NewChat";
import { PRIORITY_LABEL, PriorityIcon } from "./Priority";
import { usePopupBounds } from "./popups";
import { statusQuery, useUpdateState } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import { Avatar, EveryoneAvatar } from "./ui/Avatar";
import { showError } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";

/**
 * Linear's statuses, as the board shows a task's (its TaskStatus, shared/kanban.ts: worked out, and shared with the team): Todo,
 * it waits on you; In Progress, an agent's at work on it; In Review, its agents are done, its pull request open or not;
 * Backlog, not started; Done, merged. Its groups, in this order, with Recurring (the recurring tasks, a section of their
 * own) before Done.
 */
type Status = "todo" | "in_progress" | "in_review" | "backlog" | "recurring" | "done";
const STATUS: Record<TaskStatus, Status> = { needs_you: "todo", working: "in_progress", ready: "in_review", in_pr: "in_review", unassigned: "backlog", done: "done" };
const GROUPS: { id: Status; label: string }[] = [
  { id: "todo", label: "Todo" },
  { id: "in_progress", label: "In Progress" },
  { id: "in_review", label: "In Review" },
  { id: "backlog", label: "Backlog" },
  { id: "recurring", label: "Recurring" },
  { id: "done", label: "Done" },
];

/**
 * Each status's icon as Linear draws it, 14 square: a ring (dashed, Backlog's), half or three quarters filled as it goes; Done's,
 * a disc with a check cut out. Recurring's, the task box's Recurring icon (lucide's Repeat, drawn at 14).
 */
const RING = <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="2" />;
const DRAWN: Record<Status, ReactNode> = {
  todo: RING,
  in_progress: <>{RING}<path d="M7 3.5a3.5 3.5 0 0 1 0 7z" fill="currentColor" /></>,
  in_review: <>{RING}<path d="M7 7V3.5a3.5 3.5 0 1 1-3.5 3.5z" fill="currentColor" /></>,
  backlog: <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="1.571 1.571" strokeDashoffset="0.785" />,
  recurring: (
    <g transform="scale(0.5833)" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v1a4 4 0 0 1-4 4H3" />
    </g>
  ),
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

interface TaskMenuActions {
  mergeBranches: (projectId: string, task: string) => void;
  archiveWorktree: (projectId: string, worktreePath: string) => void;
  deleteWorktree: (projectId: string, worktreePath: string) => void;
  remove: (threadId: string) => void;
  finishRename: (threadId: string, title: string | null) => void;
  removeRecurring: (id: string) => void;
}

/**
 * A task of this computer's (its swarm manager's chat, which it opens), one of its subtasks (right under it), one shared
 * with the team from elsewhere (only to read), or a recurring task (its runs going on right under it; `latest`, the last
 * it made, which it opens). `group`, its status on the board. `shared` null: a task never shared.
 */
type Row = { key: string; title: string; group: Status; at: number; person: string | null; shared: boolean | null; priority: Priority | undefined; rank: string | null; pr: number | null; place: string | null } & (
  | { kind: "local"; chat: Thread; subtasks: Thread[]; worktreePath: string | null }
  | { kind: "subtask"; chat: Thread }
  | { kind: "remote"; task: RemoteTask }
  | { kind: "recurring"; recurring: Recurring; runs: Row[]; latest: Thread | null }
);

/** A task a recurring task made: marked so (`recurringId`), or, made before they were, its project's with its name and words. */
const madeBy = (chat: Thread, r: Recurring) =>
  chat.recurringId === r.id ||
  (chat.recurringId === undefined && chat.projectId === r.projectId && chat.title === r.title && chat.messages.find((m) => m.role === "user")?.text.replace(/^\[text \d+\] /, "") === r.text);

interface Filter {
  seen: "all" | "shared" | "private";
  person: string | null;
}

export type Scope = { kind: "project"; project: Project } | { kind: "none" } | { kind: "all" };

type Statuses = Record<string, WorktreeStatus>;
type Context = { replying: ReadonlySet<string>; state: AppState };

const statusOf = (chats: Thread[], { replying, state }: Context, merge?: MergeState) =>
  taskStatus(chats, { replying, requests: state.requests, subagents: state.subagents, ...(merge && { merge }) });

const isChats = (chats: Thread[]): chats is [Thread, ...Thread[]] => chats.length > 0;

/**
 * A project's tasks (null: the chats in no project's). In a repository, a task is a worktree the app made (not a task's
 * branch): its chats and its branches' agents'. Elsewhere, and for a chat without a folder (one in the backlog), each chat.
 */
function tasksOf(context: Context, project: Project | null, statuses: Statuses) {
  const open = context.state.threads.filter((t) => t.projectId === (project?.id ?? null) && !t.archivedAt);
  const worktrees = project?.path && project.git ? project.worktrees : null;
  const chatsIn = (path: string) => open.filter((t) => t.worktreePath === path).sort((a, b) => a.createdAt - b.createdAt);
  const groups: { chats: [Thread, ...Thread[]]; worktreePath: string | null }[] = [
    ...open.filter((t) => !worktrees || t.worktreePath === null).map((t) => ({ chats: [t] satisfies [Thread], worktreePath: t.worktreePath })),
    ...(worktrees ?? []).flatMap((w) => {
      const own = chatsIn(w.path);
      const branches = worktrees?.filter((b) => b.task === w.path).flatMap((b) => chatsIn(b.path)) ?? [];
      return w.task || !isChats(own) ? [] : [{ chats: [...own, ...branches] satisfies [Thread, ...Thread[]], worktreePath: w.path }];
    }),
  ];
  return groups.map(({ chats, worktreePath }) => ({
    // Its swarm manager: its first chat with no role.
    chat: chats.find((t) => !t.role) ?? chats[0],
    subtasks: chats.filter((t) => t.role === "subtask"),
    worktreePath,
    group: statusOf(chats, context, worktreePath === null ? undefined : statuses[worktreePath]?.merge),
    at: Math.max(...chats.map((t) => t.updatedAt)),
  }));
}

function since(at: number): string {
  const seconds = Math.max(0, (Date.now() - at) / 1000);
  const units: [string, number][] = [["y", 365 * 86400], ["w", 7 * 86400], ["d", 86400], ["h", 3600], ["m", 60]];
  for (const [unit, size] of units) if (seconds >= size) return `${Math.floor(seconds / size)}${unit}`;
  return "now";
}

function withPriority(chat: Thread, priority: Priority | null): Thread {
  const { priority: _, ...rest } = chat;
  return priority ? { ...rest, priority } : rest;
}

/** A task's priority menu, as its row and its title bar have it: each priority, its own checked; picked, set at once, then saved. */
function usePriorityMenu(): (chat: Thread) => MenuEntry[] {
  const update = useUpdateState();
  const set = (threadId: string, priority: Priority | null) =>
    void update(
      () => api.setPriority(threadId, priority),
      (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? withPriority(t, priority) : t)) }),
    ).catch((err: unknown) => showError("Couldn’t set its priority", err));
  return (chat) =>
    [null, ...PRIORITIES].map((p) => ({ label: p ? PRIORITY_LABEL[p] : "No priority", icon: <PriorityIcon priority={p ?? undefined} />, checked: (chat.priority ?? null) === p, run: () => set(chat.id, p) }));
}

/** A task's facts at its title bar's right, as its row on the board has them: its priority (its menu changes it, as the row's does) and who made it. */
export function TaskFacts({ state, task }: { state: AppState; task: Thread }) {
  const priorityMenu = usePriorityMenu();
  const person = state.cloud.me?.name ?? task.creator?.name ?? null;
  return (
    <span className="task-facts">
      <MoreMenu entries={priorityMenu(task)} label="Priority" className="pill">
        <PriorityIcon priority={task.priority} />
        <span className="pill-label">{task.priority ? PRIORITY_LABEL[task.priority] : "Priority"}</span>
      </MoreMenu>
      {person && (
        <span className="pill static" aria-label="Made by">
          <Avatar name={person} />
          <span className="pill-label">{person}</span>
        </span>
      )}
    </span>
  );
}

interface KanbanProps {
  state: AppState;
  scope: Scope;
  composer: ReactNode;
  onOpen: (chat: Thread) => void;
  onStart: (chat: Thread) => void;
  onOpenRemote: (task: RemoteTask) => void;
  /** Settings, from its ⋯: its project's, else the app's. */
  onOpenSettings: (projectId: string | null) => void;
  onRenameProject: (projectId: string, name: string) => void;
  actions: TaskMenuActions;
}

/**
 * A board, as Linear's: its name; its filters and ⋯ (its settings, and Just me, which keeps the next task off the team); its
 * tasks in groups, in the order they were dragged into (those not dragged yet first, newest first), those shared from
 * elsewhere too (to read); then the box that makes another.
 */
export function Kanban({ state, scope, composer, onOpen, onStart, onOpenRemote, onOpenSettings, onRenameProject, actions }: KanbanProps) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : project ? [project] : []), [scope.kind, project, state.projects]);
  const [renamingProject, setRenamingProject] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<Status>>(() => new Set(["done"]));
  // Each board's filters, kept as it's left.
  const [filters, setFilters] = useState<Readonly<Record<string, Filter>>>({});
  const scopeKey = project?.id ?? scope.kind;
  const filter = filters[scopeKey] ?? { seen: "all", person: null };
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  const statuses = useQueries({
    queries: projects.map((p) => ({ ...statusQuery(p.id), staleTime: 0, refetchInterval: project ? 5000 : false, refetchOnWindowFocus: true })),
    combine: (all): Statuses => Object.fromEntries(all.flatMap((q) => Object.entries(q.data ?? {}))),
  });
  const openIn = useOpenIn();
  // Just me only where a task's shared at all: a project on GitHub's board.
  const incognito = useIncognito(project?.repo ? project.id : undefined);
  const me = state.cloud.me?.name ?? null;
  const context = { replying: new Set(state.replying), state };

  const rows = useMemo((): Row[] => {
    const context = { replying: new Set(state.replying), state };
    const placeOf = (projectId: string | null) => (scope.kind === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
    const tasks = scope.kind === "none" ? tasksOf(context, null, statuses) : projects.flatMap((p) => tasksOf(context, p, statuses));
    const local = tasks.map(
      ({ chat, ...task }): Row => ({
        kind: "local",
        chat,
        ...task,
        group: STATUS[task.group],
        key: chat.id,
        title: chat.title,
        person: me ?? chat.creator?.name ?? null,
        // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's (no project's too), just its maker's.
        shared: projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null,
        priority: chat.priority,
        rank: chat.rank ?? null,
        pr: (task.worktreePath && statuses[task.worktreePath]?.pr?.number) || null,
        place: placeOf(chat.projectId),
      }),
    );
    const remote = state.remoteTasks
      .filter((t) => projects.some((p) => p.id === t.projectId))
      .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: STATUS[task.status], at: task.updatedAt, person: task.creatorName, shared: true, priority: undefined, rank: task.rank, pr: task.prNumber, place: placeOf(task.projectId) }));
    const tasked = [...local, ...remote].sort(byOrder);
    // Recurring tasks, a section of their own: each, its runs going on right under it (one done is in Done, as any task).
    const schedules = state.recurring.filter((r) => projects.some((p) => p.id === r.projectId));
    const going = (row: Row, r: Recurring) => row.kind === "local" && row.group !== "done" && madeBy(row.chat, r);
    const recurring = schedules.map(
      (r): Row => ({
        kind: "recurring",
        recurring: r,
        runs: tasked.filter((row) => going(row, r)),
        latest: state.threads.filter((t) => !t.archivedAt && madeBy(t, r)).reduce<Thread | null>((last, t) => (last && last.createdAt > t.createdAt ? last : t), null),
        key: r.id,
        title: r.title,
        group: "recurring",
        at: 0,
        person: me,
        shared: projects.some((p) => p.id === r.projectId && p.repo !== null) ? r.visibility === "shared" : null,
        priority: r.priority,
        rank: null,
        pr: null,
        place: placeOf(r.projectId),
      }),
    );
    return [...tasked.filter((row) => !schedules.some((r) => going(row, r))), ...recurring];
  }, [state, scope.kind, projects, statuses, me]);
  const order = useBoardOrder(rows);
  const people = [...new Set([me, ...rows.map((r) => r.person)])].filter((p): p is string => !!p && rows.some((r) => r.person === p));
  const shown = rows.filter((r) => (filter.seen === "all" || (r.shared ?? false) === (filter.seen === "shared")) && (!filter.person || r.person === filter.person));
  // A task's subtasks, right under it: they move with it. A recurring task's, its runs going on (and theirs).
  const subtasksOf = (row: Row): Row[] =>
    row.kind === "recurring"
      ? row.runs.flatMap((run) => [run, ...subtasksOf(run)])
      : (row.kind === "local" ? row.subtasks : []).map(
          (chat): Row => ({ kind: "subtask", chat, key: chat.id, title: chat.title, group: STATUS[statusOf([chat], context)], at: chat.updatedAt, person: row.person, shared: row.shared, priority: chat.priority, rank: null, pr: null, place: null }),
        );
  const groups = GROUPS.map((g) => ({ ...g, rows: shown.filter((r) => r.group === g.id) })).filter((g) => g.rows.length > 0);

  const fold = (id: Status) =>
    setFolded((was) => {
      const next = new Set(was);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const priorityMenu = usePriorityMenu();
  // Merge branches while its agents' branches have work it hasn't; Archive only Void's own; Delete not the repository's checkout.
  const worktreeMenu = (where: Project, worktree: Worktree, rename: MenuEntry): MenuEntry[] => {
    const unmerged = where.worktrees.some((w) => w.task === worktree.path && statuses[w.path]?.merge === "unmerged");
    const away: MenuEntry[] = [
      ...(worktree.own ? [{ label: "Archive", key: "a", run: () => actions.archiveWorktree(where.id, worktree.path) }] : []),
      ...(worktree.isMain ? [] : [{ label: "Delete…", key: "d", run: () => actions.deleteWorktree(where.id, worktree.path), danger: true }]),
    ];
    return [
      ...(unmerged ? [{ label: "Merge branches", key: "m", run: () => actions.mergeBranches(where.id, worktree.path) }] : []),
      openIn(worktree.path),
      { label: "Copy worktree name", key: "w", run: () => void navigator.clipboard.writeText(worktree.label).catch(() => {}) },
      "separator",
      rename,
      ...(away.length > 0 ? ["separator" as const, ...away] : []),
    ];
  };
  const menuOf = (row: Row): MenuEntry[] | null => {
    if (row.kind === "remote") return null;
    if (row.kind === "recurring") return [{ label: "Remove", run: () => actions.removeRecurring(row.recurring.id), danger: true }];
    const rename: MenuEntry = { label: "Rename", key: "r", run: () => setRenaming(row.chat.id) };
    const where = row.kind === "local" ? projects.find((p) => p.id === row.chat.projectId) : undefined;
    const worktree = row.kind === "local" ? where?.worktrees.find((w) => w.path === row.worktreePath) : undefined;
    const own: MenuEntry[] = where && worktree ? worktreeMenu(where, worktree, rename) : [rename, "separator", { label: "Delete…", key: "d", run: () => actions.remove(row.chat.id), danger: true }];
    return [{ label: "Priority", submenu: priorityMenu(row.chat) }, "separator", ...own];
  };

  return (
    <div className={clsx("kanban", incognito && "incognito")}>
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
      </header>
      {/* Every board's header, tasks or none, kept at the top right of its column as its tasks scroll: its filters (where
          tasks are shared, who made them) and ⋯: Settings… (a project's, else the app's), and a GitHub project's Just me. */}
      <div className="board-tools">
        <Filters filter={filter} people={people} onChange={(next) => setFilters((all) => ({ ...all, [scopeKey]: next }))} />
        <MoreMenu
          className="icon-button board-more"
          entries={[
            { label: "Settings…", run: () => onOpenSettings(project?.id ?? null) },
            ...(project?.repo ? [{ label: "Just me", checked: incognito, run: () => setIncognito(project.id, !incognito) }] : []),
          ]}
        />
      </div>
      <div className="kanban-scroll" data-dragging={order.dragging === null ? undefined : ""} onClick={(e) => e.target === e.currentTarget && order.letGo()}>
        <div className="kanban-tasks">
          {groups.length === 0 && <p className="empty kanban-empty">{rows.length > 0 ? "No tasks match" : "No tasks yet"}</p>}
          {groups.map(({ id, label, rows: inGroup }) => {
            /** One of the group's rows: a task's (`drag` its handle), or one under it (a subtask, a recurring task's run). */
            const taskRow = (row: Row, drag?: Drag) => (
              <TaskRow
                key={row.key}
                row={row}
                shownIn={id}
                sub={row.kind === "subtask" || (id === "recurring" && row.kind === "local")}
                menu={menuOf(row)}
                priorityMenu={row.kind === "local" ? priorityMenu(row.chat) : null}
                renaming={renaming === row.key}
                selected={order.selected.has(row.key)}
                {...(drag && { drag })}
                onRenamed={(title) => {
                  setRenaming(null);
                  actions.finishRename(row.key, title);
                }}
                onOpen={(e) => {
                  if (id !== "recurring" && row.kind !== "subtask" && e && order.pick(inGroup, row.key, e)) return;
                  if (row.kind === "remote") onOpenRemote(row.task);
                  // A recurring task opens the last task it made; with none left, its project's settings, which list it.
                  else if (row.kind === "recurring") {
                    if (row.latest) onOpen(row.latest);
                    else onOpenSettings(row.recurring.projectId);
                  } else onOpen(row.chat);
                }}
                onStart={row.kind === "local" && row.group === "backlog" ? () => onStart(row.chat) : null}
              />
            );
            return (
              <Group
                key={id}
                id={id}
                label={label}
                icon={<StatusIcon status={id} />}
                rows={inGroup}
                fixed={id === "recurring"}
                folded={folded.has(id)}
                order={order}
                renaming={renaming}
                subtasksOf={subtasksOf}
                row={taskRow}
                onFold={() => fold(id)}
              />
            );
          })}
        </div>
      </div>
      {composer}
    </div>
  );
}

function Filters({ filter, people, onChange }: { filter: Filter; people: string[]; onChange: (filter: Filter) => void }) {
  const bounds = usePopupBounds();
  const seen = [
    { id: "shared", label: "Shared with team", icon: Users },
    { id: "private", label: "Only you", icon: User },
  ] as const;
  // While one's picked: their face first, the others faded under it. While none is: Everyone's E alone.
  const faces = filter.person ? [filter.person, ...people.filter((p) => p !== filter.person)] : [];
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
      <DropdownMenu.Root>
        <Tip label="Filter by creator">
          <DropdownMenu.Trigger asChild>
            <button type="button" className="facepile" aria-label="Filter by creator" data-filtered={filter.person ? "" : undefined}>
              {faces.length === 0 && (
                <span className="facepile-face">
                  <EveryoneAvatar />
                </span>
              )}
              {faces.slice(0, 3).map((name, i) => (
                // The first on top, the others tucked under it.
                <span key={name} className={clsx("facepile-face", name !== filter.person && "faded")} style={{ zIndex: 3 - i }}>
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
                <DropdownMenu.Item key={name ?? ""} className="menu-item" onSelect={() => onChange({ ...filter, person: name })}>
                  {name ? <Avatar name={name} /> : <EveryoneAvatar />}
                  <span className="label">{name ?? "Everyone"}</span>
                  {filter.person === name && <Check size={12} className="menu-check" />}
                </DropdownMenu.Item>
              ))}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

interface TaskRowProps {
  row: Row;
  shownIn: Status;
  /** Under another row: a task's subtask, or a recurring task's run. */
  sub: boolean;
  menu: MenuEntry[] | null;
  priorityMenu: MenuEntry[] | null;
  renaming: boolean;
  /** Picked (⌘ or ⇧ clicked), to drag with others. */
  selected: boolean;
  /** A task's: what drags it. A subtask's moves with its task. */
  drag?: Drag;
  onRenamed: (title: string | null) => void;
  /** Clicked (`e`, maybe with ⌘ or ⇧), or Enter. */
  onOpen: (e?: MouseEvent) => void;
  onStart: (() => void) | null;
}

/**
 * As Linear's. Its status is its group's heading's: only one under another row (a subtask, a recurring task's run) shows its
 * own, if it's another. A recurring task says how often it's made, and no time.
 */
function TaskRow({ row, shownIn, sub, menu, priorityMenu, renaming, selected, drag, onRenamed, onOpen, onStart }: TaskRowProps) {
  const line = (
    <div
      {...drag?.listeners}
      ref={drag?.setActivatorNodeRef}
      className={clsx("list-item task-row", sub && "sub")}
      role="button"
      tabIndex={0}
      data-title={row.title}
      data-remote={row.kind === "remote" ? "" : undefined}
      data-selected={selected || undefined}
      // Anywhere on it but its buttons opens it (React passes its menus' clicks up to it, though they're not in it).
      onClick={(e) => !renaming && e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button") && onOpen(e)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
        e.preventDefault();
        onOpen();
      }}
    >
      <span className="task-priority">
        {priorityMenu && (
          <MoreMenu entries={priorityMenu} label={`Priority: ${row.priority ? PRIORITY_LABEL[row.priority] : "None"}`} className="row-button">
            <PriorityIcon priority={row.priority} />
          </MoreMenu>
        )}
      </span>
      <span className="task-title">
        {sub && row.group !== shownIn && <StatusIcon status={row.group} />}
        {row.kind === "subtask" && row.priority && <PriorityIcon priority={row.priority} />}
        {renaming ? <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} /> : <NameIn id={row.key} className="label" text={row.title} />}
        {row.kind === "recurring" && <span className="tag">{EVERY[row.recurring.every]}</span>}
        {row.pr && <span className="tag">#{row.pr}</span>}
        {row.place && <span className="tag task-place">{row.place}</span>}
      </span>
      <span className="task-share">
        {row.shared !== null && (
          <Tip label={row.shared ? "Shared with team" : "Only you"}>
            <span className="task-share-icon" role="img" aria-label={row.shared ? "Shared with team" : "Only you"}>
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
      <span className="task-time">{row.kind === "recurring" ? null : since(row.at)}</span>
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
