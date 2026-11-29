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
import { Bot, GitBranch, GitMerge, MessageSquare, Plus, Settings, SquarePen, Triangle } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { createContext, Fragment, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AppState, Project, PullRequestSummary, SortableKind, Thread, UserRequest, Worktree, WorktreeStatus } from "../shared/types";
import { chatActivity, rollUp, waitingIn, type Activity as ActivityKind, type Waiting } from "./activity";
import { placeTabs, type Tab } from "./ChatTabs";
import { useOpenInDefault } from "./fileMenu";
import { ActivityDot, LineCounts } from "./Indicators";
import { PrActionIcon } from "./prAction";
import { NameInput } from "./NameInput";
import { PullRequestIcon } from "./PullRequestIcon";
import { useProjectStatus } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import type { Target } from "./target";
import { Tip } from "./Tip";

export interface SidebarActions {
  /** New chat: to a new chat there is, if there's one, rather than another. */
  openNewChat(): void;
  /** A new chat in the project: in a new worktree when it has a folder. */
  newChatIn(projectId: string): void;
  /** The worktree's new chat: the one there is, if there's one, rather than another. */
  openNewChatAt(projectId: string, worktreePath: string): void;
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
  /** Shows the chat, open again if it was closed. */
  openChat(threadId: string): void;
  /** Shows one of a place's open chats. */
  openTab(projectId: string | null, tab: Tab): void;
  /** Takes the project out of the app; nothing on disk changes. */
  removeProject(projectId: string): void;
  /** Deletes the worktree's folder, its branch and its chats, once confirmed. */
  deleteWorktree(projectId: string, worktreePath: string): void;
  reorder(kind: SortableKind, parent: string | null, ids: string[]): void;
  openSettings(): void;
  /** A project with this name and no folder, with its settings open to add one; resolves once it's there. */
  createProject(name: string): Promise<void>;
  openProjectSettings(projectId: string): void;
  renameProject(projectId: string, name: string): void;
  /** Renames the worktree's branch; resolves once it's renamed, or once it's said why it can't be. */
  renameWorktree(projectId: string, worktreePath: string, name: string): Promise<void>;
  /** Closes a chat: it's then in its place's history. */
  close(tab: Tab): void;
  /** `null`: cancelled, or the name didn't change. */
  finishRename(threadId: string, title: string | null): void;
  /** Deletes the chat, once confirmed. */
  remove(threadId: string): void;
}

interface SidebarProps {
  state: AppState;
  /** The project of what's shown, a chat or the new chat's target. */
  currentProject: string | null;
  /** The place whose chats are shown; null for a new chat that will make a worktree. */
  current: Target | null;
  /** The app's chat that's shown, if one is. */
  openThreadId: string | null;
  /** The chat that's shown, if one is: an app chat's id, or another agent's chat's key. */
  shownKey: string | null;
  newChatShown: boolean;
  actions: SidebarActions;
}

