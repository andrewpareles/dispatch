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
import { Blocks, Bot, Check, ChevronsUpDown, Download, FolderPlus, LoaderCircle, Settings, SquarePen, Users } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { createContext, Fragment, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AppState, CloudState, NewProjectKind, Project, SortableKind, Thread, UserRequest, Worktree, WorktreeStatus } from "../shared/types";
import { usePopupBounds } from "./popups";
import { chatActivity, isUnread, rollUp, waitingIn, type Activity as ActivityKind, type Waiting } from "./activity";
import { api } from "./api";
import { placeTabs, type Tab } from "./ChatTabs";
import { ActivityDot, LineCounts } from "./Indicators";
import { PrActionIcon } from "./prAction";
import { NameInput } from "./NameInput";
import { useAppUpdate, useProjectStatus } from "./queries";
import { AnchoredMenu, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import type { Target } from "./target";
import { copyWorktreeName, useWorktreeMenu } from "./taskMenu";
import { Tip } from "./Tip";
import { Caret } from "./ui/Caret";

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
   * tab last shown there, else its newest.
   */
  openPlace(projectId: string | null, worktreePath: string | null): void;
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
  /** Picks the org whose shared tasks show, and where tasks shared from now on go. */
  switchOrg(orgId: string): void;
  /** Settings, on Share with friends. */
  openShare(): void;
  /** The Plugins page, in the main area. */
  openPlugins(): void;
  /** A new project, named: its row and its Kanban there at once, quiet while its folder (and GitHub repository) is made. */
  createProject(name: string, how: NewProjectKind): void;
  /** A project of a folder there is (a repository's, or a plain folder), picked in the system's folder picker. */
  addExistingProject(): void;
  /** A project still being made: its Kanban, quiet until it's there. */
  openPendingProject(key: string): void;
  openProjectSettings(projectId: string): void;
  renameProject(projectId: string, name: string): void;
  /** Renames the worktree's branch; resolves once it's renamed, or once it's said why it can't be. */
  renameWorktree(projectId: string, worktreePath: string, name: string): Promise<void>;
  /** Closes a chat: it's then in its place's history. */
  close(tab: Tab): void;
  /** Marks the chat seen: no reply of it unread, nor marked so. */
  markRead(threadId: string): void;
  /** Marks the chat unread (its row's blue dot) until it's next opened. */
  markUnread(threadId: string): void;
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
  /** The Plugins page is what's shown. */
  pluginsShown: boolean;
  /** Projects being made, named: a row each under the others, as a project's (no spinner), until each is there. */
  pending: { key: string; name: string }[];
  /** The one of them whose page is shown. */
  pendingShown: string | null;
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

export const Sidebar = memo(function Sidebar({ state, currentProject, current, openThreadId, shownKey, newChatShown, pluginsShown, pending, pendingShown, actions }: SidebarProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  /** A new project's name is being typed, where it will show (under the projects), and how it'll be made. */
  const [naming, setNaming] = useState<NewProjectKind | null>(null);
  /** New project's menu is open: from its row, New chat's ⋯, right-clicking under the projects, or double-clicking there. */
  const [newOpen, setNewOpen] = useState(false);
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
  // Chats in no project: a place of their own, No Project, under the projects.
  const loose = useMemo(() => state.threads.filter((t) => t.projectId === null), [state.threads]);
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

  // New project: how it's made, then (for one made here) its name, typed under the projects.
  const newProject: MenuEntry[] = [
    { label: "Create GitHub repo", key: "g", run: () => setNaming("github") },
    { label: "Existing repo", key: "e", run: actions.addExistingProject },
    { label: "Local", key: "l", run: () => setNaming("local") },
  ];
  const newMenu: MenuEntry[] = [{ label: "New project", submenu: newProject }];

  return (
    <TreeContext.Provider value={tree}>
      <nav className="sidebar">
        <div className="titlebar" />
        <div className="sidebar-top">
          <OrgSwitcher cloud={state.cloud} onSwitch={actions.switchOrg} onShare={actions.openShare} />
          <Row
            icon={<SquarePen size={14} />}
            label="New chat"
            // Only when where it goes has no row: its worktree's, its project's, or No Project's.
            selected={newChatShown && (current ? current.projectId === null && loose.length === 0 : currentProject === null)}
            onClick={actions.openNewChat}
            // A new project, from its ⋯ (or right-clicking it).
            menu={newMenu}
            buttons={<MoreMenu entries={newMenu} />}
          />
          <Row icon={<Blocks size={14} />} label="Plugins" selected={pluginsShown} onClick={actions.openPlugins} />
        </div>
        <DndContext sensors={sensors} collisionDetection={sameList} modifiers={VERTICAL} onDragEnd={onDragEnd}>
          {/* Right-clicking a row opens its own menu instead: the innermost menu wins. */}
          <RightClickMenu entries={newMenu}>
            <div
              className="tree"
              // Double-clicking the space under everything does what New project does.
              onDoubleClick={(e) => {
                const last = e.currentTarget.lastElementChild;
                if (e.target === e.currentTarget && (!last || e.clientY > last.getBoundingClientRect().bottom)) setNewOpen(true);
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
              {/* Projects being made: each a row, as a project's, at once (its page quiet until it's there), no spinner. */}
              {pending.map((p) => (
                <div key={p.key} className="group">
                  <Row heading label={p.name} selected={pendingShown === p.key} onClick={() => actions.openPendingProject(p.key)} />
                </div>
              ))}
              {naming && (
                <div className="group">
                  <Row
                    heading
                    label=""
                    rename={{
                      value: "",
                      placeholder: "Project name",
                      // Named, it's there at once: its row in this one's place, and its page.
                      onDone: (name) => {
                        const how = naming;
                        setNaming(null);
                        if (name) actions.createProject(name, how);
                      },
                    }}
                  />
                </div>
              )}
              {loose.length > 0 && (
                <div className="group">
                  <Row
                    heading
                    label="No Project"
                    selected={current !== null && current.projectId === null && !looseChats.some((t) => t.key === shownKey)}
                    onClick={() => (looseWaiting[0] ? actions.openChat(looseWaiting[0].threadId) : actions.openPlace(null, null))}
                  />
                  <ChatRows tabs={looseChats} depth={1} projectId={null} shownKey={shownKey} replying={replying} requests={state.requests} />
                </div>
              )}
            </div>
          </RightClickMenu>
        </DndContext>
        {/* A new project, named in a row under the others, as New chat's ⋯ makes one; over Settings. */}
        <div className="sidebar-new-project">
          <AnchoredMenu entries={newProject} open={newOpen} onOpenChange={setNewOpen}>
            <Row icon={<FolderPlus size={14} />} label="New project" />
          </AnchoredMenu>
        </div>
        <div className="sidebar-bottom">
          <Row icon={<Settings size={14} />} label="Settings" onClick={actions.openSettings} />
          <UpdateButton />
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
    /** Its drag's listeners alone: the rest of a row, past its main part, drags it too, without being a second thing to tab to. */
    dragListeners: sortable.listeners,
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
  // Everything that can be done to it, from right-clicking it or its ⋯ (clicked, it opens its Kanban).
  const menu: MenuEntry[] = [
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
        onToggle={() => toggle(project.id)}
        selected={(place && shownHere) || newWorktree}
        label={project.name}
        dragProps={sortable.dragProps}
        dragRest={sortable.dragListeners}
        // Clicked, its Kanban; its caret shows or hides its tasks.
        onClick={() => actions.newChatIn(project.id)}
        // Closed, its chats' state, at its very left: waiting on the user, a reply in progress, or unread. Open, their rows
        // show theirs; and one with no folder, which doesn't close, always shows its chats.
        icon={!place && collapsed && activity && <span className="row-dot">{<Activity of={activity} waiting={waiting} />}</span>}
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
        buttons={<MoreMenu entries={menu} />}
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
 * A task (a worktree), its row standing for its first chat, the one the user talks to; under it, its agents, oldest first,
 * a row each: those working in its worktree (its other chats), and those on branches of their own, which move with it (the
 * branch's row is its agent's chat; any other chat there under it). Chats are rows, not tabs; other agents' are in a place's
 * history instead.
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
  const madeAt = (tab: Tab | undefined) => (tab && "createdAt" in tab.thread ? tab.thread.createdAt : 0);
  // Its agents, oldest first: those in its worktree, and those on branches of their own (any other chat there after it).
  const agents = [
    ...others.map((tab) => ({ at: madeAt(tab), tab, branch: null, more: [] as Tab[] })),
    ...branches.map((branch) => {
      const there = chatsIn(branch.path);
      return { at: madeAt(there[0]), tab: there[0] ?? null, branch, more: there.slice(1) };
    }),
  ].sort((a, b) => a.at - b.at);
  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <PlaceRow
        project={project}
        worktree={worktree}
        root={root}
        status={statuses?.[worktree.path]}
        // Its branches with work it hasn't taken in yet.
        unmerged={branches.filter((w) => statuses?.[w.path]?.merge === "unmerged").length}
        // Unless one of its agents' rows is: what's shown is that agent's chat.
        selected={worktree.path === shown && !others.some((t) => t.key === chats.shownKey)}
        dragProps={sortable.dragProps}
        {...chats}
      />
      {agents.map(({ tab, branch, more }) =>
        branch ? (
          <Fragment key={branch.path}>
            <PlaceRow
              branch
              project={project}
              worktree={branch}
              root={tab}
              status={statuses?.[branch.path]}
              unmerged={0}
              selected={branch.path === shown && !more.some((t) => t.key === chats.shownKey)}
              {...chats}
            />
            <ChatRows tabs={more} depth={3} agents projectId={project.id} shownKey={chats.shownKey} replying={chats.replying} requests={chats.requests} />
          </Fragment>
        ) : (
          tab && <ChatRows key={tab.key} tabs={[tab]} depth={2} agents projectId={project.id} shownKey={chats.shownKey} replying={chats.replying} requests={chats.requests} />
        ),
      )}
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
  // A detached HEAD has no branch to rename, and the repository's own checkout keeps its.
  const renamable = !!worktree.branch && !worktree.isMain;
  const chats = useMemo(() => threads.filter((t) => t.projectId === project.id && t.worktreePath === worktree.path), [threads, project.id, worktree.path]);
  // It shows its chat's name, which Rename changes; with no chat of the app's there yet, its branch's.
  const renameKey = root?.kind === "chat" ? `chat:${root.thread.id}` : renamable ? `worktree:${worktree.path}` : null;
  const menu = useWorktreeMenu({ projectId: project.id, worktree, chats, unmerged, actions, onRename: renameKey ? () => setRenaming(renameKey) : undefined });
  const activity = useMemo(() => rollUp(chats.filter((t) => !t.archivedAt), replying, openThreadId, requests), [chats, replying, openThreadId, requests]);
  const waiting = useMemo(() => waitingIn(chats, requests), [chats, requests]);

  return (
    <Row
      depth={branch ? 2 : 1}
      // Its chats' state, in its icon's place: waiting on the user, a reply in progress, or unread. Else an agent's robot; a
      // task's, nothing, its place kept, so the names line up.
      icon={
        activity ? (
          <span className="row-dot">
            <Activity of={activity} waiting={waiting} />
          </span>
        ) : branch ? (
          <Bot size={14} />
        ) : (
          <span className="row-dot" />
        )
      }
      label={root?.thread.title ?? worktree.label}
      selected={selected}
      onDoubleClick={renameKey ? () => setRenaming(renameKey) : undefined}
      dragProps={dragProps}
      chat={root}
      // Its row is its chat, of the app's: that one; with none yet, a task's a new one there, an agent's branch the one
      // waiting on the user, else the one shown there last.
      onClick={() =>
        root
          ? actions.openChat(root.thread.id)
          : branch
            ? waiting[0]
              ? actions.openChat(waiting[0].threadId)
              : actions.openPlace(project.id, worktree.path)
            : actions.openNewChatAt(project.id, worktree.path)
      }
      // One or the other: uncommitted lines, else what its pull request needs next (a branch's work goes into its task's
      // instead). Icons only: clicking one is clicking the row.
      end={
        <>
          <LineCounts status={status} />
          {!branch && <PrActionIcon status={status} unmerged={unmerged} />}
        </>
      }
      menu={menu}
      rename={
        renaming === null || renaming !== renameKey
          ? undefined
          : root?.kind === "chat"
            ? {
                value: root.thread.title,
                onDone: (title) => {
                  setRenaming(null);
                  actions.finishRename(root.thread.id, title);
                },
              }
            : {
                value: worktree.label,
                // Its new name stays typed until the branch has it: the row never shows the old one again.
                onDone: (name) => (name ? void actions.renameWorktree(project.id, worktree.path, name).finally(() => setRenaming(null)) : setRenaming(null)),
              }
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
      ...(chat?.worktreePath ? [copyWorktreeName(chat.worktreeLabel || chat.worktreePath.split("/").at(-1) || chat.worktreePath)] : []),
      ...(chat
        ? [isUnread(chat) ? { label: "Mark as read", key: "u", run: () => actions.markRead(chat.id) } : { label: "Mark as unread", key: "u", run: () => actions.markUnread(chat.id) }]
        : []),
      { label: "Close", key: "c", run: () => actions.close(tab) },
      ...(chat ? ["separator" as const, { label: "Delete…", key: "d", run: () => actions.remove(chat.id), danger: true }] : []),
    ];
    return (
      <Row
        key={tab.key}
        depth={depth}
        chat={tab}
        // Its state, in its icon's place: waiting on the user, a reply in progress, or unread. Else an agent's robot; a chat's,
        // nothing, its place kept, so the names line up.
        icon={
          activity ? (
            <span className="row-dot">
              <ActivityDot activity={activity} label={LABELS[activity]} tip={activity === "waiting" ? waitingTip(waitingIn([tab.thread as Thread], requests)) : undefined} />
            </span>
          ) : agents ? (
            <Bot size={14} />
          ) : (
            <span className="row-dot" />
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

/** A place's chats' state, if any, before its name: its tip says what they wait on the user for, if they do. */
function Activity({ of, waiting }: { of: ReturnType<typeof rollUp>; waiting: Waiting[] }) {
  return of && <ActivityDot {...of} tip={of.activity === "waiting" ? waitingTip(waiting) : undefined} />;
}

interface RowProps {
  /** 1: a task (or a project's chats without a folder), under its project; 2: a task's other chat, or its branch, under it; 3: an agent working in a branch, under it. */
  depth?: 0 | 1 | 2 | 3;
  /** The chat it opens, for checks: its key and title. */
  chat?: Tab | null;
  icon?: ReactNode;
  label: string;
  /** A section heading (projects, and chats in none): small, muted, with its caret after the name if it has one. */
  heading?: boolean;
  /** A heading's: whether what's under it shows; its caret, a button after its name, shows or hides it (`onToggle`). */
  expanded?: boolean;
  onToggle?(): void;
  selected?: boolean;
  onClick?(): void;
  /** Double-clicked: its name typed in place (a chat's, a worktree's branch's), as its menu's Rename does. */
  onDoubleClick?(): void;
  /** Drag listeners and attributes from dnd-kit. */
  dragProps?: object;
  /** A row whose main part ends at its name (a project's, its caret after it): the rest of it, dragged, drags it too. */
  dragRest?: object;
  /** Always shown at the right end, just left of the hover buttons. */
  end?: ReactNode;
  /** Shown on hover, in a box at the right edge that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
  /** The right-click menu. */
  menu?: MenuEntry[];
  /** Its name being typed in place of the label. */
  /** Its name, typed in place; busy, a spinner after it while what it's for is done. */
  rename?: { value: string; placeholder?: string; busy?: boolean; onDone(next: string | null): void };
}

function Row({ menu, ...props }: RowProps) {
  return menu ? <RightClickMenu entries={menu}>{rowContent(props)}</RightClickMenu> : rowContent(props);
}

function rowContent({ depth = 0, chat, icon, label, heading, expanded, onToggle, selected, onClick, onDoubleClick, dragProps, dragRest, end, buttons, rename }: RowProps) {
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
          {rename.busy && <LoaderCircle size={14} className="spin row-busy" aria-label="Making it" />}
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
      <button type="button" className="row-main" aria-current={selected || undefined} {...dragProps} onClick={onClick} onDoubleClick={onDoubleClick}>
        {icon}
        <span className={clsx("label", heading && "heading")}>{label}</span>
      </button>
      {expanded !== undefined && (
        <Tip label={expanded ? "Collapse" : "Expand"}>
          <button type="button" className="row-caret" aria-label={expanded ? "Collapse" : "Expand"} aria-expanded={expanded} onClick={onToggle}>
            <Caret open={expanded} />
          </button>
        </Tip>
      )}
      {dragRest && <span className="row-fill" {...dragRest} />}
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
    </div>
  );
}

/**
 * A newer version of the app, found: a small round button beside Settings' row, its own and not in the row, that puts it
 * in, once it's downloaded (a spinner till then), and opens the app again as it.
 */
function UpdateButton() {
  const update = useAppUpdate();
  const [updating, setUpdating] = useState(false);
  if (!update) return null;
  const label = `Update to ${update.version}`;
  return (
    <Tip label={label}>
      <button
        type="button"
        className="update-button"
        aria-label={label}
        onClick={() => {
          if (updating) return;
          setUpdating(true);
          void api.installUpdate().catch(() => setUpdating(false));
        }}
      >
        {updating ? <LoaderCircle size={12} className="spin" /> : <Download size={12} strokeWidth={2.5} />}
      </button>
    </Tip>
  );
}

/**
 * The org picked (docs/design.md, The org switcher): a row with its name over New chat, which opens a menu of the account's
 * orgs (the one picked checked) and Share with friends…. Only once there's an account with orgs.
 */
function OrgSwitcher({ cloud, onSwitch, onShare }: { cloud: CloudState; onSwitch(orgId: string): void; onShare(): void }) {
  const bounds = usePopupBounds();
  const org = cloud.orgs.find((o) => o.id === cloud.currentOrg);
  if (!cloud.available || !org) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <div className="org-switcher">
          <Row icon={<Users size={14} />} label={org.name} end={<ChevronsUpDown size={12} className="org-switcher-chevron" />} />
        </div>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="start" sideOffset={4} {...bounds}>
          {cloud.orgs.map((o) => (
            <DropdownMenu.Item key={o.id} className="menu-item" onSelect={() => onSwitch(o.id)}>
              <span className="label">{o.name}</span>
              {o.id === cloud.currentOrg && <Check size={14} className="menu-check" />}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="menu-separator" />
          <DropdownMenu.Item className="menu-item" onSelect={onShare}>
            <span className="label">Share with friends…</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

