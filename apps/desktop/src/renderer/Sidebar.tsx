import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { Check, ChevronsUpDown, Download, Folder, FolderPlus, LoaderCircle, Plus, Settings, SquarePen } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { memo, useCallback, useMemo, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import type { AppState, CloudState, NewProjectKind, Project } from "../shared/types";
import { api } from "./api";
import type { Scope } from "./Kanban";
import { NameInput } from "./NameInput";
import { useNewProjectAsked } from "./newProject";
import { usePopupBounds } from "./popups";
import { useAppUpdate, useSuggestions } from "./queries";
import { AnchoredMenu, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";

interface SidebarActions {
  openKanban: (projectId: string | null) => void;
  removeProject: (projectId: string) => void;
  reorder: (projectIds: string[]) => void;
  openSettings: () => void;
  switchTeam: (teamId: string) => void;
  openShare: () => void;
  newTask: () => void;
  createProject: (name: string, how: NewProjectKind) => void;
  addExistingProject: (path?: string) => void;
  openPendingProject: (key: string) => void;
  openProjectSettings: (projectId: string) => void;
  renameProject: (projectId: string, name: string) => void;
  openAll: () => void;
}

interface SidebarProps {
  state: AppState;
  shown: Scope | null;
  pending: { key: string; name: string }[];
  pendingShown: string | null;
  actions: SidebarActions;
}

// The same objects each time: dnd-kit's sensors are made from them, and new ones would draw every row again. A few pixels'
// move before a row drags keeps plain clicks.
const DRAG = { activationConstraint: { distance: 5 } };
const VERTICAL = [restrictToVerticalAxis];

export const Sidebar = memo(function Sidebar({ state, shown, pending, pendingShown, actions }: SidebarProps) {
  const [naming, setNaming] = useState<NewProjectKind | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  // The task box's New project (on every project's board) opens this menu, as the + does.
  useNewProjectAsked(useCallback(() => setNewOpen(true), []));
  /** Existing GitHub Repo chosen: New project lists the repositories suggested instead, until it closes. */
  const [picking, setPicking] = useState(false);
  const [renaming, setRenaming] = useState<string | null>(null);
  const suggestions = useSuggestions();
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const projectIds = useMemo(() => state.projects.map((p) => p.id), [state.projects]);
  const freeform = useMemo(() => state.threads.some((t) => t.projectId === null && !t.archivedAt), [state.threads]);

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const from = projectIds.indexOf(String(active.id));
    const to = over ? projectIds.indexOf(String(over.id)) : -1;
    if (from >= 0 && to >= 0 && from !== to) actions.reorder(arrayMove(projectIds, from, to));
  };
  // With no repositories suggested (those worked in with other agents), Existing GitHub Repo is the folder picker at once.
  const picked = suggestions.length > 0;
  const newMenu: MenuEntry[] = picking
    ? [
        ...suggestions.map((s): MenuEntry => ({ label: s.label, icon: <Folder size={14} />, run: () => actions.addExistingProject(s.path) })),
        "separator",
        { label: "Choose folder…", icon: <FolderPlus size={14} />, run: () => actions.addExistingProject() },
      ]
    : [
        { label: "Existing GitHub Repo", key: "e", keep: picked, run: () => (picked ? setPicking(true) : actions.addExistingProject()) },
        { label: "New GitHub Repo", key: "n", run: () => setNaming("github") },
        { label: "Local", key: "l", run: () => setNaming("local") },
      ];
  const onNewOpen = (open: boolean) => {
    if (!open) setPicking(false);
  };

  return (
    <nav className="sidebar">
      <div className="titlebar" />
      <div className="sidebar-top">
        <TeamSwitcher cloud={state.cloud} onSwitch={actions.switchTeam} onShare={actions.openShare} />
        <Row icon={<SquarePen size={14} />} label="New task" end={<span className="row-keys">⌘N</span>} onClick={actions.newTask} />
      </div>
      <div className="sidebar-head">
        <Tip label="Every project’s tasks">
          <button type="button" className="sidebar-head-label" aria-pressed={shown?.kind === "all"} onClick={actions.openAll}>
            Projects
          </button>
        </Tip>
        <AnchoredMenu
          entries={newMenu}
          open={newOpen}
          onOpenChange={(open) => {
            setNewOpen(open);
            onNewOpen(open);
          }}
        >
          <button type="button" className="icon-button small" aria-label="New project">
            <Plus size={14} />
          </button>
        </AnchoredMenu>
      </div>
      <DndContext sensors={sensors} collisionDetection={closestCenter} modifiers={VERTICAL} onDragEnd={onDragEnd}>
        {/* A row's own menu wins over this one: the innermost does. */}
        <RightClickMenu entries={[{ label: "New project", submenu: newMenu }]} onOpenChange={onNewOpen}>
          <div className="tree" onDoubleClick={(e) => e.target === e.currentTarget && setNewOpen(true)}>
            <div className="tree-projects">
              <SortableContext items={projectIds} strategy={verticalListSortingStrategy}>
                {state.projects.map((project) => (
                  <ProjectRow
                    key={project.id}
                    project={project}
                    selected={shown?.kind === "project" && shown.project.id === project.id}
                    renaming={renaming === project.id}
                    setRenaming={setRenaming}
                    actions={actions}
                  />
                ))}
              </SortableContext>
              {freeform && (
                <div className="group">
                  <Row label="No project" selected={shown?.kind === "none"} onClick={() => actions.openKanban(null)} />
                </div>
              )}
              {pending.map((p) => (
                <div key={p.key} className="group">
                  <Row label={p.name} selected={pendingShown === p.key} onClick={() => actions.openPendingProject(p.key)} />
                </div>
              ))}
              {naming && (
                <div className="group">
                  <RenameRow>
                    <NameInput
                      className="row-input"
                      label="Name"
                      placeholder="Project name"
                      value=""
                      onDone={(name) => {
                        setNaming(null);
                        if (name) actions.createProject(name, naming);
                      }}
                    />
                  </RenameRow>
                </div>
              )}
            </div>
          </div>
        </RightClickMenu>
      </DndContext>
      <div className="sidebar-bottom">
        <UpdateButton />
        <Row icon={<Settings size={14} />} label="Settings" onClick={actions.openSettings} />
      </div>
    </nav>
  );
});

interface ProjectRowProps {
  project: Project;
  selected: boolean;
  renaming: boolean;
  setRenaming: (id: string | null) => void;
  actions: SidebarActions;
}

const ProjectRow = memo(function ProjectRow({ project, selected, renaming, setRenaming, actions }: ProjectRowProps) {
  const sortable = useSortable({ id: project.id });
  const menu: MenuEntry[] = [
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "Settings…", key: "s", run: () => actions.openProjectSettings(project.id) },
    "separator",
    { label: "Remove…", run: () => actions.removeProject(project.id) },
  ];
  const onRenamed = (name: string | null) => {
    setRenaming(null);
    if (name) actions.renameProject(project.id, name);
  };
  return (
    <div
      ref={sortable.setNodeRef}
      style={{ transform: CSS.Translate.toString(sortable.transform), transition: sortable.transition }}
      className={clsx("group", sortable.isDragging && "dragging")}
    >
      <RightClickMenu entries={menu}>
        {renaming ? (
          <RenameRow>
            <NameInput className="row-input" label="Name" value={project.name} onDone={onRenamed} />
          </RenameRow>
        ) : (
          <Row
            label={project.name}
            selected={selected}
            dragProps={{ ...sortable.attributes, ...sortable.listeners }}
            onClick={() => actions.openKanban(project.id)}
            onDoubleClick={() => setRenaming(project.id)}
            buttons={<MoreMenu entries={menu} />}
          />
        )}
      </RightClickMenu>
    </div>
  );
});

