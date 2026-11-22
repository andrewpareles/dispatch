import {
  closestCenter,
  DndContext,
  pointerWithin,
  PointerSensor,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  arrayMove,
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  type SortableData,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { GitMerge, PackagePlus, Plus, Settings, SquarePen, Triangle } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AppState, Project, PullRequestSummary, SortableKind, Thread, UserRequest, Worktree, WorktreeStatus } from "../shared/types";
import { rollUp, waitingIn, type Waiting } from "./activity";
import { ActivityDot, LineCounts } from "./Indicators";
import { PrActionIcon } from "./prAction";
import { NameInput } from "./NameInput";
import { PullRequestIcon } from "./PullRequestIcon";
import { useMinute } from "./now";
import { useProjectStatus } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import type { Target } from "./target";
import { ago } from "./time";
import { Tip } from "./Tip";

export interface SidebarActions {
  /** New chat: to a new chat there is, if there's one, rather than another. */
  openNewChat(): void;
  /** A new chat in the project: in a new worktree when it has a folder. */
  newChatIn(projectId: string): void;
  /** Has a task's agent merge its branches into its own (the Merge branches skill). */
  mergeBranches(projectId: string, task: string): void;
  /** Takes the worktree out of the sidebar; its folder, branch and chats stay. */
  archiveWorktree(projectId: string, worktreePath: string): void;
  /**
   * Shows a place's chats (a worktree's; a project's or no project's without a folder), on the
   * tab last shown there, else its newest; with `pane` open beside it.
   */
  openPlace(projectId: string | null, worktreePath: string | null): void;
  /** The worktree, on the tab shown there last, with the pull request at `url` beside it. */
  openPr(projectId: string, worktreePath: string, url: string): void;
  /** Shows the chat, as a tab again if it was closed. */
  openChat(threadId: string): void;
  /** Takes the project out of the app; nothing on disk changes. */
  removeProject(projectId: string): void;
  /** Deletes the worktree's folder, its branch and its chats, once confirmed. */
  deleteWorktree(projectId: string, worktreePath: string): void;
  reorder(kind: SortableKind, parent: string | null, ids: string[]): void;
  openSettings(): void;
  /** A project with this name and no folder, with its settings open to add one. */
  createProject(name: string): void;
  openProjectSettings(projectId: string): void;
  renameProject(projectId: string, name: string): void;
  /** Renames the worktree's branch. */
  renameWorktree(projectId: string, worktreePath: string, name: string): void;
}

interface SidebarProps {
  state: AppState;
  /** The project of what's shown, a chat or the new chat's target. */
  currentProject: string | null;
  /** The place whose chats are shown; null for a new chat that will make a worktree. */
  current: Target | null;
  /** The app's chat that's shown, if one is. */
  openThreadId: string | null;
  newChatShown: boolean;
  actions: SidebarActions;
}

/** Stable helpers every row needs, passed by context instead of props. */
interface Tree {
  actions: SidebarActions;
  toggle(key: string): void;
  /** The row being renamed in place: "project:<id>" or "worktree:<path>". */
  renaming: string | null;
  setRenaming(key: string | null): void;
}
const TreeContext = createContext<Tree>(null!);

/** A task's menu entry for having its agent merge its branches into it. */
const MERGE = "Merge branches";

// Sortable ids are unique across all lists: kind, parent and the item's own id.
const sortId = (kind: SortableKind, parent: string | null, id: string) => `${kind}\n${parent ?? ""}\n${id}`;
type SortItem = SortableData & { kind: SortableKind; parent: string | null };

/**
 * Only items in the dragged item's own list count, so drags never leave it. Prefer the item
 * under the pointer: groups differ a lot in height (an expanded project vs. a collapsed
 * one), which makes plain center distance pick the wrong one. Fall back to the nearest
 * center when the pointer is in a gap or past either end.
 */
const sameList: CollisionDetection = (args) => {
  const list = (args.active.data.current as SortItem | undefined)?.sortable.containerId;
  const scoped = {
    ...args,
    droppableContainers: args.droppableContainers.filter(
      (container) => (container.data.current as SortItem | undefined)?.sortable?.containerId === list,
    ),
  };
  const underPointer = pointerWithin(scoped);
  return underPointer.length > 0 ? underPointer : closestCenter(scoped);
};