/** Stable helpers every row needs, passed by context instead of props. */
interface Tree {
  actions: SidebarActions;
  toggle(key: string): void;
  /** The row being renamed in place: "project:<id>", "worktree:<path>" or "chat:<id>". */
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
 * A small movement threshold keeps plain clicks working on draggable rows. The same object each
 * time, as dnd-kit's sensors are made from it: a new one would draw every row again.
 */
const DRAG = { activationConstraint: { distance: 5 } };
const VERTICAL = [restrictToVerticalAxis];
const noThreads: Thread[] = [];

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

export const Sidebar = memo(function Sidebar({ state, currentProject, current, openThreadId, shownKey, newChatShown, actions }: SidebarProps) {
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
  const looseActivity = useMemo(() => rollUp(loose.filter((t) => !t.archivedAt), replying, openThreadId, state.requests), [loose, replying, openThreadId, state.requests]);
  const looseWaiting = useMemo(() => waitingIn(loose, state.requests), [loose, state.requests]);
  const looseChats = useMemo(() => placeTabs(state.threads, [], { projectId: null, worktreePath: null }, shownKey).tabs, [state.threads, shownKey]);
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const projectIds = useMemo(() => state.projects.map((p) => sortId("project", null, p.id)), [state.projects]);
  // Each project's chats, the same array while they're the same chats: a project none of whose chats changed doesn't draw again.
  const byProject = useRef(new Map<string | null, Thread[]>());
  const threadsOf = useMemo(() => {
    const next = new Map<string | null, Thread[]>();
    for (const t of state.threads) {
      const list = next.get(t.projectId);
      if (list) list.push(t);
      else next.set(t.projectId, [t]);
    }
    for (const [id, list] of next) {
      const last = byProject.current.get(id);
      if (last && last.length === list.length && last.every((t, i) => t === list[i])) next.set(id, last);
    }
    byProject.current = next;
    return next;
  }, [state.threads]);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = active.data.current as SortItem | undefined;
    const to = over?.data.current as SortItem | undefined;
    if (!from || !to || active.id === over?.id || from.sortable.containerId !== to.sortable.containerId) return;
    const prefix = sortId(from.kind, from.parent, "").length;
    const ids = arrayMove(from.sortable.items, from.sortable.index, to.sortable.index).map((id) => String(id).slice(prefix));
    actions.reorder(from.kind, from.parent, ids);
  };

  const newMenu: MenuEntry[] = [{ label: "New project", key: "n", run: () => setNaming(true) }];

  return (
    <TreeContext.Provider value={tree}>
      <nav className="sidebar">
        <div className="titlebar" />
        <div className="sidebar-top">
          <Row
            icon={<SquarePen size={14} />}
            label="New chat"
            // Only when where it goes has no row: its worktree's, its project's, or Chats.
            selected={newChatShown && (current ? current.projectId === null && loose.length === 0 : currentProject === null)}
            onClick={actions.openNewChat}
            // A new project, from its ⋯ (or right-clicking it).
            menu={newMenu}
            buttons={<MoreMenu entries={newMenu} />}
          />
        </div>
        <DndContext sensors={sensors} collisionDetection={sameList} modifiers={VERTICAL} onDragEnd={onDragEnd}>
          {/* Right-clicking a row opens its own menu instead: the innermost menu wins. */}
          <RightClickMenu entries={newMenu}>
            <div
              className="tree"
              // Double-clicking the space under everything does what New project does.
              onDoubleClick={(e) => {
                const last = e.currentTarget.lastElementChild;
                if (e.target === e.currentTarget && (!last || e.clientY > last.getBoundingClientRect().bottom)) setNaming(true);
              }}
            >
              <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
                {state.projects.map((project) => (
                  <ProjectGroup
                    key={project.id}
                    project={project}
                    threads={threadsOf.get(project.id) ?? noThreads}
                    current={current?.projectId === project.id ? current : null}
                    // A new chat that will make a worktree in it: the project shows as selected.
                    newWorktree={newChatShown && !current && currentProject === project.id}
                    // What's shown is in the project shown: the others don't draw again for it.
                    openThreadId={currentProject === project.id ? openThreadId : null}
                    shownKey={currentProject === project.id ? shownKey : null}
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
                      // Its name stays until the project's row takes its place.
                      onDone: (name) => (name ? void actions.createProject(name).finally(() => setNaming(false)) : setNaming(false)),
                    }}
                  />
                </div>
              )}
              {loose.length > 0 && (
                <div className="group">
                  <Row
                    heading
                    label="Chats"
                    selected={current !== null && current.projectId === null && !looseChats.some((t) => t.key === shownKey)}
                    indicators={<Activity of={looseActivity} waiting={looseWaiting} />}
                    onClick={() => (looseWaiting[0] ? actions.openChat(looseWaiting[0].threadId) : actions.openPlace(null, null))}
                  />
                  <ChatRows tabs={looseChats} depth={1} projectId={null} shownKey={shownKey} replying={replying} requests={state.requests} />
                </div>
              )}
            </div>
          </RightClickMenu>
        </DndContext>
        <div className="sidebar-bottom">
          <Row icon={<Settings size={14} />} label="Settings" onClick={actions.openSettings} />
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
  /** The chat that's shown, if one is: an app chat's id, or another agent's chat's key. */
  shownKey: string | null;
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
  // Its tasks: its worktrees but the branches tasks started, which are under their tasks.
  const tasks = useMemo(() => project.worktrees.filter((w) => !w.task), [project.worktrees]);
  const taskIds = useMemo(() => tasks.map((w) => sortId("worktree", project.id, w.path)), [tasks, project.id]);
  const chats = useMemo(() => group.threads.filter((t) => t.projectId === project.id), [group.threads, project.id]);
  const activity = useMemo(
    () => rollUp(chats.filter((t) => !t.archivedAt), group.replying, group.openThreadId, group.requests),
    [chats, group.replying, group.openThreadId, group.requests],
  );
  const waiting = useMemo(() => waitingIn(chats, group.requests), [chats, group.requests]);
  // Chats from before the project had a folder: in a row of their own.
  const folderless = useMemo(() => chats.filter((t) => t.worktreePath === null), [chats]);
  const folderlessActivity = useMemo(
    () => rollUp(folderless.filter((t) => !t.archivedAt), group.replying, group.openThreadId, group.requests),
    [folderless, group.replying, group.openThreadId, group.requests],
  );
  const folderlessWaiting = useMemo(() => waitingIn(folderless, group.requests), [folderless, group.requests]);
  const folderlessChats = useMemo(
    () => placeTabs(group.threads, [], { projectId: project.id, worktreePath: null }, group.shownKey).tabs,
    [group.threads, project.id, group.shownKey],
  );
  // Shown there, and not one of its chats' rows: a new chat.
  const shownHere = group.current !== null && group.current.worktreePath === null && !folderlessChats.some((t) => t.key === group.shownKey);
  // Without a folder, the project is one place: clicking it shows its chats.
  const place = !project.path;
  // A repository's chats each get a worktree; a plain folder's work in it, as chats without a folder are just chats.
  const newChat = project.path && project.git ? "New worktree" : "New chat";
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
        indicators={<Activity of={activity} waiting={waiting} />}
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
      {place && <ChatRows tabs={folderlessChats} depth={1} projectId={project.id} shownKey={group.shownKey} replying={group.replying} requests={group.requests} />}
      {!place && !collapsed && folderless.length > 0 && (
        <>
          <Row
            depth={1}
            icon={<span className="row-dot">{<Activity of={folderlessActivity} waiting={folderlessWaiting} />}</span>}
            label="No folder"
            selected={shownHere}
            onClick={() => (folderlessWaiting[0] ? actions.openChat(folderlessWaiting[0].threadId) : actions.openPlace(project.id, null))}
          />
          <ChatRows tabs={folderlessChats} depth={2} projectId={project.id} shownKey={group.shownKey} replying={group.replying} requests={group.requests} />
        </>
      )}
      {!place && !collapsed && (
        <SortableContext items={taskIds} strategy={verticalListSortingStrategy}>
          {tasks.map((worktree) => {
            // What's shown, to the task it's in (in its worktree, or a branch's): the other tasks don't draw again for it.
            const shown = group.current?.worktreePath ?? null;
            const here = shown !== null && (shown === worktree.path || project.worktrees.some((b) => b.task === worktree.path && b.path === shown));
            return (
              <WorktreeRow
                key={worktree.path}
                project={project}
                worktree={worktree}
                statuses={statuses}
                shown={here ? shown : null}
                threads={group.threads}
                openThreadId={here ? group.openThreadId : null}
                shownKey={here ? group.shownKey : null}
                replying={group.replying}
                requests={group.requests}
              />
            );
          })}
        </SortableContext>
      )}
    </div>
  );
});

