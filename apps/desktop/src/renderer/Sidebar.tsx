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
import { ChevronRight, Circle, Ellipsis, GitBranch, Merge, Plus, Settings, SquarePen, Triangle } from "lucide-react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import type { AppState, Project, SortableKind, Thread, Worktree, WorktreeStatus } from "../shared/types";
import type { View } from "./App";
import { chatActivity, rollUp, type Activity } from "./activity";
import { ActivityDot, WorktreeIndicators } from "./Indicators";
import { useProjectStatus } from "./queries";
import type { Target } from "./target";
import { Tip } from "./Tip";

export interface SidebarActions {
  newChat(): void;
  newWorktree(projectId: string): void;
  /** A chat in a new worktree that asks for `worktrees`' branches to be merged into it. */
  startMerge(projectId: string, worktrees: Worktree[]): void;
  newChatIn(projectId: string, worktreePath: string): void;
  /** Takes the project out of the app; nothing on disk changes. */
  removeProject(projectId: string): void;
  /** Deletes the worktree's folder, its branch and its chats, once confirmed. */
  deleteWorktree(projectId: string, worktreePath: string): void;
  openThread(threadId: string): void;
  startRename(threadId: string): void;
  /** `null`: cancelled, or the name didn't change. */
  finishRename(threadId: string, title: string | null): void;
  archive(threadId: string): void;
  remove(threadId: string): void;
  toggleDot(key: string): void;
  reorder(kind: SortableKind, parent: string | null, ids: string[]): void;
  openSettings(): void;
}

interface SidebarProps {
  state: AppState;
  view: View;
  renamingId: string | null;
  actions: SidebarActions;
}

/** Stable helpers every row needs, passed by context instead of props. */
interface Tree {
  actions: SidebarActions;
  toggle(key: string): void;
  clickChat(threadId: string, event: ReactMouseEvent): void;
}
const TreeContext = createContext<Tree>(null!);

const worktreeKey = (projectId: string, worktreePath: string) => `${projectId}\n${worktreePath}`;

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

export const Sidebar = memo(function Sidebar({ state, view, renamingId, actions }: SidebarProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const draft = view.kind === "new" ? view.target : null;
  const selectedThreadId = view.kind === "thread" ? view.threadId : null;
  const openThread = selectedThreadId ? state.threads.find((t) => t.id === selectedThreadId) : undefined;

  // Expand whatever holds the selection (the draft or the open chat).
  const selectedProject = draft?.projectId ?? openThread?.projectId;
  const selectedWorktree = draft ? draft.worktreePath : openThread?.worktreePath;
  useEffect(() => {
    if (!selectedProject) return;
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.delete(selectedProject);
      if (selectedWorktree) next.delete(worktreeKey(selectedProject, selectedWorktree));
      return next.size === prev.size ? prev : next;
    });
  }, [selectedProject, selectedWorktree]);

  const toggle = useCallback(
    (key: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
    [],
  );

  // Double-click renames the chat the first click landed on. Opening a chat can remove a
  // draft row above it, shifting a different chat under the pointer before the second click.
  const firstClick = useRef<string | null>(null);
  const clickChat = useCallback(
    (threadId: string, event: ReactMouseEvent) => {
      if (event.detail >= 2 && firstClick.current) {
        actions.startRename(firstClick.current);
        firstClick.current = null;
      } else {
        firstClick.current = threadId;
        actions.openThread(threadId);
      }
    },
    [actions],
  );

  const tree = useMemo(() => ({ actions, toggle, clickChat }), [actions, toggle, clickChat]);
  const dots = useMemo(() => new Set(state.dots), [state.dots]);
  const replying = useMemo(() => new Set(state.replying), [state.replying]);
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
      <nav
        className="sidebar"
        onClickCapture={(e) => {
          if (!(e.target as Element).closest("[data-chat]")) firstClick.current = null;
        }}
      >
        <div className="titlebar" />
        <div className="sidebar-top">
          <Row icon={<SquarePen size={15} />} label="New chat" selected={view.kind === "new" && !draft} onClick={actions.newChat} />
        </div>
        <DndContext sensors={sensors} collisionDetection={sameList} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
          <div className="tree">
            <SortableContext items={state.projects.map((p) => sortId("project", null, p.id))} strategy={verticalListSortingStrategy}>
              {state.projects.map((project) => (
                <ProjectGroup
                  key={project.id}
                  project={project}
                  threads={state.threads}
                  draft={draft}
                  selectedThreadId={selectedThreadId}
                  renamingId={renamingId}
                  collapsed={collapsed}
                  dots={dots}
                  replying={replying}
                />
              ))}
            </SortableContext>
          </div>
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
  draft: Target | null;
  selectedThreadId: string | null;
  renamingId: string | null;
  collapsed: ReadonlySet<string>;
  dots: ReadonlySet<string>;
  /** Chats with a reply in progress. */
  replying: ReadonlySet<string>;
}