export const Sidebar = memo(function Sidebar({ state, currentProject, current, openThreadId, newChatShown, actions }: SidebarProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  /** A new project's name is being typed, where it will show: under the projects. */
  const [naming, setNaming] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);

  // Expand the project whose chats are shown.
  useEffect(() => {
    if (!currentProject) return;
    setCollapsed((prev) => {
      if (!prev.has(currentProject)) return prev;
      const next = new Set(prev);
      next.delete(currentProject);
      return next;
    });
  }, [currentProject]);

  const toggle = useCallback(
    (key: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );

  const tree = useMemo(() => ({ actions, toggle, renaming, setRenaming }), [actions, toggle, renaming]);
  const replying = useMemo(() => new Set(state.replying), [state.replying]);
  // Chats in no project: a place of their own, under the projects.
  const loose = useMemo(() => state.threads.filter((t) => t.projectId === null), [state.threads]);
  const looseActivity = useMemo(() => rollUp(loose.filter((t) => !t.archivedAt), replying, openThreadId), [loose, replying, openThreadId]);
  const looseWaiting = useMemo(() => waitingIn(loose, state.requests), [loose, state.requests]);
  // A small movement threshold keeps plain clicks working on draggable rows.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = active.data.current as SortItem | undefined;
    const to = over?.data.current as SortItem | undefined;
    if (!from || !to || active.id === over?.id || from.sortable.containerId !== to.sortable.containerId) return;
    const prefix = sortId(from.kind, from.parent, "").length;
    const ids = arrayMove(from.sortable.items, from.sortable.index, to.sortable.index).map((id) => String(id).slice(prefix));
    actions.reorder(from.kind, from.parent, ids);
  };

  return (
    <TreeContext.Provider value={tree}>
      <nav className="sidebar">
        <div className="titlebar" />
        <div className="sidebar-top">
          <Row icon={<PackagePlus size={15} />} label="New project" onClick={() => setNaming(true)} />
          <Row
            icon={<SquarePen size={15} />}
            label="New chat"
            // Only when where it goes has no row: its worktree's, its project's, or Chats.
            selected={newChatShown && (current ? current.projectId === null && loose.length === 0 : currentProject === null)}
            onClick={actions.openNewChat}
          />
        </div>
        <DndContext sensors={sensors} collisionDetection={sameList} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
          {/* Right-clicking a row opens its own menu instead: the innermost menu wins. */}
          <RightClickMenu entries={[{ label: "New project", key: "n", run: () => setNaming(true) }]}>
            <div
              className="tree"
              // Double-clicking the space under everything does what New project does.
              onDoubleClick={(e) => {
                const last = e.currentTarget.lastElementChild;
                if (e.target === e.currentTarget && (!last || e.clientY > last.getBoundingClientRect().bottom)) setNaming(true);
              }}
            >
              <SortableContext items={state.projects.map((p) => sortId("project", null, p.id))} strategy={verticalListSortingStrategy}>
                {state.projects.map((project) => (
                  <ProjectGroup
                    key={project.id}
                    project={project}
                    threads={state.threads}
                    current={current?.projectId === project.id ? current : null}
                    // A new chat that will make a worktree in it: the project shows as selected.
                    newWorktree={newChatShown && !current && currentProject === project.id}
                    openThreadId={openThreadId}
                    collapsed={collapsed.has(project.id)}
                    replying={replying}
                    requests={state.requests}
                  />
                ))}
              </SortableContext>
              {naming && (
                <div className="group">
                  <Row
                    heading
                    label=""
                    rename={{
                      value: "",
                      placeholder: "Project name",
                      onDone: (name) => {
                        setNaming(false);
                        if (name) actions.createProject(name);
                      },
                    }}
                  />
                </div>
              )}
              {loose.length > 0 && (
                <div className="group">
                  <Row
                    heading
                    label="Chats"
                    selected={current !== null && current.projectId === null}
                    indicators={looseActivity && <ActivityDot {...looseActivity} />}
                    onClick={() => (looseWaiting[0] ? actions.openChat(looseWaiting[0].threadId) : actions.openPlace(null, null))}
                    detail={<PlaceDetail waiting={looseWaiting} at={lastActive(loose)} />}
                  />
                </div>
              )}
            </div>
          </RightClickMenu>
        </DndContext>
        <div className="sidebar-bottom">
          <Row icon={<Settings size={15} />} label="Settings" onClick={actions.openSettings} />
        </div>
      </nav>
    </TreeContext.Provider>
  );
});

interface GroupProps {
  threads: Thread[];
  /** The place whose chats are shown, if it's in this project. */
  current: Target | null;
  openThreadId: string | null;
  /** Chats with a reply in progress. */
  replying: ReadonlySet<string>;
  /** Tool calls waiting for the user. */
  requests: UserRequest[];
}

