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
import { Archive, Merge, Plus, Settings, SquarePen, Triangle } from "lucide-react";
import { createContext, memo, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { AppState, PanelKind, Project, SortableKind, Thread, Worktree, WorktreeStatus } from "../shared/types";
import { rollUp } from "./activity";
import { ActivityDot, LineCounts, MergeIndicator } from "./Indicators";
import { useProjectStatus } from "./queries";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";

export interface SidebarActions {
  newChat(): void;
  newWorktree(projectId: string): void;
  /** A chat in a new worktree that asks for `worktrees`' branches to be merged into it. */
  startMerge(projectId: string, worktrees: Worktree[]): void;
  /** Takes the worktree out of the sidebar; its folder, branch and chats stay. */
  archiveWorktree(projectId: string, worktreePath: string): void;
  /** Shows the worktree's chats, on the tab last shown there, else its newest; with `pane` open beside it. */
  openWorktree(projectId: string, worktreePath: string, pane?: PanelKind): void;
  /** Takes the project out of the app; nothing on disk changes. */
  removeProject(projectId: string): void;
  /** Deletes the worktree's folder, its branch and its chats, once confirmed. */
  deleteWorktree(projectId: string, worktreePath: string): void;
  reorder(kind: SortableKind, parent: string | null, ids: string[]): void;
  openSettings(): void;
  /** Asks for a folder; its repository becomes a project, opened on a new chat. */
  addProject(): void;
}

interface SidebarProps {
  state: AppState;
  /** The project and worktree whose chats are shown; no worktree for a chat that will make one. */
  currentProject: string | null;
  currentWorktree: string | null;
  /** The app's chat that's shown, if one is. */
  openThreadId: string | null;
  newChatShown: boolean;
  actions: SidebarActions;
}

/** Stable helpers every row needs, passed by context instead of props. */
interface Tree {
  actions: SidebarActions;
  toggle(key: string): void;
}
const TreeContext = createContext<Tree>(null!);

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

export const Sidebar = memo(function Sidebar({ state, currentProject, currentWorktree, openThreadId, newChatShown, actions }: SidebarProps) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());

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

  const tree = useMemo(() => ({ actions, toggle }), [actions, toggle]);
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
      <nav className="sidebar">
        <div className="titlebar" />
        <div className="sidebar-top">
          <Row icon={<SquarePen size={15} />} label="New chat" selected={newChatShown && !currentWorktree} onClick={actions.newChat} />
        </div>
        <DndContext sensors={sensors} collisionDetection={sameList} modifiers={[restrictToVerticalAxis]} onDragEnd={onDragEnd}>
          {/* Right-clicking a row opens its own menu instead: the innermost menu wins. */}
          <RightClickMenu entries={[{ label: "New project…", run: actions.addProject }]}>
            <div className="tree">
              <SortableContext items={state.projects.map((p) => sortId("project", null, p.id))} strategy={verticalListSortingStrategy}>
                {state.projects.map((project) => (
                  <ProjectGroup
                    key={project.id}
                    project={project}
                    threads={state.threads}
                    currentWorktree={project.id === currentProject ? currentWorktree : null}
                    openThreadId={openThreadId}
                    collapsed={collapsed.has(project.id)}
                    replying={replying}
                  />
                ))}
              </SortableContext>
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
  /** The worktree whose chats are shown, if it's in this project. */
  currentWorktree: string | null;
  openThreadId: string | null;
  /** Chats with a reply in progress. */
  replying: ReadonlySet<string>;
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

const ProjectGroup = memo(function ProjectGroup({ project, collapsed, ...group }: GroupProps & { project: Project; collapsed: boolean }) {
  const { actions, toggle } = useContext(TreeContext);
  const statuses = useProjectStatus(project.id);
  const sortable = useSortableItem("project", null, project.id);
  // Branches with work no other branch has.
  const unmerged = useMemo(
    () =>
      project.worktrees.filter((w) => {
        const merge = statuses?.[w.path]?.merge;
        return w.branch !== null && (merge === "unmerged" || merge === "pr-open");
      }),
    [project.worktrees, statuses],
  );
  const activity = useMemo(
    () =>
      rollUp(
        group.threads.filter((t) => t.projectId === project.id && !t.archivedAt),
        group.replying,
        group.openThreadId,
      ),
    [group.threads, group.replying, group.openThreadId, project.id],
  );

  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <Row
        heading
        expanded={!collapsed}
        label={project.name}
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
            <RowButton label="New worktree" onClick={() => actions.newWorktree(project.id)}>
              <Plus size={14} />
            </RowButton>
          </>
        }
      />
      {!collapsed && (
        <SortableContext items={project.worktrees.map((w) => sortId("worktree", project.id, w.path))} strategy={verticalListSortingStrategy}>
          {project.worktrees.map((worktree) => (
            <WorktreeRow
              key={worktree.path}
              project={project}
              worktree={worktree}
              status={statuses?.[worktree.path]}
              selected={worktree.path === group.currentWorktree}
              threads={group.threads}
              openThreadId={group.openThreadId}
              replying={group.replying}
            />
          ))}
        </SortableContext>
      )}
    </div>
  );
});

