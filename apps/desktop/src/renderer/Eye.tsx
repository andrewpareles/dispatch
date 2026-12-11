import { Laptop, Users } from "lucide-react";
import type { Visibility } from "../shared/types";
import { Tip } from "./Tip";

/** Where the Kanban's input box keeps each project's last choice: new tasks start shared until one's made private. */
const LAST = "task-visibility:";

/** The eye a project's new tasks start with: its last, else shared. */
export function lastVisibility(projectId: string): Visibility {
  try {
    return localStorage.getItem(LAST + projectId) === "private" ? "private" : "shared";
  } catch {
    return "shared";
  }
}

export function rememberVisibility(projectId: string, visibility: Visibility): void {
  try {
    localStorage.setItem(LAST + projectId, visibility);
  } catch {
    // Not remembered, then: shared next time.
  }
}

/**
 * Where a task goes (docs/design.md, Place), in the input box left of Send: the org's icon (as the org switcher's), shared
 * with the org; a laptop, kept on this Mac.
 */
export function EyeToggle({ visibility, onChange }: { visibility: Visibility; onChange(visibility: Visibility): void }) {
  const shared = visibility === "shared";
  const label = shared ? "Shared with your org" : "Only on this Mac";
  return (
    <Tip label={label}>
      <button type="button" className="icon-button composer-eye" aria-label={label} aria-pressed={shared} onClick={() => onChange(shared ? "private" : "shared")}>
        {shared ? <Users size={16} /> : <Laptop size={16} />}
      </button>
    </Tip>
  );
}
