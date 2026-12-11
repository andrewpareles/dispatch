import type { Priority } from "../shared/types";

export const PRIORITY_LABEL: Record<Priority, string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

/** A priority as Linear draws it: none, three dashes; low to high, one to three bars of three; urgent, a filled square with "!". */
export function PriorityIcon({ priority }: { priority: Priority | undefined }) {
  const lit = { urgent: 3, high: 3, medium: 2, low: 1 }[priority ?? "low"];
  return (
    <svg className="priority-icon" data-priority={priority ?? "none"} width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      {priority === "urgent" ? (
        <>
          <rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor" />
          <path d="M8 4v5M8 11.5v.5" stroke="var(--bg)" strokeWidth="2" strokeLinecap="round" />
        </>
      ) : priority ? (
        [0, 1, 2].map((i) => <rect key={i} x={1.5 + i * 5} y={10 - i * 3.5} width="3" height={4 + i * 3.5} rx="1" fill="currentColor" opacity={i < lit ? 1 : 0.3} />)
      ) : (
        [0, 1, 2].map((i) => <rect key={i} x={1.5 + i * 5} y="7.25" width="3" height="1.5" rx="0.75" fill="currentColor" opacity={0.5} />)
      )}
    </svg>
  );
}