type ChatsProps = Omit<GroupProps, "current">;

/**
 * A task (a worktree), its row standing for its first chat, the one the user talks to; under it,
 * its other chats, then the branches it started, which move with it, each with its chats: the
 * agents working there. Chats are rows, not tabs; other agents' are in a place's history instead.
 */
const WorktreeRow = memo(function WorktreeRow({
  project,
  worktree,
  statuses,
  shown,
  ...chats
}: ChatsProps & { project: Project; worktree: Worktree; statuses: Record<string, WorktreeStatus> | undefined; shown: string | null }) {
  const sortable = useSortableItem("worktree", project.id, worktree.path);
  const branches = useMemo(() => project.worktrees.filter((w) => w.task === worktree.path), [project.worktrees, worktree.path]);
  const chatsIn = (path: string) => placeTabs(chats.threads, [], { projectId: project.id, worktreePath: path }, chats.shownKey).tabs;
  const tabs = chatsIn(worktree.path);
  const root = tabs[0] ?? null;
  const others = tabs.filter((t) => t !== root);
  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <PlaceRow
        project={project}
        worktree={worktree}
        root={root}
        status={statuses?.[worktree.path]}
        // Its branches with work it hasn't taken in yet.
        unmerged={branches.filter((w) => statuses?.[w.path]?.merge === "unmerged").length}
        // Unless one of its other chats' rows is: what's shown is that chat.
        selected={worktree.path === shown && !others.some((t) => t.key === chats.shownKey)}
        dragProps={sortable.dragProps}
        {...chats}
      />
      <ChatRows tabs={others} depth={2} projectId={project.id} shownKey={chats.shownKey} replying={chats.replying} requests={chats.requests} />
      {branches.map((branch) => {
        const agents = chatsIn(branch.path);
        return (
          <Fragment key={branch.path}>
            <PlaceRow
              branch
              project={project}
              worktree={branch}
              root={null}
              status={statuses?.[branch.path]}
              unmerged={0}
              selected={branch.path === shown && !agents.some((t) => t.key === chats.shownKey)}
              {...chats}
            />
            <ChatRows tabs={agents} depth={3} agents projectId={project.id} shownKey={chats.shownKey} replying={chats.replying} requests={chats.requests} />
          </Fragment>
        );
      })}
    </div>
  );
});

