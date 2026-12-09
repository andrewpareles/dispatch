import clsx from "clsx";
import { ChevronRight, Ellipsis, LoaderCircle } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { TaskPatch } from "../shared/ipc";
import { IMPORTANCE, IMPORTANCES, STATUSES, statusOf, type Board, type Importance, type Live, type Project, type Status, type Task } from "../shared/model";
import { call, since, useNow } from "./api";
import { taskMenu, type TaskActions } from "./menus";
import { RouterBox } from "./RouterBox";
import { Avatar, ImportanceIcon, MEDIUM, Menu, RightClick, SMALL, StatusIcon, theirsOf, TitleInput, type MenuEntry } from "./ui";

/** Times on the board count by the minute: it's drawn again every 30 seconds. */
const NOW_MS = 30_000;

/** A task's row: where it is on the board, and whose it is if it isn't the person's own (only they change it). */
type Row = { task: Task; theirs: string | null } & ReturnType<typeof statusOf>;

/** A project's board: its tasks, grouped by where each is, a row each; and at the bottom, the box for what to do next (⌘L). */
export function BoardView({ project, board, live, actions }: { project: Project; board: Board | undefined; live: Live; actions: TaskActions & { projectMenu: MenuEntry[]; rename: (name: string) => void } }): ReactElement {
  const [routing, setRouting] = useState<string[]>([]);
  const rows = board ? board.tasks.map((task) => ({ task, theirs: theirsOf(task, board), ...statusOf(task, live) })) : [];
  return (
    <div className="board">
      <div className="board-scroll">
        <header className="board-head">
          <TitleInput value={project.name} onDone={actions.rename} className="board-title" />
          <Menu
            trigger={
              <button type="button" className="icon-button project-more" aria-label="Project">
                <Ellipsis size={MEDIUM} />
              </button>
            }
            items={actions.projectMenu}
          />
        </header>
        {!project.path && (
          <div className="locate">
            <span className="grow">Not on this Mac</span>
            <button type="button" className="button" onClick={() => void call("locateProject", project.id).catch(actions.report)}>
              Locate…
            </button>
          </div>
        )}
        <TaskTable rows={rows} routing={routing} people={board?.people ?? []} actions={actions} />
        {board && !rows.length && !routing.length && <p className="empty faint">No tasks yet.</p>}
      </div>
      <RouterBox projectId={project.id} onRouting={setRouting} />
    </div>
  );
}

function TaskTable({ rows, routing, people, actions }: { rows: Row[]; routing: string[]; people: string[]; actions: TaskActions }): ReactElement {
  const now = useNow(NOW_MS);
  const [closed, setClosed] = useState<ReadonlySet<Status>>(new Set(["done"]));
  const toggle = (status: Status) => setClosed((was) => new Set(was.has(status) ? [...was].filter((s) => s !== status) : [...was, status]));
  return (
    <div className="task-table">
      {routing.map((text, i) => (
        <div key={i} className="task-row routing">
          <LoaderCircle size={MEDIUM} className="spin" />
          <span className="task-name faint">{text.split("\n")[0]}</span>
        </div>
      ))}
      {STATUSES.map(({ status, label }) => {
        const group = rows.filter((r) => r.status === status).sort((a, b) => a.task.importance - b.task.importance || b.task.updatedAt - a.task.updatedAt);
        if (!group.length) return null;
        return (
          <section key={status} className="task-group" data-status={status}>
            <button type="button" className="group-head" aria-expanded={!closed.has(status)} onClick={() => toggle(status)}>
              <ChevronRight size={SMALL} className={clsx("caret", !closed.has(status) && "open")} />
              <StatusIcon status={status} />
              {label} <span className="faint">{group.length}</span>
            </button>
            {!closed.has(status) && group.map((r) => <TaskRow key={r.task.id} row={r} people={people} now={now} actions={actions} />)}
          </section>
        );
      })}
    </div>
  );
}

function TaskRow({ row, people, now, actions }: { row: Row; people: string[]; now: number; actions: TaskActions }): ReactElement {
  const { task, why } = row;
  const update = (patch: TaskPatch) => void call("updateTask", task.id, patch).catch(actions.report);
  // Another person's task: theirs to change, so it has no menu here.
  const items = row.theirs ? [] : taskMenu(task, actions);
  const locked = row.theirs !== null;
  return (
    <RightClick items={items}>
      <div className="task-row" data-status={row.status} data-task={task.id} role="button" tabIndex={0} onClick={(e) => !(e.target as Element).closest("button") && actions.open(task.id)} onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && actions.open(task.id)}>
        <ImportanceMenu value={task.importance} locked={locked} onPick={(importance) => update({ importance })} />
        <span className="task-name">
          <span className="title">{task.title}</span>
          {why && <span className="why">{why}</span>}
          {task.pr.state === "open" && <span className="tag">#{task.pr.number}</span>}
        </span>
        <PersonMenu value={task.person} people={people} locked={locked} onPick={(person) => update({ person })} />
        <span className="faint task-time">{since(task.updatedAt, now)}</span>
        {!locked && (
          <Menu
            trigger={
              <button type="button" className="icon-button row-more" aria-label="Task">
                <Ellipsis size={MEDIUM} />
              </button>
            }
            items={items}
          />
        )}
      </div>
    </RightClick>
  );
}

/** A task's importance, and its menu to change it; `locked` (another person's task): just its importance. */
export function ImportanceMenu({ value, locked = false, onPick }: { value: Importance; locked?: boolean; onPick: (value: Importance) => void }): ReactElement {
  const label = `Importance: ${IMPORTANCE[value]}`;
  const trigger = (
    <button type="button" className="icon-button" aria-label={label} disabled={locked}>
      <ImportanceIcon value={value} />
    </button>
  );
  if (locked) return trigger;
  return <Menu tip={label} trigger={trigger} items={IMPORTANCES.map((i) => ({ label: IMPORTANCE[i], checked: i === value, run: () => onPick(i) }))} />;
}

/** A task's person, and its menu to give it to another; `locked` (another person's task): just its person. */
export function PersonMenu({ value, people, locked = false, onPick }: { value: string | null; people: string[]; locked?: boolean; onPick: (value: string | null) => void }): ReactElement {
  const trigger = (
    <button type="button" className={clsx("person", !value && "nobody")} aria-label="Person" disabled={locked}>
      {value ? <Avatar name={value} /> : null}
      <span>{value ?? ""}</span>
    </button>
  );
  if (locked) return trigger;
  return <Menu trigger={trigger} items={[...people.map((p) => ({ label: p, checked: p === value, run: () => onPick(p) })), "separator", { label: "No one", checked: value === null, run: () => onPick(null) }]} />;
}
