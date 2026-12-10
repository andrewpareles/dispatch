import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { Blocks, Check, ChevronsUpDown, Download, Folder, FolderPlus, LoaderCircle, Settings, Users } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { createContext, memo, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { AppState, CloudState, NewProjectKind, Project, SortableKind, Thread, UserRequest } from "../shared/types";
import { usePopupBounds } from "./popups";
import { rollUp, waitingIn, type Waiting } from "./activity";
import { api } from "./api";
import { ActivityDot } from "./Indicators";
import { NameInput } from "./NameInput";
import { useAppUpdate, useSuggestions } from "./queries";
import { AnchoredMenu, MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";

export interface SidebarActions {
  /** A project's Kanban (null: freeform, the chats in no project), its input box to start a task. */
  openKanban(projectId: string | null): void;
  /** Takes the project out of the app; nothing on disk changes. */
  removeProject(projectId: string): void;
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
  /** A project of a folder there is (a repository's, or a plain folder): `path`'s, else one picked in the system's folder picker. */
  addExistingProject(path?: string): void;
  /** A project still being made: its Kanban, quiet until it's there. */
  openPendingProject(key: string): void;
  openProjectSettings(projectId: string): void;
  renameProject(projectId: string, name: string): void;
}

interface SidebarProps {
  state: AppState;
  /** The project what's shown is in (its Kanban, a task's page, a PR reviewer's): its id; null, freeform; undefined, none (Plugins). */
  shownProject: string | null | undefined;
  /** The app's chat that's shown, if one is: it's seen, so not unread. */
  openThreadId: string | null;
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
  /** The project whose name is being typed in place, its id. */
  renaming: string | null;
  setRenaming(id: string | null): void;
}
const TreeContext = createContext<Tree>(null!);

/**
 * A small movement threshold keeps plain clicks working on draggable rows. The same object each
 * time, as dnd-kit's sensors are made from it: a new one would draw every row again.
 */
const DRAG = { activationConstraint: { distance: 5 } };
const VERTICAL = [restrictToVerticalAxis];
const noThreads: Thread[] = [];

/**
 * The sidebar (docs/design.md, The sidebar's projects): the org picked, New project and Plugins; then the projects, a row
 * each, which open their Kanbans, and freeform while there are chats in no project; Settings at the bottom.
 */
export const Sidebar = memo(function Sidebar({ state, shownProject, openThreadId, pluginsShown, pending, pendingShown, actions }: SidebarProps) {
  /** A new project's name is being typed, where it will show (under the projects), and how it'll be made. */
  const [naming, setNaming] = useState<NewProjectKind | null>(null);
  /** New project's menu is open: from its row, right-clicking under the projects, or double-clicking there. */
  const [newOpen, setNewOpen] = useState(false);
  /** Existing GitHub Repo was chosen in it: it lists the repositories to pick from instead, until it closes. */
  const [picking, setPicking] = useState(false);
  const suggestions = useSuggestions();
  const [renaming, setRenaming] = useState<string | null>(null);

  const tree = useMemo(() => ({ actions, renaming, setRenaming }), [actions, renaming]);
  const replying = useMemo(() => new Set(state.replying), [state.replying]);
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const projectIds = useMemo(() => state.projects.map((p) => p.id), [state.projects]);
  // Each project's open chats (no project's under null), the same array while they're the same chats: a project none of
  // whose chats changed doesn't draw again.
  const byProject = useRef(new Map<string | null, Thread[]>());
  const threadsOf = useMemo(() => {
    const next = new Map<string | null, Thread[]>();
    for (const t of state.threads) {
      if (t.archivedAt) continue;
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
  const loose = threadsOf.get(null) ?? noThreads;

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
        {/* The org picked, then New project (its menu; a new one's name typed in a row under the projects), then Plugins. */}
        <div className="sidebar-top">
          <OrgSwitcher cloud={state.cloud} onSwitch={actions.switchOrg} onShare={actions.openShare} />
          <AnchoredMenu
            entries={shownNew}
            open={newOpen}
            onOpenChange={(open) => {
              setNewOpen(open);
              newClosed(open);
            }}
          >
            <Row icon={<FolderPlus size={14} />} label="New project" />
          </AnchoredMenu>
          <Row icon={<Blocks size={14} />} label="Plugins" selected={pluginsShown} onClick={actions.openPlugins} />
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
                    <ProjectRow
                      key={project.id}
                      project={project}
                      threads={threadsOf.get(project.id) ?? noThreads}
                      selected={shownProject === project.id}
                      // The chat shown is in the project shown: the others don't draw again for it.
                      openThreadId={shownProject === project.id ? openThreadId : null}
                      replying={replying}
                      requests={state.requests}
                    />
                  ))}
                </SortableContext>
                {/* Projects being made: each a row, as a project's, at once (its page quiet until it's there), no spinner. */}
                {pending.map((p) => (
                  <div key={p.key} className="group">
                    <Row icon={<span className="row-dot" />} label={p.name} selected={pendingShown === p.key} onClick={() => actions.openPendingProject(p.key)} />
                  </div>
                ))}
                {naming && (
                  <div className="group">
                    <Row
                      icon={<span className="row-dot" />}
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
                {/* Chats in no project (from before every chat was a project's): a row as a project's, which opens their Kanban. */}
                {loose.length > 0 && (
                  <div className="group">
                    <Row
                      icon={<StateDot threads={loose} openThreadId={shownProject === null ? openThreadId : null} replying={replying} requests={state.requests} />}
                      label="freeform"
                      selected={shownProject === null}
                      onClick={() => actions.openKanban(null)}
                    />
                  </div>
                )}
              </div>
            </div>
          </RightClickMenu>
        </DndContext>
        {/* While a newer version's ready, the update button; then Settings. */}
        <div className="sidebar-bottom">
          <UpdateButton />
          <Row icon={<Settings size={14} />} label="Settings" onClick={actions.openSettings} />
        </div>
      </nav>
    </TreeContext.Provider>
  );
});

interface ProjectRowProps {
  project: Project;
  /** Its open chats. */
  threads: Thread[];
  /** What's shown is in it: its Kanban, or one of its tasks' pages. */
  selected: boolean;
  openThreadId: string | null;
  /** Chats with a reply in progress. */
  replying: ReadonlySet<string>;
  /** Tool calls waiting for the user. */
  requests: UserRequest[];
}

/** A project's row: its chats' state where its icon would be, its name; clicked, its Kanban; dragged, it moves among the others. */
const ProjectRow = memo(function ProjectRow({ project, threads, selected, openThreadId, replying, requests }: ProjectRowProps) {
  const { actions, renaming, setRenaming } = useContext(TreeContext);
  const sortable = useSortable({ id: project.id });
  // Everything that can be done to it, from right-clicking it or its ⋯ (clicked, it opens its Kanban).
  const menu: MenuEntry[] = [
    { label: "Rename", key: "r", run: () => setRenaming(project.id) },
    { label: "View in Settings", key: "s", run: () => actions.openProjectSettings(project.id) },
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
        icon={<StateDot threads={threads} openThreadId={openThreadId} replying={replying} requests={requests} />}
        label={project.name}
        selected={selected}
        dragProps={{ ...sortable.attributes, ...sortable.listeners }}
        onClick={() => actions.openKanban(project.id)}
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

/**
 * A place's chats' state, in its row's icon's place: waiting on the user (its tip says for what), a reply in progress, or
 * unread; else nothing, its place kept, so the names line up.
 */
function StateDot({ threads, openThreadId, replying, requests }: Omit<ProjectRowProps, "project" | "selected">) {
  const activity = useMemo(() => rollUp(threads, replying, openThreadId, requests), [threads, replying, openThreadId, requests]);
  const waiting = useMemo(() => waitingIn(threads, requests), [threads, requests]);
  return <span className="row-dot">{activity && <ActivityDot {...activity} tip={activity.activity === "waiting" ? waitingTip(waiting) : undefined} />}</span>;
}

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

interface RowProps {
  icon?: ReactNode;
  label: string;
  selected?: boolean;
  onClick?(): void;
  /** Drag listeners and attributes from dnd-kit. */
  dragProps?: object;
  /** Always shown at the right end, just left of the hover buttons. */
  end?: ReactNode;
  /** Shown on hover, in a box at the right edge that keeps its space while hidden, so nothing moves. */
  buttons?: ReactNode;
  /** The right-click menu. */
  menu?: MenuEntry[];
  /** Its name, typed in place of its label. */
  rename?: { value: string; placeholder?: string; onDone(next: string | null): void };
}

function Row({ menu, ...props }: RowProps) {
  return menu ? <RightClickMenu entries={menu}>{rowContent(props)}</RightClickMenu> : rowContent(props);
}

function rowContent({ icon, label, selected, onClick, dragProps, end, buttons, rename }: RowProps) {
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
 * A newer version of the app, found: a small round button over Settings' row, at its left, that puts it in, once it's
 * downloaded (a spinner till then), and opens the app again as it.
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
 * The org picked (docs/design.md, The org switcher): a row with its name over Plugins, which opens a menu of the account's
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