interface PlaceRowProps extends ChatsProps {
  project: Project;
  worktree: Worktree;
  /** A task's branch, under its task. */
  branch?: boolean;
  /** The chat a task's row stands for: its first of the app's own; none yet, a new one. */
  root: Tab | null;
  status: WorktreeStatus | undefined;
  /** Its branches with work it hasn't taken in yet. */
  unmerged: number;
  selected: boolean;
  dragProps?: object;
}

/** A worktree's row, a line: its icon, its name and its chats' state, its pull requests, its line counts and what's next. */
function PlaceRow({ project, worktree, branch, root, status, unmerged, selected, dragProps, threads, openThreadId, replying, requests }: PlaceRowProps) {
  const { actions, renaming, setRenaming } = useContext(TreeContext);
  const openInDefault = useOpenInDefault();
  const merge = () => actions.mergeBranches(project.id, worktree.path);
  // Its folder, in the default editor (Settings › Editor's).
  const openIn = openInDefault(worktree.path);
  // A detached HEAD has no branch to rename, and the repository's own checkout keeps its.
  const renamable = !!worktree.branch && !worktree.isMain;
  const menu: MenuEntry[] = [
    ...(unmerged > 0 ? [{ label: MERGE, key: "m", run: merge }] : []),
    ...openIn,
    ...(unmerged > 0 || openIn.length > 0 ? ["separator" as const] : []),
    ...(renamable ? [{ label: "Rename", key: "r", run: () => setRenaming(`worktree:${worktree.path}`) }, "separator" as const] : []),
    // Putting it away, then for good (not the repository's own checkout: that's the project's folder).
    { label: "Archive", key: "a", run: () => actions.archiveWorktree(project.id, worktree.path) },
    ...(worktree.isMain ? [] : [{ label: "Delete…", key: "d", run: () => actions.deleteWorktree(project.id, worktree.path), danger: true }]),
  ];
  const chats = useMemo(() => threads.filter((t) => t.projectId === project.id && t.worktreePath === worktree.path), [threads, project.id, worktree.path]);
  const activity = useMemo(() => rollUp(chats.filter((t) => !t.archivedAt), replying, openThreadId, requests), [chats, replying, openThreadId, requests]);
  const waiting = useMemo(() => waitingIn(chats, requests), [chats, requests]);

  return (
    <Row
      depth={branch ? 2 : 1}
      // Its chats' state, in its icon's place: waiting on the user, a reply in progress, or unread. Else what it is: a task
      // is the chat the user talks to; a branch, one it started.
      icon={
        activity ? (
          <span className="row-dot">
            <Activity of={activity} waiting={waiting} />
          </span>
        ) : branch ? (
          <GitBranch size={14} />
        ) : (
          <MessageSquare size={14} />
        )
      }
      label={worktree.label}
      selected={selected}
      onDoubleClick={renamable ? () => setRenaming(`worktree:${worktree.path}`) : undefined}
      dragProps={dragProps}
      chat={root}
      // A task's row is its chat of the app's, always: that one, or with none yet, a new one there. A branch's goes
      // straight to a chat that waits on the user, if one does, else to the one shown there last.
      onClick={() =>
        branch
          ? waiting[0]
            ? actions.openChat(waiting[0].threadId)
            : actions.openPlace(project.id, worktree.path)
          : root
            ? actions.openChat(root.thread.id)
            : actions.openNewChatAt(project.id, worktree.path)
      }
      // Its branch's pull requests (clicking lists them); then one or the other: uncommitted lines, else what its pull
      // request needs next (a branch's work goes into its task's instead). Icons only: clicking one is clicking the row.
      end={
        <>
          {status?.prs && status.prs.length > 0 && <PullRequestMenu prs={status.prs} onOpen={(url) => actions.openPr(project.id, worktree.path, url)} />}
          <LineCounts status={status} />
          {!branch && <PrActionIcon status={status} unmerged={unmerged} />}
        </>
      }
      menu={menu}
      rename={
        renaming === `worktree:${worktree.path}`
          ? {
              value: worktree.label,
              // Its new name stays typed until the branch has it: the row never shows the old one again.
              onDone: (name) => (name ? void actions.renameWorktree(project.id, worktree.path, name).finally(() => setRenaming(null)) : setRenaming(null)),
            }
          : undefined
      }
      buttons={<MoreMenu entries={menu} />}
    />
  );
}

