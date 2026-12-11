import { closestCenter, DndContext, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToHorizontalAxis, restrictToParentElement } from "@dnd-kit/modifiers";
import { horizontalListSortingStrategy, SortableContext, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { ReactNode } from "react";

/** A few pixels' move before a tab drags, so a click still picks it. The same object each time: dnd-kit's sensors are made from it. */
const DRAG = { activationConstraint: { distance: 5 } };
/** Along the row, and not out of it. */
const ALONG = [restrictToHorizontalAxis, restrictToParentElement];

/**
 * The click a drag ends in, on the tab it let go of (or its ×), isn't one: it's taken before it gets
 * there. It comes as the drag ends, if at all, so what's left of this goes once that's done.
 */
function dropClick() {
  const drop = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", drop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", drop, { capture: true }));
}

/** A row of tabs, `ids` in its order, each of which can be dragged to another place in it: `onMove` puts the one dragged where the one it's over is. */
export function SortableTabs({ ids, onMove, children }: { ids: string[]; onMove: (from: string, to: string) => void; children: ReactNode }) {
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={ALONG}
      onDragEnd={({ active, over }: DragEndEvent) => {
        dropClick();
        if (over && active.id !== over.id) onMove(String(active.id), String(over.id));
      }}
      onDragCancel={dropClick}
    >
      <SortableContext items={ids} strategy={horizontalListSortingStrategy}>
        {children}
      </SortableContext>
    </DndContext>
  );
}

/** A tab in `SortableTabs`, by its ID: its element's ref, style and pointer handlers. Not dnd-kit's attributes: the tab's role is its own. */
export function useSortableTab(id: string) {
  const { setNodeRef, transform, transition, listeners, isDragging } = useSortable({ id });
  return {
    ref: setNodeRef,
    style: { transform: CSS.Translate.toString(transform), transition },
    listeners,
    dragging: isDragging,
  };
}