function useSortableItem(kind: SortableKind, parent: string | null, id: string) {
  const sortable = useSortable({ id: sortId(kind, parent, id), data: { kind, parent } });
  return {
    ref: sortable.setNodeRef,
    style: { transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition },
    dragging: sortable.isDragging,
    dragProps: { ...sortable.attributes, ...sortable.listeners },
  };
}

const ProjectGroup = memo(function ProjectGroup({
  project,
  collapsed,
  newWorktree,
  ...group
}: GroupProps & { project: Project; collapsed: boolean; newWorktree: boolean }) {
  const { actions, toggle, renaming, setRenaming } = useContext(TreeContext);
  const statuses = useProjectStatus(project.id);
  const sortable = useSortableItem("project", null, project.id);
  // Its tasks: its worktrees but the branches tasks started, which are tabs in their tasks.
  const tasks = useMemo(() => project.worktrees.filter((w) => !w.task), [project.worktrees]);
  const chats = useMemo(() => group.threads.filter((t) => t.projectId === project.id), [group.threads, project.id]);
  const activity = useMemo(
    () => rollUp(chats.filter((t) => !t.archivedAt), group.replying, group.openThreadId),
    [chats, group.replying, group.openThreadId],
  );
  // Chats from before the project had a folder: in a row of their own.
  const folderless = useMemo(() => chats.filter((t) => t.worktreePath === null), [chats]);
  const folderlessActivity = useMemo(
    () => rollUp(folderless.filter((t) => !t.archivedAt), group.replying, group.openThreadId),
    [folderless, group.replying, group.openThreadId],
  );
  const folderlessWaiting = useMemo(() => waitingIn(folderless, group.requests), [folderless, group.requests]);
  const shownHere = group.current !== null && group.current.worktreePath === null;
  // Without a folder, the project is one place: clicking it shows its chats.
  const place = !project.path;
  const newChat = project.path ? "New worktree" : "New chat";
  // Everything that can be done to it, from right-clicking it or its ⋯.
  const menu: MenuEntry[] = [
    { label: newChat, key: "n", run: () => actions.newChatIn(project.id) },
    { label: "Rename", key: "r", run: () => setRenaming(`project:${project.id}`) },
    { label: "Settings…", key: "s", run: () => actions.openProjectSettings(project.id) },
    "separator",
    { label: "Remove…", run: () => actions.removeProject(project.id) },
  ];

  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <Row
        heading
        expanded={place ? undefined : !collapsed}
        selected={(place && shownHere) || newWorktree}
        label={project.name}
        dragProps={sortable.dragProps}
        onClick={() => (!place ? toggle(project.id) : folderlessWaiting[0] ? actions.openChat(folderlessWaiting[0].threadId) : actions.openPlace(project.id, null))}
        indicators={activity && <ActivityDot {...activity} />}
        // Without a folder, the project is the place its chats wait in.
        detail={place ? <PlaceDetail waiting={folderlessWaiting} at={lastActive(folderless)} /> : undefined}
        menu={menu}
        rename={
          renaming === `project:${project.id}`
            ? {
                value: project.name,
                onDone: (name) => {
                  setRenaming(null);
                  if (name) actions.renameProject(project.id, name);
                },
              }
            : undefined
        }
        buttons={
          <>
            <RowButton label="Project settings" onClick={() => actions.openProjectSettings(project.id)}>
              <Settings size={14} />
            </RowButton>
            <MoreMenu entries={menu} />
            <RowButton label={newChat} onClick={() => actions.newChatIn(project.id)}>
              <Plus size={14} />
            </RowButton>
          </>
        }
      />
      {!place && !collapsed && folderless.length > 0 && (
        <>
          <Row
            depth={1}
            icon={<span className="row-dot">{folderlessActivity && <ActivityDot {...folderlessActivity} />}</span>}
            label="No folder"
            selected={shownHere}
            onClick={() => (folderlessWaiting[0] ? actions.openChat(folderlessWaiting[0].threadId) : actions.openPlace(project.id, null))}
            detail={<PlaceDetail waiting={folderlessWaiting} at={lastActive(folderless)} />}
          />
        </>
      )}
      {!place && !collapsed && (
        <SortableContext items={tasks.map((w) => sortId("worktree", project.id, w.path))} strategy={verticalListSortingStrategy}>
          {tasks.map((worktree) => (
            <WorktreeRow
              key={worktree.path}
              project={project}
              worktree={worktree}
              status={statuses?.[worktree.path]}
              // Its branches with work it hasn't taken in yet.
              unmerged={project.worktrees.filter((w) => w.task === worktree.path && statuses?.[w.path]?.merge === "unmerged").length}
              selected={worktree.path === group.current?.worktreePath}
              threads={group.threads}
              openThreadId={group.openThreadId}
              replying={group.replying}
              requests={group.requests}
            />
          ))}
        </SortableContext>
      )}
    </div>
  );
});

