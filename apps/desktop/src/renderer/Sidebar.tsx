import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { Check, ChevronsUpDown, Download, Folder, FolderPlus, LoaderCircle, Plus, Settings, SquarePen } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { createContext, memo, useContext, useMemo, useState, type ReactNode } from "react";
import type { AppState, CloudState, NewProjectKind, Project, SortableKind } from "../shared/types";
import type { Scope } from "./Kanban";
import { usePopupBounds } from "./popups";
import { api } from "./api";
import { NameInput } from "./NameInput";
import { useAppUpdate, useSuggestions } from "./queries";
import { AnchoredMenu, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";

export interface SidebarActions {
  /** A project's Kanban (null: No project's, the chats in none), its input box to start a task. */
  openKanban: (projectId: string | null) => void;
  /** Takes the project out of the app; nothing on disk changes. */
  removeProject: (projectId: string) => void;
  reorder: (kind: SortableKind, parent: string | null, ids: string[]) => void;
  openSettings: () => void;
  /** Picks the team whose shared tasks show, and where tasks shared from now on go. */
  switchTeam: (teamId: string) => void;
  /** Settings, on Team. */
  openShare: () => void;
  /** A new task (⌘N): the board of the project shown (else the first), its input box ready to type in. */
  newTask: () => void;
  /** A new project, named: its row and its Kanban there at once, quiet while its folder (and GitHub repository) is made. */
  createProject: (name: string, how: NewProjectKind) => void;
  /** A project of a folder there is (a repository's, or a plain folder): `path`'s, else one picked in the system's folder picker. */
  addExistingProject: (path?: string) => void;
  /** A project still being made: its Kanban, quiet until it's there. */
  openPendingProject: (key: string) => void;
  openProjectSettings: (projectId: string) => void;
  renameProject: (projectId: string, name: string) => void;
  /** Every project's tasks, on one board. */
  openAll: () => void;
}

interface SidebarProps {
  state: AppState;
  /** The board shown (picked out in the sidebar): a project's, No project's, or every project's; null, none. */
  shown: Scope | null;
  /** Projects being made, named: a row each under the others, as a project's (no spinner), until each is there. */
  pending: { key: string; name: string }[];
  /** The one of them whose page is shown. */
  pendingShown: string | null;
  actions: SidebarActions;
}

/** Stable helpers every row needs, passed by context instead of props. */
interface Tree {
  actions: SidebarActions;
  /** The project whose name is being typed in place, its id. */
  renaming: string | null;
  setRenaming: (id: string | null) => void;
}
const TreeContext = createContext<Tree>(null!);

/**
 * A small movement threshold keeps plain clicks working on draggable rows. The same object each
 * time, as dnd-kit's sensors are made from it: a new one would draw every row again.
 */
const DRAG = { activationConstraint: { distance: 5 } };
const VERTICAL = [restrictToVerticalAxis];

/**
 * The sidebar (docs/design.md, The sidebar's projects): the team picked and New task (⌘N); then Projects, with + for a new
 * one, a row each, which open their boards, and No project while there are chats in none; at the bottom, Settings.
 */
export const Sidebar = memo(function Sidebar({ state, shown, pending, pendingShown, actions }: SidebarProps) {
  /** A new project's name is being typed, where it will show (under the projects and No project), and how it'll be made. */
  const [naming, setNaming] = useState<NewProjectKind | null>(null);
  /** New project's menu is open: from its row, right-clicking under the projects, or double-clicking there. */
  const [newOpen, setNewOpen] = useState(false);
  /** Existing GitHub Repo was chosen in it: it lists the repositories to pick from instead, until it closes. */
  const [picking, setPicking] = useState(false);
  const suggestions = useSuggestions();
  const [renaming, setRenaming] = useState<string | null>(null);

  const tree = useMemo(() => ({ actions, renaming, setRenaming }), [actions, renaming]);
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const projectIds = useMemo(() => state.projects.map((p) => p.id), [state.projects]);
  // Chats in no project, open: No project's row while there are any.
  const freeform = useMemo(() => state.threads.some((t) => t.projectId === null && !t.archivedAt), [state.threads]);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = projectIds.indexOf(String(active.id));
    const to = over ? projectIds.indexOf(String(over.id)) : -1;
    if (from < 0 || to < 0 || from === to) return;
    actions.reorder("project", null, arrayMove(projectIds, from, to));
  };

  // New project: how it's made, then (for one made here) its name, typed under the projects. Existing GitHub Repo: in the
  // menu's place, the repositories suggested (those worked in with other agents), then Choose folder…, the system's folder
  // picker; with none suggested, that picker at once.
  const newProject: MenuEntry[] = [
    suggestions.length > 0
      ? { label: "Existing GitHub Repo", key: "e", keep: true, run: () => setPicking(true) }
      : { label: "Existing GitHub Repo", key: "e", run: () => actions.addExistingProject() },
    { label: "New GitHub Repo", key: "n", run: () => setNaming("github") },
    { label: "Local", key: "l", run: () => setNaming("local") },
  ];
  const existing: MenuEntry[] = [
    ...suggestions.map((s): MenuEntry => ({ label: s.label, icon: <Folder size={14} />, run: () => actions.addExistingProject(s.path) })),
    "separator",
    { label: "Choose folder…", icon: <FolderPlus size={14} />, run: () => actions.addExistingProject() },
  ];
  const shownNew = picking ? existing : newProject;
  const newMenu: MenuEntry[] = [{ label: "New project", submenu: shownNew }];
  // Closed, it's how a project's made again, the next time it opens.
  const newClosed = (open: boolean) => void (open || setPicking(false));

  return (
    <TreeContext.Provider value={tree}>
      <nav className="sidebar">
        <div className="titlebar" />
        {/* The team picked, then New task. */}
        <div className="sidebar-top">
          <TeamSwitcher cloud={state.cloud} onSwitch={actions.switchTeam} onShare={actions.openShare} />
          <Row icon={<SquarePen size={14} />} label="New task" end={<span className="row-keys">⌘N</span>} onClick={actions.newTask} />
        </div>
        {/* Projects, and + for a new one: its menu (a new one's name typed in a row under the projects). */}
        <div className="sidebar-head">
          {/* The row, all but its +: clicked, every project's tasks on one board; picked out while it shows. */}
          <Tip label="Every project’s tasks">
            <button type="button" className="sidebar-head-label" aria-pressed={shown?.kind === "all"} onClick={actions.openAll}>
              Projects
            </button>
          </Tip>
          <AnchoredMenu
            entries={shownNew}
            open={newOpen}
            onOpenChange={(open) => {
              setNewOpen(open);
              newClosed(open);
            }}
          >
            <button type="button" className="icon-button small" aria-label="New project">
              <Plus size={14} />
            </button>
          </AnchoredMenu>
        </div>
        <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={VERTICAL} onDragEnd={onDragEnd}>
          {/* Right-clicking a row opens its own menu instead: the innermost menu wins. */}
          <RightClickMenu entries={newMenu} onOpenChange={newClosed}>
            <div
              className="tree"
              // Double-clicking the space under the projects does what New project does.
              onDoubleClick={(e) => {
                if (e.target === e.currentTarget) setNewOpen(true);
              }}
            >
              <div className="tree-projects">
                <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
                  {state.projects.map((project) => (
                    <ProjectRow key={project.id} project={project} selected={shown?.kind === "project" && shown.project.id === project.id} />
                  ))}
                </SortableContext>
                {/* Chats in no project (from before every chat was a project's): a row as a project's, which opens their Kanban. */}
                {freeform && (
                  <div className="group">
                    <Row
                      label="No project"
                      selected={shown?.kind === "none"}
                      onClick={() => actions.openKanban(null)}
                    />
                  </div>
                )}
                {/* Under them all, No project's too: projects being made, each a row, as a project's, at once (its page quiet until it's there), no spinner; then a new one's name, typed. */}
                {pending.map((p) => (
                  <div key={p.key} className="group">
                    <Row label={p.name} selected={pendingShown === p.key} onClick={() => actions.openPendingProject(p.key)} />
                  </div>
                ))}
                {naming && (
                  <div className="group">
                    <Row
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
              </div>
            </div>
          </RightClickMenu>
        </DndContext>
        {/* While a newer version's ready, the update button, over Settings. */}
        <div className="sidebar-bottom">
          <UpdateButton />
          <Row icon={<Settings size={14} />} label="Settings" onClick={actions.openSettings} />
        </div>
      </nav>
    </TreeContext.Provider>
  );
});

/**
 * A project's row: its name; clicked, its board; dragged, it moves among the others. Chosen while what's shown is in it.
 */
const ProjectRow = memo(function ProjectRow({ project, selected }: { project: Project; selected: boolean }) {
  const { actions, renaming, setRenaming } = useContext(TreeContext);
  const sortable = useSortable({ id: project.id });
  // Everything that can be done to it, from right-clicking it or its ⋯ (clicked, it opens its Kanban).
  const menu: MenuEntry[] = [
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "Settings…", key: "s", run: () => actions.openProjectSettings(project.id) },
    "separator",
    { label: "Remove…", run: () => actions.removeProject(project.id) },
  ];
  return (
    <div
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={clsx("group", sortable.isDragging && "dragging")}
    >
      <Row
        label={project.name}
        selected={selected}
        dragProps={{ ...sortable.attributes, ...sortable.listeners }}
        onClick={() => actions.openKanban(project.id)}
        // Double-clicked: its name typed in place, as Rename does.
        onDoubleClick={() => setRenaming(project.id)}
        menu={menu}
        rename={
          renaming === project.id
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
    </div>
  );
});

interface RowProps {
  icon?: ReactNode;
  label: string;
  selected?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  /** Drag listeners and attributes from dnd-kit. */
  dragProps?: object;
  /** Always shown at the right end, just left of the hover buttons. */
  end?: ReactNode;
  /** Shown on hover, in a box at the right edge that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
  /** The right-click menu. */
  menu?: MenuEntry[];
  /** Its name, typed in place of its label. */
  rename?: { value: string; placeholder?: string; onDone: (next: string | null) => void };
}

function Row({ menu, ...props }: RowProps) {
  return menu ? <RightClickMenu entries={menu}>{rowContent(props)}</RightClickMenu> : rowContent(props);
}

function rowContent({ icon, label, selected, onClick, onDoubleClick, dragProps, end, buttons, rename }: RowProps) {
  if (rename) {
    return (
      <div className="row">
        <span className="row-edit">
          {icon}
          <NameInput className="row-input" label="Name" placeholder={rename.placeholder} value={rename.value} onDone={rename.onDone} />
        </span>
      </div>
    );
  }
  return (
    <div
      className={clsx("row", selected && "selected")}
      // Anywhere on the row counts as clicking it; its buttons do their own thing. So do its ⋯ menu's entries: React passes
      // their clicks up to the row though the menu isn't in it.
      onClick={(e) => {
        if (e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest("button")) onClick?.();
      }}
      onDoubleClick={(e) => {
        if (onDoubleClick && e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest(".row-buttons")) onDoubleClick();
      }}
    >
      <button type="button" className="row-main" aria-current={selected || undefined} {...dragProps} onClick={onClick}>
        {icon}
        <span className="label">{label}</span>
      </button>
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
    </div>
  );
}

/**
 * A newer version of the app, found: a small round button over the sidebar's bottom rows, at their right, that puts it in,
 * once it's downloaded (a spinner till then), and opens the app again as it.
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

/** A team's mark: its first letter, on a square in the text's color. */
function Mark({ name }: { name: string }) {
  return <span className="mark">{name.trim().charAt(0).toUpperCase() || "?"}</span>;
}

/**
 * The team picked (docs/design.md, The team switcher): a row with its letter and name over New task, which opens a menu of the
 * account's teams (Owner beside those they own, the one picked checked) and Invite people…, which opens Settings › Team.
 * Only once there's an account with teams.
 */
function TeamSwitcher({ cloud, onSwitch, onShare }: { cloud: CloudState; onSwitch: (teamId: string) => void; onShare: () => void }) {
  const bounds = usePopupBounds();
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam);
  if (!cloud.available || !team) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <div className="team-switcher">
          <Row icon={<Mark name={team.name} />} label={team.name} end={<ChevronsUpDown size={14} className="team-switcher-chevron" />} />
        </div>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu team-menu" align="start" sideOffset={4} {...bounds}>
          {cloud.teams.map((o) => (
            <DropdownMenu.Item key={o.id} className="menu-item" onSelect={() => onSwitch(o.id)}>
              <span className="label">{o.name}</span>
              {o.role === "owner" && <span className="menu-value">Owner</span>}
              {o.id === cloud.currentTeam && <Check size={14} className="menu-check" />}
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="menu-separator" />
          <DropdownMenu.Item className="menu-item" onSelect={onShare}>
            <span className="label">Invite people…</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
