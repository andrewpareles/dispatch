import { closestCenter, DndContext, DragOverlay, MeasuringStrategy } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { ALONG, SortableTask, type Drag, type Ordered, type useBoardOrder } from "./boardOrder";
import { Caret } from "./ui/Caret";

/** Where the rows are, measured as they're dragged over too: picked ones fold away as a drag starts, and the rest close up. */
const MEASURE = { droppable: { strategy: MeasuringStrategy.Always } };

interface GroupProps<R extends Ordered> {
  /** Its status (Kanban.tsx, Linear's), and that status's icon. */
  id: string;
  label: string;
  icon: ReactNode;
  rows: R[];
  folded: boolean;
  order: ReturnType<typeof useBoardOrder>;
  renaming: string | null;
  /** A row of it (`drag` its handle). */
  row: (row: R, drag?: Drag) => ReactNode;
  onFold: () => void;
}

/**
 * A group of the board: its heading, a row as its tasks' are (its caret, which folds it, its state's icon, its name and
 * count); its tasks, dragged into order in it.
 */
export function Group<R extends Ordered>({ id, label, icon, rows, folded, order, renaming, row, onFold }: GroupProps<R>) {
  // What's dragged: the task held; it picked, those picked with it too, folded into it (out of the list till it's let go), so
  // only the rest make way as it goes, and they land together, in their order, where it does.
  const held = rows.find((r) => r.key === order.dragging);
  const along = held && order.selected.has(held.key) ? rows.filter((r) => r !== held && order.selected.has(r.key)) : [];
  const shown = along.length > 0 ? rows.filter((r) => !along.includes(r)) : rows;
  return (
    <section className="kanban-group" data-group={id}>
      <button type="button" className="kanban-heading" aria-expanded={!folded} onClick={onFold}>
        <Caret open={!folded} />
        {icon}
        <span className="label">{label}</span>
        <span className="kanban-count">{rows.length}</span>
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
                  {(drag) => row(task, drag)}
                </SortableTask>
              ))}
            </div>
          </SortableContext>
          {/* Over everything (the board's scroll clips nothing of it): it goes with the pointer, what it's over making way. */}
          {createPortal(<DragOverlay dropAnimation={null}>{held && <DragRow task={held} count={1 + along.length} row={row} />}</DragOverlay>, document.body)}
        </DndContext>
      )}
    </section>
  );
}

/**
 * What's dragged, over the board: the task held, as its row is, on a lifted card; picked with
 * others, how many go in all, a Count where its title's in from. Its box is the held task's own, which where they land is
 * measured by; the card hangs from its top.
 */
function DragRow<R extends Ordered>({ task, count, row }: { task: R; count: number; row: (row: R) => ReactNode }) {
  return (
    <div className="drag-stack">
      <div className="drag-stack-card">
        {row(task)}
        {count > 1 && <span className="count drag-count">{count}</span>}
      </div>
    </div>
  );
}