function useSortableItem(kind: SortableKind, parent: string | null, id: string, disabled = false) {
  const sortable = useSortable({ id: sortId(kind, parent, id), data: { kind, parent }, disabled });
  return {
    ref: sortable.setNodeRef,
    style: { transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition },
    dragging: sortable.isDragging,
    dragProps: { ...sortable.attributes, ...sortable.listeners },
  };
}

const ProjectGroup = memo(function ProjectGroup({ project, ...group }: GroupProps & { project: Project }) {
  const { actions, toggle } = useContext(TreeContext);
  const statuses = useProjectStatus(project.id);
  const sortable = useSortableItem("project", null, project.id);
  const open = !group.collapsed.has(project.id);
  const dotKey = `project:${project.id}`;
  const draftHere = group.draft?.projectId === project.id;
  // Branches with work no other branch has (the main worktree is what a new one starts from).
  const unmerged = useMemo(
    () =>
      project.worktrees.filter((w) => {
        const merge = statuses?.[w.path]?.merge;
        return !w.isMain && w.branch !== null && (merge === "unmerged" || merge === "pr-open");
      }),
    [project.worktrees, statuses],
  );
  const activity = useMemo(
    () =>
      rollUp(
        group.threads.filter((t) => t.projectId === project.id && !t.archivedAt),
        group.replying,
        group.selectedThreadId,
      ),
    [group.threads, group.replying, group.selectedThreadId, project.id],
  );

  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <Row
        heading
        chevron={open}
        label={project.name}
        dot={group.dots.has(dotKey)}
        dragProps={sortable.dragProps}
        onClick={() => toggle(project.id)}
        indicators={activity && <ActivityDot {...activity} />}
        menu={[{ label: "Remove", run: () => actions.removeProject(project.id) }]}
        buttons={
          <>
            {unmerged.length > 0 && (
              <RowButton
                label="Start new worktree asking to merge everything into a separate branch"
                onClick={() => actions.startMerge(project.id, unmerged)}
              >
                <Merge size={14} className="merge-icon" />
              </RowButton>
            )}
            <DotButton on={group.dots.has(dotKey)} onClick={() => actions.toggleDot(dotKey)} />
            <RowButton label="New worktree" onClick={() => actions.newWorktree(project.id)}>
              <Plus size={14} />
            </RowButton>
          </>
        }
      />
      {open && (
        <>
          {draftHere && group.draft?.worktreePath === null && (
            <Row depth={1} chevron={null} icon={<GitBranch size={14} />} label="New worktree" selected />
          )}
          <SortableContext
            items={project.worktrees.map((w) => sortId("worktree", project.id, w.path))}
            strategy={verticalListSortingStrategy}
          >
            {project.worktrees.map((worktree) => (
              <WorktreeGroup
                key={worktree.path}
                project={project}
                worktree={worktree}
                status={statuses?.[worktree.path]}
                {...group}
              />
            ))}
          </SortableContext>
        </>
      )}
    </div>
  );
});