interface ChatRowsProps {
  tabs: Tab[];
  depth: 1 | 2 | 3;
  /** A branch's: the agents working there, the app's with a bot. */
  agents?: boolean;
  projectId: string | null;
  shownKey: string | null;
  replying: ReadonlySet<string>;
  /** Tool calls waiting for the user. */
  requests: UserRequest[];
}

/** A place's open chats (the app's), each a row with a tab's menu that opens it. */
function ChatRows({ tabs, depth, agents, projectId, shownKey, replying, requests }: ChatRowsProps) {
  const { actions, renaming, setRenaming } = useContext(TreeContext);
  return tabs.map((tab) => {
    const open = tab.key === shownKey;
    const chat = tab.kind === "chat" ? tab.thread : null;
    const activity = chat && chatActivity(chat, replying, open ? chat.id : null, requests);
    const menu: MenuEntry[] = [
      ...(chat ? [{ label: "Rename", key: "r", run: () => setRenaming(`chat:${chat.id}`) }] : []),
      { label: "Close", key: "c", run: () => actions.close(tab) },
      ...(chat ? ["separator" as const, { label: "Delete…", key: "d", run: () => actions.remove(chat.id), danger: true }] : []),
    ];
    return (
      <Row
        key={tab.key}
        depth={depth}
        chat={tab}
        // Its state, in its icon's place: waiting on the user, a reply in progress, or unread.
        icon={
          activity ? (
            <span className="row-dot">
              <ActivityDot activity={activity} label={LABELS[activity]} tip={activity === "waiting" ? waitingTip(waitingIn([tab.thread as Thread], requests)) : undefined} />
            </span>
          ) : agents ? (
            <Bot size={14} />
          ) : (
            <MessageSquare size={14} />
          )
        }
        label={tab.thread.title}
        selected={open}
        onClick={() => actions.openTab(projectId, tab)}
        onDoubleClick={chat ? () => setRenaming(`chat:${chat.id}`) : undefined}
        menu={menu}
        rename={
          chat && renaming === `chat:${chat.id}`
            ? {
                value: chat.title,
                onDone: (title) => {
                  setRenaming(null);
                  actions.finishRename(chat.id, title);
                },
              }
            : undefined
        }
        buttons={<MoreMenu entries={menu} />}
      />
    );
  });
}

