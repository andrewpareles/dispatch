import type { Priority } from "../shared/types";

export const PRIORITY_LABEL: Record<Priority, string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

/**
 * As lucide draws its arrows: urgent two up (red), high one (orange), medium =, low one down; none, a faint dash. Arrows with
 * shafts, so low's isn't taken for a group's caret over it.
 */
const LINES: Record<Priority | "none", string> = {
  urgent: "M8 19V5M5 8l3-3 3 3M16 19V5M13 8l3-3 3 3",
  high: "M12 19V5M5 12l7-7 7 7",
  medium: "M5 9h14M5 15h14",
  low: "M12 5v14M19 12l-7 7-7-7",
  none: "M8 12h8",
};

export function PriorityIcon({ priority }: { priority: Priority | undefined }) {
  return (
    <svg
      className="priority-icon"
      data-priority={priority ?? "none"}
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d={LINES[priority ?? "none"]} />
    </svg>
  );
}