const WorktreeGroup = memo(function WorktreeGroup({
  project,
  worktree,
  status,
  threads,
  draft,
  selectedThreadId,
  renamingId,
  collapsed,
  dots,
  replying,
}: GroupProps & { project: Project; worktree: Worktree; status: WorktreeStatus | undefined }) {
  const { actions, toggle } = useContext(TreeContext);
  const sortable = useSortableItem("worktree", project.id, worktree.path);
  const key = worktreeKey(project.id, worktree.path);
  const open = !collapsed.has(key);
  const dotKey = `worktree:${worktree.path}`;
  const chats = threads.filter((t) => t.projectId === project.id && t.worktreePath === worktree.path && !t.archivedAt);
  const activity = rollUp(chats, replying, selectedThreadId);

  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <Row
        depth={1}
        chevron={open}
        icon={<GitBranch size={14} />}
        label={worktree.label}
        dot={dots.has(dotKey)}
        dragProps={sortable.dragProps}
        onClick={() => toggle(key)}
        indicators={
          <>
            {activity && <ActivityDot {...activity} />}
            <WorktreeIndicators status={status} />
          </>
        }
        // The main worktree is the repository itself; only the project can go.
        menu={
          worktree.isMain
            ? undefined
            : [{ label: "Delete…", run: () => actions.deleteWorktree(project.id, worktree.path), danger: true }]
        }
        buttons={
          <>
            <DotButton on={dots.has(dotKey)} onClick={() => actions.toggleDot(dotKey)} />
            <RowButton label="New chat" onClick={() => actions.newChatIn(project.id, worktree.path)}>
              <Plus size={14} />
            </RowButton>
          </>
        }
      />
      {open && (
        <>
          {draft?.projectId === project.id && draft.worktreePath === worktree.path && (
            <Row depth={2} chevron={null} label="New chat" selected />
          )}
          <SortableContext items={chats.map((t) => sortId("chat", worktree.path, t.id))} strategy={verticalListSortingStrategy}>
            {chats.map((t) => (
              <ChatRow
                key={t.id}
                thread={t}
                worktreePath={worktree.path}
                selected={t.id === selectedThreadId}
                renaming={t.id === renamingId}
                dot={dots.has(`chat:${t.id}`)}
                activity={chatActivity(t, replying, selectedThreadId)}
              />
            ))}
          </SortableContext>
        </>
      )}
    </div>
  );
});

type MenuEntry = { label: string; run(): void; danger?: boolean } | "separator";

const ChatRow = memo(function ChatRow({
  thread,
  worktreePath,
  selected,
  renaming,
  dot,
  activity,
}: {
  thread: Thread;
  worktreePath: string;
  selected: boolean;
  renaming: boolean;
  dot: boolean;
  activity: Activity | null;
}) {
  const { actions, clickChat } = useContext(TreeContext);
  const sortable = useSortableItem("chat", worktreePath, thread.id, renaming);
  const dotKey = `chat:${thread.id}`;

  // Radix menus give focus back to their trigger when they close; after Rename the
  // inline input needs to keep it.
  const renameChosen = useRef(false);
  const keepRenameFocus = (event: Event) => {
    if (renameChosen.current) {
      event.preventDefault();
      renameChosen.current = false;
    }
  };
  const menu: MenuEntry[] = [
    {
      label: "Rename",
      run: () => {
        renameChosen.current = true;
        actions.startRename(thread.id);
      },
    },
    { label: "Archive", run: () => actions.archive(thread.id) },
    "separator",
    { label: "Delete…", run: () => actions.remove(thread.id), danger: true },
  ];

  return (
    <RowContextMenu entries={menu} disabled={renaming} onCloseAutoFocus={keepRenameFocus}>
      <div
        ref={sortable.ref}
        style={sortable.style}
        className={clsx("row depth-2", selected && "selected", sortable.dragging && "dragging")}
        data-chat=""
      >
        {renaming ? (
          <div className="row-main">
            <span className="chevron" />
            <RenameInput value={thread.title} onDone={(title) => actions.finishRename(thread.id, title)} />
          </div>
        ) : (
          <button
            type="button"
            className="row-main"
            aria-current={selected || undefined}
            {...sortable.dragProps}
            onClick={(e) => clickChat(thread.id, e)}
          >
            {/* Lines the name up with the project's and the worktree icon. */}
            <span className="chevron" />
            {dot && <span className="dot" aria-hidden />}
            <span className="label">{thread.title}</span>
            {activity && <ActivityDot activity={activity} label={activity === "replying" ? "In progress" : "Unread"} />}
          </button>
        )}
        {!renaming && (
          <span className="row-buttons">
            <DotButton on={dot} onClick={() => actions.toggleDot(dotKey)} />
            <DropdownMenu.Root>
              <Tip label="More">
                <DropdownMenu.Trigger asChild>
                  <button type="button" className="row-button" aria-label="More">
                    <Ellipsis size={14} />
                  </button>
                </DropdownMenu.Trigger>
              </Tip>
              <DropdownMenu.Portal>
                <DropdownMenu.Content className="menu" align="start" sideOffset={4} onCloseAutoFocus={keepRenameFocus}>
                  {menu.map((entry, i) =>
                    entry === "separator" ? (
                      <DropdownMenu.Separator key={i} className="menu-separator" />
                    ) : (
                      <DropdownMenu.Item key={entry.label} className={clsx("menu-item", entry.danger && "danger")} onSelect={entry.run}>
                        {entry.label}
                      </DropdownMenu.Item>
                    ),
                  )}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          </span>
        )}
      </div>
    </RowContextMenu>
  );
});

