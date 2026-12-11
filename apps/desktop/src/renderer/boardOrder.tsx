import { PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { generateNKeysBetween } from "fractional-indexing";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { api } from "./api";
import { useUpdateState } from "./queries";
import { DRAG, dropClick } from "./sortableTabs";
import { showError } from "./ui/ErrorPopups";

/** A board's task as far as its order goes: its key (its chat's id, or a shared task's), when it last changed, its rank. */
export interface Ordered {
  key: string;
  at: number;
  rank: string | null;
}

/** The board's order: those not dragged yet first, newest first (where a new task shows); then the dragged, by rank. */
export function byOrder(a: Ordered, b: Ordered): number {
  if (a.rank === null || b.rank === null) return a.rank === b.rank ? b.at - a.at : a.rank === null ? -1 : 1;
  return a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0;
}

/** Where a drag moves along: its group's list. */
export const ALONG = [restrictToVerticalAxis, restrictToParentElement];

const none: ReadonlySet<string> = new Set();

/**
 * What drags a task's row: its row, which `drag` makes the handle. Not dnd-kit's attributes: the row has its own role, and
 * their aria-disabled, while it's renamed, would disable the name typed in it.
 */
export type Drag = Pick<ReturnType<typeof useSortable>, "listeners" | "setActivatorNodeRef">;

/**
 * A task's row and its subtasks', dragged as one by the task's row. While it's dragged (its copy goes with the pointer, over
 * the board: DragStack), and while it's `moving` (picked with the one dragged), dimmed: it where it'll land, the others where
 * they are, till it's let go.
 */
export function SortableTask({ id, disabled, moving, children }: { id: string; disabled: boolean; moving: boolean; children: (drag: Drag) => ReactNode }) {
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id, disabled });
  return (
    <div ref={setNodeRef} className={clsx("task-drag", (isDragging || moving) && "moving")} style={{ transform: CSS.Translate.toString(transform), transition }}>
      {children({ listeners, setActivatorNodeRef })}
    </div>
  );
}

/** Their new places, here and (shared ones) for the team: shown at once. */
function useSaveRanks() {
  const update = useUpdateState();
  return (ranks: { id: string; rank: string }[]) => {
    const of = new Map(ranks.map((r) => [r.id, r.rank]));
    const ranked = <T extends { id: string }>(item: T): T => {
      const rank = of.get(item.id);
      return rank ? { ...item, rank } : item;
    };
    void update(
      () => api.setTaskRanks(ranks),
      (s) => ({ ...s, threads: s.threads.map(ranked), remoteTasks: s.remoteTasks.map(ranked) }),
    ).catch((err: unknown) => showError("Couldn’t save the order", err));
  };
}

/**
 * A board's tasks dragged into order (docs/design.md, The board), `rows` all of its own (sorted byOrder): one, or those picked
 * with ⌘ (one more, or one less) or ⇧ (all from the last picked) in its group. Esc, or a click on the board, lets them go.
 */
export function useBoardOrder(rows: Ordered[]) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(none);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const save = useSaveRanks();
  useEffect(() => {
    if (selected.size === 0) return;
    const letGo = (e: KeyboardEvent) => e.key === "Escape" && setSelected(none);
    window.addEventListener("keydown", letGo);
    return () => window.removeEventListener("keydown", letGo);
  }, [selected]);

  /** A row clicked with ⌘ or ⇧: picked (true); else nothing's picked any more (and it opens). */
  const pick = (inGroup: Ordered[], key: string, e: MouseEvent): boolean => {
    const keys = inGroup.map((r) => r.key);
    const from = anchor === null ? -1 : keys.indexOf(anchor);
    if (e.metaKey || e.ctrlKey) {
      setSelected((was) => {
        const next = new Set(from === -1 ? [] : was);
        if (!next.delete(key)) next.add(key);
        return next;
      });
      setAnchor(key);
      return true;
    }
    if (e.shiftKey) {
      const to = keys.indexOf(key);
      const start = from === -1 ? to : from;
      setSelected(new Set(keys.slice(Math.min(start, to), Math.max(start, to) + 1)));
      if (from === -1) setAnchor(key);
      return true;
    }
    setSelected(none);
    return false;
  };

  /**
   * `moving` dropped where they are in `order` (their group's, as it now goes): ranked between the rows either side of them.
   * With some on the board not dragged yet (or two the same), the whole board's ranked, as it'll show.
   */
  const reorder = (order: string[], moving: string[]) => {
    const ranks = new Map(rows.map((r) => [r.key, r.rank]));
    const at = order.indexOf(moving[0] ?? "");
    const before = ranks.get(order[at - 1] ?? "") ?? null;
    const after = ranks.get(order[at + moving.length] ?? "") ?? null;
    const ranked = (ids: string[], keys: string[]) => keys.flatMap((rank, i) => (ids[i] ? [{ id: ids[i], rank }] : []));
    try {
      if (rows.some((r) => r.rank === null)) throw new Error("Some aren't ranked yet.");
      save(ranked(moving, generateNKeysBetween(before, after, moving.length)));
    } catch {
      const queue = [...order];
      const all = rows.map((r) => (order.includes(r.key) ? (queue.shift() ?? r.key) : r.key));
      save(ranked(all, generateNKeysBetween(null, null, all.length)));
    }
  };

  /** A drag let go over another row of its group (`inGroup`, as it shows): it, and those picked with it, go there. */
  const drop =
    (inGroup: Ordered[]) =>
    ({ active, over }: DragEndEvent) => {
      setDragging(null);
      dropClick();
      const key = String(active.id);
      const onto = over ? String(over.id) : null;
      if (!onto || onto === key) return;
      const keys = inGroup.map((r) => r.key);
      const moving = selected.has(key) ? keys.filter((k) => selected.has(k)) : [key];
      if (moving.includes(onto)) return;
      const rest = keys.filter((k) => !moving.includes(k));
      const at = rest.indexOf(onto) + (keys.indexOf(key) < keys.indexOf(onto) ? 1 : 0);
      reorder([...rest.slice(0, at), ...moving, ...rest.slice(at)], moving);
    };

  /** Whether `key` is picked and being moved with the one dragged (not it). */
  const moving = (key: string) => dragging !== null && dragging !== key && selected.has(dragging) && selected.has(key);
  return { sensors, selected, dragging, moving, pick, drop, start: (key: string) => setDragging(key), cancel: () => setDragging(null), letGo: () => setSelected(none) };
}
