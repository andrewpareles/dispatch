import type { Approval, RequestAnswer, UserRequest } from "../shared/types";

const pending = new Map<string, { request: UserRequest; resolve: (answer: RequestAnswer) => void }>();

/** Tool calls waiting for the user: to allow them, to answer questions, or for a secret. */
export function pendingRequests(): UserRequest[] {
  return [...pending.values()].map((p) => p.request);
}

/**
 * Waits for the user's answer. `onChange` runs when the request appears and when it's
 * answered, so the page can show it. Aborting (the reply was stopped) counts as skipping it.
 */
export function ask(request: UserRequest, signal: AbortSignal, onChange: () => void): Promise<RequestAnswer> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(null);
    const settle = (answer: RequestAnswer) => {
      if (!pending.delete(request.id)) return;
      resolve(answer);
      onChange();
    };
    pending.set(request.id, { request, resolve: settle });
    signal.addEventListener("abort", () => settle(null), { once: true });
    onChange();
  });
}

/** Resolves to whether the user allows the tool call; or, offered (`always`), "always": the tool from now on. */
export async function requestApproval(
  approval: Omit<Approval, "kind">,
  signal: AbortSignal,
  onChange: () => void,
): Promise<boolean | "always"> {
  const answer = await ask({ kind: "approval", ...approval }, signal, onChange);
  return answer === "always" ? "always" : answer === true;
}

/** An answer of the kind the request asked for; anything else counts as skipping it. */
export function answerRequest(id: string, answer: unknown): void {
  const waiting = pending.get(id);
  if (!waiting) return;
  const { request } = waiting;
  if (request.kind === "approval") waiting.resolve(answer === true || (answer === "always" && request.always === true) ? answer : false);
  else if (request.kind === "env") {
    const value = (answer as { value?: unknown } | null)?.value;
    waiting.resolve(typeof value === "string" && value !== "" ? { value } : null);
  } else {
    const given = answer !== null && typeof answer === "object" ? (answer as Record<string, unknown>) : null;
    const answers: Record<string, string> = {};
    for (const { question } of request.questions) {
      const text = given?.[question];
      if (typeof text === "string" && text.trim()) answers[question] = text.trim().slice(0, 4000);
    }
    waiting.resolve(given && Object.keys(answers).length > 0 ? answers : null);
  }
}

/** Allows every tool call that's waiting to be allowed, as when the user turns off asking. */
export function allowWaiting(): void {
  for (const { request, resolve } of [...pending.values()]) if (request.kind === "approval") resolve(true);
}
