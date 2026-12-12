import { closestCenter, DndContext, DragOverlay, MeasuringStrategy } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import clsx from "clsx";
import { CircleAlert, CircleCheck, CircleDashed, GitMerge, GitPullRequest, LoaderCircle, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import type { TaskStatus } from "../shared/kanban";
import { ALONG, SortableTask, type Drag, type Ordered, type useBoardOrder } from "./boardOrder";
import { Caret } from "./ui/Caret";

/** Where the rows are, measured as they're dragged over too: picked ones fold away as a drag starts, and the rest close up. */
const MEASURE = { droppable: { strategy: MeasuringStrategy.Always } };

/** Each state's icon (its color is its state's, styles.css). */
const ICON: Record<TaskStatus, LucideIcon> = { needs_you: CircleAlert, working: LoaderCircle, ready: CircleCheck, in_pr: GitPullRequest, unassigned: CircleDashed, done: GitMerge };

interface GroupProps<R extends Ordered> {
  id: TaskStatus;
  label: string;
  rows: R[];
  folded: boolean;
  order: ReturnType<typeof useBoardOrder>;
  renaming: string | null;
  subtasksOf: (row: R) => R[];
  /** A row of it: a task's (`drag` its handle), or one of its subtasks'. */
  row: (row: R, drag?: Drag) => ReactNode;
  onFold: () => void;
}

/**
 * A group of the board: its heading, a row as its tasks' are (its caret, which folds it, its state's icon, its name and
 * count); its tasks, each its subtasks under it, dragged into order in it.
 */
export function Group<R extends Ordered>({ id, label, rows, folded, order, renaming, subtasksOf, row, onFold }: GroupProps<R>) {
  // What's dragged: the task held; it picked, those picked with it too, folded into it (out of the list till it's let go), so
  // only the rest make way as it goes, and they land together, in their order, where it does.
  const held = rows.find((r) => r.key === order.dragging);
  const along = held && order.selected.has(held.key) ? rows.filter((r) => r !== held && order.selected.has(r.key)) : [];
  const shown = along.length > 0 ? rows.filter((r) => !along.includes(r)) : rows;
  return (
    <section className="kanban-group" data-group={id}>
      <button type="button" className="kanban-heading" aria-expanded={!folded} onClick={onFold}>
        <Caret open={!folded} />
        <GroupIcon group={id} className={clsx("kanban-group-icon", id === "working" && "spin")} />
        <span className="label">{label}</span>
        <span className="kanban-count">{rows.reduce((n, r) => n + 1 + subtasksOf(r).length, 0)}</span>
      </button>
      {!folded && (
        <DndContext
          sensors={order.sensors}
          collisionDetection={closestCenter}
          measuring={MEASURE}
          modifiers={ALONG}
          onDragStart={({ active }) => order.start(String(active.id))}
          onDragCancel={order.cancel}
          onDragEnd={order.drop(rows)}
        >
          <SortableContext items={shown.map((r) => r.key)} strategy={verticalListSortingStrategy}>
            <div className="kanban-rows">
              {shown.map((task) => (
                <SortableTask key={task.key} id={task.key} disabled={renaming === task.key}>
                  {(drag) => (
                    <>
                      {row(task, drag)}
                      {subtasksOf(task).map((sub) => row(sub))}
                    </>
                  )}
                </SortableTask>
              ))}
            </div>
          </SortableContext>
          {/* Over everything (the board's scroll clips nothing of it): it goes with the pointer, what it's over making way. */}
          {createPortal(<DragOverlay dropAnimation={null}>{held && <DragRow task={held} count={1 + along.length} row={row} subtasksOf={subtasksOf} />}</DragOverlay>, document.body)}
        </DndContext>
      )}
    </section>
  );
}

/**
 * What's dragged, over the board: the task held, as its row is (its subtasks under it), on a lifted card; picked with
 * others, how many go in all, a Count where its title's in from. Its box is the held task's own, which where they land is
 * measured by; the card hangs from its top.
 */
function DragRow<R extends Ordered>({ task, count, row, subtasksOf }: { task: R; count: number; row: (row: R) => ReactNode; subtasksOf: (row: R) => R[] }) {
  return (
    <div className="drag-stack">
      <div className="drag-stack-card">
        {row(task)}
        {subtasksOf(task).map((sub) => row(sub))}
        {count > 1 && <span className="count drag-count">{count}</span>}
      </div>
    </div>
  );
}

export function GroupIcon({ group, className }: { group: TaskStatus; className: string }) {
  const Icon = ICON[group];
  return <Icon size={14} className={className} data-group={group} />;
}