/** A worktree; its chats are the tabs over the chat while it's selected. */
const WorktreeRow = memo(function WorktreeRow({
  project,
  worktree,
  status,
  selected,
  threads,
  openThreadId,
  replying,
}: Omit<GroupProps, "currentWorktree"> & { project: Project; worktree: Worktree; status: WorktreeStatus | undefined; selected: boolean }) {
  const { actions } = useContext(TreeContext);
  const sortable = useSortableItem("worktree", project.id, worktree.path);
  const activity = useMemo(
    () =>
      rollUp(
        threads.filter((t) => t.projectId === project.id && t.worktreePath === worktree.path && !t.archivedAt),
        replying,
        openThreadId,
      ),
    [threads, replying, openThreadId, project.id, worktree.path],
  );

  return (
    <div ref={sortable.ref} style={sortable.style} className={clsx("group", sortable.dragging && "dragging")}>
      <Row
        depth={1}
        // Where an icon would be: its chats' dot, for a reply in progress or unread.
        icon={<span className="row-dot">{activity && <ActivityDot {...activity} />}</span>}
        label={worktree.label}
        selected={selected}
        dragProps={sortable.dragProps}
        onClick={() => actions.openWorktree(project.id, worktree.path)}
        // One or the other: uncommitted lines, else whether the branch is merged.
        end={
          <>
            <LineCounts
              status={status}
              // Opens the worktree, as clicking its row does, with its changes beside it.
              onClick={() => actions.openWorktree(project.id, worktree.path, "changes")}
            />
            <MergeIndicator status={status} />
          </>
        }
        menu={[{ label: "Delete…", run: () => actions.deleteWorktree(project.id, worktree.path), danger: true }]}
        buttons={
          <RowButton label="Archive" onClick={() => actions.archiveWorktree(project.id, worktree.path)}>
            <Archive size={14} />
          </RowButton>
        }
      />
    </div>
  );
});

interface RowProps {
  /** 1: a worktree, under its project. */
  depth?: 0 | 1;
  icon?: ReactNode;
  label: string;
  /** A section heading (projects): small, muted, with its expand caret after the name. */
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
  /** Shown on hover, in a box at the right edge that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
  /** The right-click menu. */
  menu?: MenuEntry[];
}

function Row({ menu, ...props }: RowProps) {
  return menu ? <RightClickMenu entries={menu}>{rowContent(props)}</RightClickMenu> : rowContent(props);
}

function rowContent({ depth = 0, icon, label, heading, expanded, selected, onClick, dragProps, indicators, end, buttons }: RowProps) {
  return (
    <div
      className={clsx("row", `depth-${depth}`, selected && "selected")}
      // Anywhere on the row, its merge state included, counts as clicking it; its buttons do their own thing.
      onClick={(e) => {
        if (!(e.target as Element).closest("button")) onClick?.();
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
