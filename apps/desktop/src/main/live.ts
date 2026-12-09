import { randomUUID } from "node:crypto";
import type { Ai, Answer, Live, Request } from "../shared/model";
import { emit } from "./ipc";

/** What's live across the app, which the window shows as it changes: chats replying or failed, requests waiting on the user, AIs working. */
const replying = new Set<string>();
/** Chats replying on others' Macs: the orgs' members', as their apps say. */
const elsewhere = new Set<string>();
const replyingWatchers = new Set<(chatIds: string[]) => void>();
const failed = new Set<string>();
const requests = new Map<string, { request: Request; resolve(answer: Answer): void }>();
const ais = new Map<string, { ai: Ai; stop: (() => void) | null }>();

export function live(): Live {
  return {
    replying: [...new Set([...replying, ...elsewhere])],
    failed: [...failed],
    requests: [...requests.values()].map((r) => r.request),
    ais: [...ais.values()].map((a) => a.ai).sort((a, b) => a.startedAt - b.startedAt),
  };
}

let timer: ReturnType<typeof setTimeout> | null = null;
const TELL_MS = 150;
const LINE_CHARS = 140;

/** The window hears of a change soon after it, at most every 150 ms: an AI talking changes it many times a second. */
function changed(): void {
  timer ??= setTimeout(() => {
    timer = null;
    emit("live", live());
  }, TELL_MS);
}

export function setReplying(chatId: string, on: boolean): void {
  if (on) replying.add(chatId);
  else replying.delete(chatId);
  changed();
  for (const watcher of replyingWatchers) watcher([...replying]);
}

/** Calls `watcher` with the chats replying here whenever they change; returns what stops it. */
export function watchReplying(watcher: (chatIds: string[]) => void): () => void {
  replyingWatchers.add(watcher);
  return () => replyingWatchers.delete(watcher);
}

/** The chats replying on others' Macs, as they say now. */
export function setElsewhere(chatIds: string[]): void {
  elsewhere.clear();
  for (const id of chatIds) elsewhere.add(id);
  changed();
}

export function setFailed(chatId: string, on: boolean): void {
  if (on) failed.add(chatId);
  else failed.delete(chatId);
  changed();
}

/** Waits for the user's answer to a request; stopped (`signal`), it's skipped. */
export function ask(request: Request, signal: AbortSignal): Promise<Answer> {
  return new Promise((resolve) => {
    const settle = (answer: Answer) => {
      if (!requests.delete(request.id)) return;
      resolve(answer);
      changed();
    };
    if (signal.aborted) return resolve({ kind: "skip" });
    requests.set(request.id, { request, resolve: settle });
    signal.addEventListener("abort", () => settle({ kind: "skip" }), { once: true });
    changed();
  });
}

export function answer(id: string, given: Answer): void {
  requests.get(id)?.resolve(given);
}

/** Every request waiting, as any chat's next tool call would find it: allowed at once, as when the user stops asking. */
export function allowAll(): void {
  for (const waiting of [...requests.values()]) if (waiting.request.kind === "approval") waiting.resolve({ kind: "approval", allow: true });
}

/** An AI working, shown in the window's corner with the last thing it said, until it's done; `stop` stops it from there. */
export function track(ai: Omit<Ai, "id" | "startedAt" | "last">, stop: (() => void) | null = null): { say(text: string): void; done(): void } {
  const id = randomUUID();
  ais.set(id, { ai: { ...ai, id, startedAt: Date.now(), last: "" }, stop });
  changed();
  return {
    say(text) {
      const entry = ais.get(id);
      const line = text.split("\n").map((l) => l.trim()).filter(Boolean).at(-1)?.slice(0, LINE_CHARS) ?? "";
      if (!entry || !line || entry.ai.last === line) return;
      entry.ai.last = line;
      changed();
    },
    done() {
      if (ais.delete(id)) changed();
    },
  };
}

export function stopAi(id: string): void {
  ais.get(id)?.stop?.();
}