/** A task (a worktree): its chats, and its branches' chats, are the tabs over the chat while it's selected. */
const WorktreeRow = memo(function WorktreeRow({
  project,
  worktree,
  status,
  unmerged,
  selected,
  threads,
  openThreadId,
  replying,
  requests,
}: Omit<GroupProps, "current"> & { project: Project; worktree: Worktree; status: WorktreeStatus | undefined; unmerged: number; selected: boolean }) {
  const { actions, renaming, setRenaming } = useContext(TreeContext);
  const sortable = useSortableItem("worktree", project.id, worktree.path);
  const merge = () => actions.mergeBranches(project.id, worktree.path);
  const menu: MenuEntry[] = [
    ...(unmerged > 0 ? [{ label: MERGE, key: "m", run: merge }] : []),
    // A detached HEAD has no branch to rename.
    ...(worktree.branch ? [{ label: "Rename", key: "r", run: () => setRenaming(`worktree:${worktree.path}`) }] : []),
    ...(unmerged > 0 || worktree.branch ? ["separator" as const] : []),
    // Putting it away, then for good.
    { label: "Archive", key: "a", run: () => actions.archiveWorktree(project.id, worktree.path) },
    { label: "Delete…", key: "d", run: () => actions.deleteWorktree(project.id, worktree.path), danger: true },
  ];
  const chats = useMemo(() => {
    const here = new Set([worktree.path, ...project.worktrees.filter((w) => w.task === worktree.path).map((w) => w.path)]);
    return threads.filter((t) => t.projectId === project.id && t.worktreePath !== null && here.has(t.worktreePath));
  }, [threads, project.id, project.worktrees, worktree.path]);
  const activity = useMemo(() => rollUp(chats.filter((t) => !t.archivedAt), replying, openThreadId), [chats, replying, openThreadId]);
  const waiting = useMemo(() => waitingIn(chats, requests), [chats, requests]);

  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <Row
        depth={1}
        // Where an icon would be: its chats' dot, for a reply in progress or unread.
        icon={<span className="row-dot">{activity && <ActivityDot {...activity} />}</span>}
        label={worktree.label}
        selected={selected}
        dragProps={sortable.dragProps}
        // Straight to a chat that waits on the user, if one does.
        onClick={() => (waiting[0] ? actions.openChat(waiting[0].threadId) : actions.openPlace(project.id, worktree.path))}
        detail={
          <PlaceDetail
            waiting={waiting}
            at={Math.max(status?.activeAt ?? 0, lastActive(chats))}
            prs={status?.prs}
            onOpenPr={(url) => actions.openPr(project.id, worktree.path, url)}
          />
        }
        // One or the other: uncommitted lines, else what its pull request needs next. Icons only: clicking one is clicking the row.
        end={
          <>
            <LineCounts status={status} />
            <PrActionIcon status={status} unmerged={unmerged} />
          </>
        }
        menu={menu}
        rename={
          renaming === `worktree:${worktree.path}`
            ? {
                value: worktree.label,
                onDone: (name) => {
                  setRenaming(null);
                  if (name) actions.renameWorktree(project.id, worktree.path, name);
                },
              }
            : undefined
        }
        buttons={<MoreMenu entries={menu} />}
      />
    </div>
  );
});

/** When a place's chats last changed, in ms; 0 with none. Closed ones don't count. */
const lastActive = (chats: Thread[]) => chats.reduce((latest, t) => (t.archivedAt ? latest : Math.max(latest, t.updatedAt)), 0);

interface PlaceDetailProps {
  waiting: Waiting[];
  /** When it last saw work, in ms; 0 for never. */
  at: number;
  /** Its branch's pull requests since the worktree was made, newest first. */
  prs?: PullRequestSummary[];
  onOpenPr?(url: string): void;
}

/**
 * A place's second line, in its row so it's selected and clicked with it: what its chats wait on
 * the user for (orange), else how long ago it last saw work, so every place's row is the same
 * height; and at the right, its branch's pull requests (clicking lists them).
 */