/** A Radix trigger's props (`asChild`) go on the row's box. */
type RowProps = {
  icon?: ReactNode;
  label: string;
  selected?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  /** dnd-kit's listeners and attributes. */
  dragProps?: object;
  /** At the right end, left of the hover buttons. */
  end?: ReactNode;
  /** Shown on hover, in a box that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
} & Omit<ComponentProps<"div">, "onClick" | "onDoubleClick">;

// Anywhere on the row is a click on it but its buttons, and its ⋯ menu's entries, whose clicks React passes up to it.
const onRow = (e: MouseEvent<HTMLElement>, skip: string) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest(skip);

function Row({ icon, label, selected = false, onClick, onDoubleClick, dragProps, end, buttons, ...trigger }: RowProps) {
  return (
    <div
      {...trigger}
      className={clsx("row", selected && "selected")}
      onClick={(e) => onRow(e, "button") && onClick?.()}
      onDoubleClick={(e) => onRow(e, ".row-buttons") && onDoubleClick?.()}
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

function RenameRow({ children, ...trigger }: ComponentProps<"div">) {
  return (
    <div {...trigger} className="row">
      <span className="row-edit">{children}</span>
    </div>
  );
}

/** A newer version, found: it's put in once it's downloaded. */
function UpdateButton() {
  const update = useAppUpdate();
  const [updating, setUpdating] = useState(false);
  if (!update) return null;
  const label = `Update to ${update.version}`;
  const install = () => {
    if (updating) return;
    setUpdating(true);
    void api.installUpdate().catch(() => setUpdating(false));
  };
  return (
    <Tip label={label}>
      <button type="button" className="update-button" aria-label={label} onClick={install}>
        {updating ? <LoaderCircle size={12} className="spin" /> : <Download size={12} strokeWidth={2.5} />}
      </button>
    </Tip>
  );
}

function TeamSwitcher({ cloud, onSwitch, onShare }: { cloud: CloudState; onSwitch: (teamId: string) => void; onShare: () => void }) {
  const bounds = usePopupBounds();
  const team = cloud.teams.find((o) => o.id === cloud.currentTeam);
  if (!cloud.available || !team) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <div className="team-switcher">
          <Row
            icon={<span className="mark">{team.name.trim().charAt(0).toUpperCase() || "?"}</span>}
            label={team.name}
            end={<ChevronsUpDown size={14} className="team-switcher-chevron" />}
          />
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
