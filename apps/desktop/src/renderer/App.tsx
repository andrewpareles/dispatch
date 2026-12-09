import clsx from "clsx";
import { Plus, Settings as SettingsIcon } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";
import { chatsOf, statusOf, type Board, type Live, type Project, type Task } from "../shared/model";
import { useAccounts } from "./useAccounts";
import { AppSettings } from "./AppSettings";
import { BoardView } from "./Board";
import { call, errorText, on, useBoard, useLive, useProjects } from "./api";
import type { TaskActions } from "./menus";
import { ProjectSettings } from "./ProjectSettings";
import { Running } from "./Running";
import { TaskView } from "./TaskView";
import { MEDIUM, RightClick, useConfirm, type MenuEntry } from "./ui";

/** What's open over the board: a task, or a dialog. */
type Over = { kind: "task"; taskId: string } | { kind: "project" } | { kind: "app" } | null;

/** The app: projects down the side, the one shown's board, a task over it. */
export function App(): ReactElement {
  const [version, setVersion] = useState(0);
  const projects = useProjects(version);
  const live = useLive();
  const confirm = useConfirm();
  const report = (cause: unknown) => void confirm({ title: "That didn't work", detail: errorText(cause), action: "OK", alone: true });
  const accounts = useAccounts(report);
  const [picked, setPicked] = useState<string | null>(null);
  const [over, setOver] = useState<Over>(null);
  const project = projects.find((p) => p.id === picked) ?? projects.at(0);
  const board = useBoard(project?.id ?? null);
  const changed = () => setVersion((v) => v + 1);
  const remove = async (doomed: Task) => {
    const detail = "The task and all its agents, chats, worktrees, branches and spec will be deleted.";
    if (!(await confirm({ title: `Delete “${doomed.title}”?`, detail, action: "Delete" }))) return;
    setOver(null);
    await call("deleteTask", doomed.id).catch(report);
  };
  const actions: TaskActions = { open: (taskId) => setOver({ kind: "task", taskId }), remove: (t) => void remove(t), report };
  const pick = (id: string) => {
    setPicked(id);
    setOver(null);
  };
  const settingsOf = (p: Project) => () => {
    pick(p.id);
    setOver({ kind: "project" });
  };
  const projectMenu = (p: Project) => menuOf(p, { settings: settingsOf(p), changed, report });
  useAppEvents({ openSettings: () => setOver({ kind: "app" }), openChat: (chatId) => setOver(taskOf(board, chatId)) });
  const added = (made: Project | null) => {
    changed();
    if (made) setPicked(made.id);
  };
  const addProject = () => void call("addProject", null).then(added, report);
  return (
    <>
      <div className="app">
        <Sidebar projects={projects} head={accounts.menu} selected={project?.id} live={live} actions={{ pick, add: addProject, menu: projectMenu, settings: () => setOver({ kind: "app" }) }} />
        <main className="main">{project ? <BoardView project={project} board={board} live={live} actions={{ ...actions, projectMenu: projectMenu(project), rename: (name) => void call("renameProject", project.id, name).then(changed, report) }} /> : <Welcome add={addProject} />}</main>
      </div>
      {project && board && <Layers over={over} project={project} board={board} live={live} actions={{ ...actions, close: () => setOver(null) }} />}
      {over?.kind === "app" && <AppSettings onClose={() => setOver(null)} />}
      {accounts.dialogs}
      <Running live={live} tucked={over !== null} onOpen={(taskId) => taskId && setOver({ kind: "task", taskId })} />
    </>
  );
}

function Welcome({ add }: { add: () => void }): ReactElement {
  return (
    <div className="welcome">
      <button type="button" className="button primary" onClick={add}>
        <Plus size={MEDIUM} /> Add a project
      </button>
    </div>
  );
}

const taskOf = (board: Board | undefined, chatId: string): Over => {
  const task = board?.tasks.find((t) => chatsOf(t).includes(chatId));
  return task ? { kind: "task", taskId: task.id } : null;
};

/** A project's menu: its settings, and taking it off the sidebar. */
function menuOf(project: Project, then: { settings: () => void; changed: () => void; report: (cause: unknown) => void }): MenuEntry[] {
  return [
    { label: "Settings…", run: then.settings },
    { label: "Remove from Dispatch", danger: true, run: () => void call("removeProject", project.id).then(then.changed, then.report) },
  ];
}

/** Settings from the menu (⌘,), and a notification's chat, clicked. */
function useAppEvents(handlers: { openSettings: () => void; openChat: (chatId: string) => void }): void {
  const { openSettings, openChat } = handlers;
  useEffect(() => {
    const offs = [on("openSettings", openSettings), on("openChat", openChat)];
    return () => {
      for (const off of offs) off();
    };
  }, [openSettings, openChat]);
}

/** A task over the board, or the project's settings. */
function Layers({ over, project, board, live, actions }: { over: Over; project: Project; board: Board; live: Live; actions: TaskActions & { close: () => void } }): ReactElement | null {
  const task = over?.kind === "task" ? board.tasks.find((t) => t.id === over.taskId) : undefined;
  if (task) return <TaskView key={task.id} task={task} board={board} live={live} actions={actions} />;
  if (over?.kind === "project") return <ProjectSettings project={project} board={board} actions={{ close: actions.close, report: actions.report }} />;
  return null;
}

interface SidebarActions {
  pick: (id: string) => void;
  add: () => void;
  menu: (project: Project) => MenuEntry[];
  settings: () => void;
}

/** Down the side: the account shown (`head`, where this build has accounts), its projects, the app's settings. */
function Sidebar({ projects, head, selected, live, actions }: { projects: Project[]; head: ReactElement | null; selected: string | undefined; live: Live; actions: SidebarActions }): ReactElement {
  return (
    <nav className="sidebar">
      {head}
      <div className="sidebar-head">
        <span>Projects</span>
        {projects.length > 0 && (
          <button type="button" className="icon-button" aria-label="Add a project" onClick={actions.add}>
            <Plus size={MEDIUM} />
          </button>
        )}
      </div>
      {projects.map((p) => (
        <ProjectRow key={p.id} project={p} live={live} selected={p.id === selected} actions={{ pick: () => actions.pick(p.id), menu: actions.menu(p) }} />
      ))}
      <span className="grow" />
      <button type="button" className="sidebar-row" onClick={actions.settings}>
        <SettingsIcon size={MEDIUM} /> Settings
      </button>
    </nav>
  );
}

function ProjectRow({ project, live, selected, actions }: { project: Project; live: Live; selected: boolean; actions: { pick: () => void; menu: MenuEntry[] } }): ReactElement {
  const board = useBoard(project.id);
  const needsYou = (board?.tasks ?? []).filter((t) => statusOf(t, live).status === "needs-you").length;
  return (
    <RightClick items={actions.menu}>
      <button type="button" className={clsx("sidebar-row", selected && "selected")} onClick={actions.pick}>
        <span className="mark">{project.name.charAt(0).toUpperCase()}</span>
        <span className="grow">{project.name}</span>
        {needsYou > 0 && <span className="needs-you">{needsYou}</span>}
      </button>
    </RightClick>
  );
}