/** The right-click menu for a row. */
function RowContextMenu({
  entries,
  disabled,
  onCloseAutoFocus,
  children,
}: {
  entries: MenuEntry[];
  disabled?: boolean;
  onCloseAutoFocus?(event: Event): void;
  children: ReactNode;
}) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className="menu" onCloseAutoFocus={onCloseAutoFocus}>
          {entries.map((entry, i) =>
            entry === "separator" ? (
              <ContextMenu.Separator key={i} className="menu-separator" />
            ) : (
              <ContextMenu.Item key={entry.label} className={clsx("menu-item", entry.danger && "danger")} onSelect={entry.run}>
                {entry.label}
              </ContextMenu.Item>
            ),
          )}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

interface RowProps {
  depth?: 0 | 1 | 2;
  /** true/false: expanded/collapsed. null: no chevron, but keep its space. */
  chevron?: boolean | null;
  icon?: ReactNode;
  label: string;
  /** A section heading (projects): small, muted, with its expand caret after the name. */
  heading?: boolean;
  selected?: boolean;
  dot?: boolean;
  onClick?(): void;
  /** Drag listeners and attributes from dnd-kit. */
  dragProps?: object;
  /** Status indicators, right after the label. */
  indicators?: ReactNode;
  /** Shown on hover, in a box at the right edge that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
  /** The right-click menu. */
  menu?: MenuEntry[];
}

function Row({ menu, ...props }: RowProps) {
  return menu ? <RowContextMenu entries={menu}>{rowContent(props)}</RowContextMenu> : rowContent(props);
}

function rowContent({ depth = 0, chevron, icon, label, heading, selected, dot, onClick, dragProps, indicators, buttons }: RowProps) {
  return (
    <div className={clsx("row", `depth-${depth}`, selected && "selected")}>
      <button
        type="button"
        className="row-main"
        aria-expanded={typeof chevron === "boolean" ? chevron : undefined}
        aria-current={selected || undefined}
        {...dragProps}
        onClick={onClick}
      >
        {!heading && chevron !== undefined && (
          <span className="chevron">{chevron !== null && <ChevronRight size={12} className={clsx(chevron && "open")} />}</span>
        )}
        {icon}
        {dot && <span className="dot" aria-hidden />}
        <span className={clsx("label", heading && "heading")}>{label}</span>
        {heading && typeof chevron === "boolean" && (
          <Triangle size={7} fill="currentColor" className={clsx("caret", chevron && "open")} aria-hidden />
        )}
        {indicators}
      </button>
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

function DotButton({ on, onClick }: { on: boolean; onClick(): void }) {
  const label = on ? "Remove purple dot" : "Add purple dot";
  return (
    <Tip label={label}>
      <button type="button" className="row-button" aria-label={label} aria-pressed={on} onClick={onClick}>
        <Circle size={11} className={clsx(on && "dot-on")} />
      </button>
    </Tip>
  );
}

/** Enter or clicking away saves; Escape cancels. Reports null when nothing changed. */
function RenameInput({ value, onDone }: { value: string; onDone(next: string | null): void }) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const finish = (raw: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const next = raw?.replace(/\s+/g, " ").trim();
    onDone(next && next !== value ? next : null);
  };
  // Focus a frame later rather than on mount: when Rename comes from a menu, the closing
  // menu still traps focus, would pull it back, and that blur would end the rename at once.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <input
      ref={input}
      className="row-input"
      aria-label="Chat name"
      defaultValue={value}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
