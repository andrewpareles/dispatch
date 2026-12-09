import type { Task } from "../shared/model";
import type { MenuEntry } from "./ui";

/** What a task's menu does: the board's and the task's own. */
export interface TaskActions {
  open: (taskId: string) => void;
  remove: (task: Task) => void;
  report: (cause: unknown) => void;
}

/** A task's menu, the same wherever it's opened (its row's ⋯ and right click, its own ⋯): Delete…, and nothing else. */
export function taskMenu(task: Task, actions: TaskActions): MenuEntry[] {
  return [{ label: "Delete…", danger: true, run: () => actions.remove(task) }];
}
