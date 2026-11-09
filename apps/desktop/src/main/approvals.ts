import type { Approval } from "../shared/types";

const pending = new Map<string, { approval: Approval; resolve(allowed: boolean): void }>();

/** Tool calls waiting for the user to allow or deny them. */
export function pendingApprovals(): Approval[] {
  return [...pending.values()].map((p) => p.approval);
}

/**
 * Waits for the user's answer. `onChange` runs when the request appears and when it's
 * answered, so the page can show it. Aborting (the reply was stopped) counts as a denial.
 */
export function requestApproval(approval: Approval, signal: AbortSignal, onChange: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const settle = (allowed: boolean) => {
      if (!pending.delete(approval.id)) return;
      resolve(allowed);
      onChange();
    };
    pending.set(approval.id, { approval, resolve: settle });
    signal.addEventListener("abort", () => settle(false), { once: true });
    onChange();
  });
}

export function answerApproval(id: string, allowed: boolean): void {
  pending.get(id)?.resolve(allowed);
}

/** Allows every tool call that's waiting, as when the user turns off asking. */
export function allowWaiting(): void {
  for (const { resolve } of [...pending.values()]) resolve(true);
}
