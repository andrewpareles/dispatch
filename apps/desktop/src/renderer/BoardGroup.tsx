import { closestCenter, DndContext, DragOverlay } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import clsx from "clsx";
import { CircleAlert, CircleCheck, CircleDashed, GitMerge, GitPullRequest, LoaderCircle, type LucideIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { TaskStatus } from "../shared/kanban";
import { ALONG, SortableTask, type Drag, type Ordered, type useBoardOrder } from "./boardOrder";
import { Caret } from "./ui/Caret";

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
  // What's dragged: the task held, then those picked with it (if it's picked), as they go.
  const held = rows.find((r) => r.key === order.dragging);
  const dragged = held ? [held, ...(order.selected.has(held.key) ? rows.filter((r) => r !== held && order.selected.has(r.key)) : [])] : [];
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
          modifiers={ALONG}
          onDragStart={({ active }) => order.start(String(active.id))}
          onDragCancel={order.cancel}
          onDragEnd={order.drop(rows)}
        >
          <SortableContext items={rows.map((r) => r.key)} strategy={verticalListSortingStrategy}>
            <div className="kanban-rows">
              {rows.map((task) => (
                <SortableTask key={task.key} id={task.key} disabled={renaming === task.key} moving={order.moving(task.key)}>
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
          {createPortal(<DragOverlay dropAnimation={null}>{dragged.length > 0 && <DragStack rows={dragged} row={row} subtasksOf={subtasksOf} />}</DragOverlay>, document.body)}
        </DndContext>
      )}
    </section>
  );
}

/**
 * Tasks dragged, over the board: the one held (alone, its subtasks under it), then up to two more picked with it, as their
 * rows are, on one lifted card; "+N more" under them for the rest. Its box is the held one's (what's dragged, where it
 * lands, is measured by it), the card hanging from it.
 */
function DragStack<R extends Ordered>({ rows, row, subtasksOf }: { rows: R[]; row: (row: R) => ReactNode; subtasksOf: (row: R) => R[] }) {
  const more = rows.length - 3;
  return (
    <div className="drag-stack">
      <div className="drag-stack-card">
        {rows.slice(0, 3).map((task) => (
          <Fragment key={task.key}>
            {row(task)}
            {rows.length === 1 && subtasksOf(task).map((sub) => row(sub))}
          </Fragment>
        ))}
        {more > 0 && <div className="drag-stack-more">+{more} more</div>}
      </div>
    </div>
  );
}

export function GroupIcon({ group, className }: { group: TaskStatus; className: string }) {
  const Icon = ICON[group];
  return <Icon size={14} className={className} data-group={group} />;
}