const LABELS: Record<ActivityKind, string> = { waiting: "Waiting for you", replying: "In progress", unread: "Unread" };

/** What chats wait on the user for, a line each, with the chat's name. */
const waitingTip = (waiting: Waiting[]) =>
  waiting.length === 0 ? undefined : (
    <div className="tip-list">
      {waiting.map((w, i) => (
        <div key={i}>
          {w.what}
          <span className="tip-detail"> · {w.title}</span>
        </div>
      ))}
    </div>
  );

/** A place's chats' state after its name, if any: its tip says what they wait on the user for, if they do. */
function Activity({ of, waiting }: { of: ReturnType<typeof rollUp>; waiting: Waiting[] }) {
  return of && <ActivityDot {...of} tip={of.activity === "waiting" ? waitingTip(waiting) : undefined} />;
}

/** A green merge icon; clicking it lists the pull requests, and choosing one opens it beside the worktree's chat. */
function PullRequestMenu({ prs, onOpen }: { prs: PullRequestSummary[]; onOpen(url: string): void }) {
  return (
    <DropdownMenu.Root>
      <Tip label={prs.length === 1 ? "1 pull request" : `${prs.length} pull requests`}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="row-extra prs" aria-label="Pull requests">
            <GitMerge size={12} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu pr-menu" align="start" sideOffset={4} collisionPadding={8}>
          <div className="menu-scroll">
            {prs.map((pr) => (
              <DropdownMenu.Item key={pr.url} className="menu-item" onSelect={() => onOpen(pr.url)}>
                <PullRequestIcon pr={pr} />
                <span className="label">{pr.title}</span>
                <span className="pr-menu-number">#{pr.number}</span>
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

interface RowProps {
  /** 1: a task (or a project's chats without a folder), under its project; 2: a task's other chat, or its branch, under it; 3: an agent working in a branch, under it. */
  depth?: 0 | 1 | 2 | 3;
  /** The chat it opens, for checks: its key and title. */
  chat?: Tab | null;
  icon?: ReactNode;
  label: string;
  /** A section heading (projects, and chats in none): small, muted, with its expand caret after the name if it has one. */
  heading?: boolean;
  /** A heading's: whether what's under it shows. */
  expanded?: boolean;
  selected?: boolean;
  onClick?(): void;
  /** Double-clicked: its name typed in place (a chat's, a worktree's branch's), as its menu's Rename does. */
  onDoubleClick?(): void;
  /** Drag listeners and attributes from dnd-kit. */
  dragProps?: object;
  /** Status indicators, right after the label. */
  indicators?: ReactNode;
  /** Always shown at the right end, just left of the hover buttons. */
  end?: ReactNode;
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

function rowContent({ depth = 0, chat, icon, label, heading, expanded, selected, onClick, onDoubleClick, dragProps, indicators, end, buttons, rename }: RowProps) {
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
      className={clsx("row", `depth-${depth}`, selected && "selected")}
      data-chat={chat?.key}
      data-title={chat?.thread.title}
      // Anywhere on the row, its line counts and what's next included, counts as clicking it; its buttons do their own thing.
      // So do its ⋯ menu's entries: React passes their clicks up to the row though the menu isn't in it.
      onClick={(e) => {
        if (e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest("button")) onClick?.();
      }}
    >
      <button type="button" className="row-main" aria-expanded={expanded} aria-current={selected || undefined} {...dragProps} onClick={onClick} onDoubleClick={onDoubleClick}>
        {icon}
        <span className={clsx("label", heading && "heading")}>{label}</span>
        {expanded !== undefined && <Triangle size={8} fill="currentColor" className={clsx("caret", expanded && "open")} aria-hidden />}
        {indicators}
      </button>
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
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