function PlaceDetail({ waiting, at, prs = [], onOpenPr }: PlaceDetailProps) {
  useMinute();
  return (
    <>
      {waiting.length > 0 ? (
        <Tip
          side="right"
          label={
            <div className="tip-list">
              {waiting.map((w, i) => (
                <div key={i}>
                  {w.what}
                  <span className="tip-detail"> · {w.title}</span>
                </div>
              ))}
            </div>
          }
        >
          <span className="row-extra waiting">
            <span className="row-extra-what">{waiting[0].what}</span>
            {waiting.length > 1 && <span className="row-extra-count">· {waiting.length}</span>}
          </span>
        </Tip>
      ) : (
        <span className="row-ago">{at > 0 ? ago(at, true) : ""}</span>
      )}
      {prs.length > 0 && onOpenPr && <PullRequestMenu prs={prs} onOpen={onOpenPr} />}
    </>
  );
}

/** A green merge icon; clicking it lists the pull requests, and choosing one opens it beside the worktree's chat. */
function PullRequestMenu({ prs, onOpen }: { prs: PullRequestSummary[]; onOpen(url: string): void }) {
  return (
    <DropdownMenu.Root>
      <Tip label={prs.length === 1 ? "1 pull request" : `${prs.length} pull requests`}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="row-extra prs" aria-label="Pull requests">
            <GitMerge size={13} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu pr-menu" align="start" sideOffset={4} collisionPadding={8}>
          {prs.map((pr) => (
            <DropdownMenu.Item key={pr.url} className="menu-item" onSelect={() => onOpen(pr.url)}>
              <PullRequestIcon pr={pr} />
              <span className="label">{pr.title}</span>
              <span className="pr-menu-number">#{pr.number}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

interface RowProps {
  /** 1: a worktree (or a project's chats without a folder), under its project. */
  depth?: 0 | 1;
  icon?: ReactNode;
  label: string;
  /** A section heading (projects, and chats in none): small, muted, with its expand caret after the name if it has one. */
  heading?: boolean;
  /** A heading's: whether what's under it shows. */
  expanded?: boolean;
  selected?: boolean;
  onClick?(): void;
  /** Drag listeners and attributes from dnd-kit. */
  dragProps?: object;
  /** Status indicators, right after the label. */
  indicators?: ReactNode;
  /** Always shown at the right end, just left of the hover buttons. */
  end?: ReactNode;
  /** A second line, under its name: a place's (what waits on the user, or how long ago it saw work). */
  detail?: ReactNode;
  /** Shown on hover, in a box at the right edge that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
  /** The right-click menu. */
  menu?: MenuEntry[];
  /** Its name being typed in place of the label. */
  rename?: { value: string; placeholder?: string; onDone(next: string | null): void };
}

function Row({ menu, ...props }: RowProps) {
  return menu ? <RightClickMenu entries={menu}>{rowContent(props)}</RightClickMenu> : rowContent(props);
}

function rowContent({ depth = 0, icon, label, heading, expanded, selected, onClick, dragProps, indicators, end, buttons, rename, detail }: RowProps) {
  if (rename) {
    return (
      <div className={clsx("row", `depth-${depth}`)}>
        <span className="row-edit">
          {icon}
          <NameInput
            className={clsx("row-input", heading && "heading")}
            label="Name"
            placeholder={rename.placeholder}
            value={rename.value}
            onDone={rename.onDone}
          />
        </span>
      </div>
    );
  }
  return (
    <div
      className={clsx("row", `depth-${depth}`, selected && "selected", detail !== undefined && "has-detail")}
      // Anywhere on the row, its line counts and what's next included, counts as clicking it; its buttons do their own thing.
      // So do its ⋯ menu's entries: React passes their clicks up to the row though the menu isn't in it.
      onClick={(e) => {
        if (e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest("button")) onClick?.();
      }}
    >
      <button type="button" className="row-main" aria-expanded={expanded} aria-current={selected || undefined} {...dragProps} onClick={onClick}>
        {icon}
        <span className={clsx("label", heading && "heading")}>{label}</span>
        {expanded !== undefined && <Triangle size={7} fill="currentColor" className={clsx("caret", expanded && "open")} aria-hidden />}
        {indicators}
      </button>
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
      {detail !== undefined && <div className="row-detail">{detail}</div>}
    </div>
  );
}

function RowButton({ label, onClick, children }: { label: string; onClick(): void; children: ReactNode }) {
  return (
    <Tip label={label}>
      <button type="button" className="row-button" aria-label={label} onClick={onClick}>
        {children}
      </button>
    </Tip>
  );
}
