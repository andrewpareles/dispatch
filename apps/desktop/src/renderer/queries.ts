import { hashKey, queryOptions, replaceEqualDeep, useMutation, useQuery, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import { flushSync } from "react-dom";
import type { AgentThread, AiSettings, AppState, AppUpdate, BrowserState, ChatMode, Effort, PendingComment, Suggestion, WorktreeStatus } from "../shared/types";
import { api } from "./api";

export const stateKey = ["state"] as const;

/**
 * Draws again as soon as the query's data changes, with whatever else changes at the same time (in
 * the same click, or the same answer from the main process). The query's own notice comes a task
 * later, so a frame could show the rest without it: a dropped row back in its old place, a renamed
 * row's old name.
 */
function useDrawnWithChanges(queryKey: QueryKey) {
  const client = useQueryClient();
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const hash = hashKey(queryKey);
  useLayoutEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && event.action.type === "success" && event.query.queryHash === hash) draw();
      }),
    [client, hash],
  );
}

export function useAppState(): AppState | undefined {
  useDrawnWithChanges(stateKey);
  return useQuery({ queryKey: stateKey, queryFn: () => api.getState(), structuralSharing: shareState }).data;
}

/**
 * The state as it was where it's the same: its threads by reference (a thread that hasn't changed
 * comes back as the same object, see api.ts), without comparing all their messages; the rest as
 * TanStack Query compares data.
 */
function shareState(old: unknown, next: unknown): unknown {
  if (!old || !next) return next;
  const { threads: oldThreads, ...oldRest } = old as AppState;
  const { threads, ...rest } = next as AppState;
  const sharedRest = replaceEqualDeep(oldRest, rest);
  const sharedThreads = threads.length === oldThreads.length && threads.every((t, i) => t === oldThreads[i]) ? oldThreads : threads;
  return sharedRest === oldRest && sharedThreads === oldThreads ? old : { ...sharedRest, threads: sharedThreads };
}

/** Shared by Settings and the model pickers, so they always agree. */
export const aiSettingsKey = ["ai-settings"] as const;

export function useAiSettings(): AiSettings | undefined {
  useDrawnWithChanges(aiSettingsKey);
  return useQuery({ queryKey: aiSettingsKey, queryFn: api.getAiSettings }).data;
}

/** Makes `model` the default for new chats, showing it right away. */
export function useSetDefaultModel(): (model: string) => void {
  const client = useQueryClient();
  return useCallback(
    (model: string) => {
      client.setQueryData<AiSettings>(aiSettingsKey, (settings) => settings && { ...settings, model });
      api.setModel(model).then(
        (next) => client.setQueryData(aiSettingsKey, next),
        () => void client.invalidateQueries({ queryKey: aiSettingsKey }),
      );
    },
    [client],
  );
}

/** Picks how hard a model thinks, showing it right away. */
export function useSetEffort(): (model: string, effort: Effort) => void {
  const client = useQueryClient();
  return useCallback(
    (model: string, effort: Effort) => {
      client.setQueryData<AiSettings>(aiSettingsKey, (settings) => settings && { ...settings, efforts: { ...settings.efforts, [model]: effort } });
      api.setEffort(model, effort).then(
        (next) => client.setQueryData(aiSettingsKey, next),
        () => void client.invalidateQueries({ queryKey: aiSettingsKey }),
      );
    },
    [client],
  );
}

/** Legacy chats, or specs, switched right away. */
export function useSetChatMode(): (mode: ChatMode) => void {
  const client = useQueryClient();
  return useCallback(
    (mode: ChatMode) => {
      client.setQueryData<AiSettings>(aiSettingsKey, (settings) => settings && { ...settings, mode });
      api.setChatMode(mode).then(
        (next) => client.setQueryData(aiSettingsKey, next),
        () => void client.invalidateQueries({ queryKey: aiSettingsKey }),
      );
    },
    [client],
  );
}

/** Turns asking before commands and file changes off (true) or on, showing it right away. */
export function useSetAutoApprove(): (on: boolean) => void {
  const client = useQueryClient();
  return useCallback(
    (on: boolean) => {
      client.setQueryData<AiSettings>(aiSettingsKey, (settings) => settings && { ...settings, autoApprove: on });
      api.setAutoApprove(on).then(
        (next) => client.setQueryData(aiSettingsKey, next),
        () => void client.invalidateQueries({ queryKey: aiSettingsKey }),
      );
    },
    [client],
  );
}

/**
 * Once the app has changed files in a worktree (a file saved, an agent's tools): its line counts,
 * changes and files are looked at again now, not at their next look.
 */
export function refreshWorktree(client: QueryClient, worktree: string): void {
  const inside = (file: unknown) => typeof file === "string" && file.startsWith(`${worktree}/`);
  void client.invalidateQueries({ queryKey: ["status"], predicate: (query) => worktree in ((query.state.data as object | undefined) ?? {}) });
  void client.invalidateQueries({ queryKey: ["diff", worktree] });
  void client.invalidateQueries({ queryKey: ["commits", worktree] });
  void client.invalidateQueries({ queryKey: ["files", worktree] });
  void client.invalidateQueries({ queryKey: ["tests", worktree] });
  void client.invalidateQueries({ queryKey: ["file"], predicate: (query) => inside(query.queryKey[1]) });
}

/** A file's contents, as the Files tab's editor shows them. */
export const fileQuery = (file: string) => queryOptions({ queryKey: ["file", file], queryFn: () => api.fileContents(file) });

/**
 * Shows a file in the Files tab (`open`) once its contents are in, drawn at once: the editor goes
 * straight to it, with no blank frame while it's read, or while CodeMirror makes its view (in an
 * effect, which a sync render runs before the frame). Its language too: the first file of one
 * would show plain, then colored.
 */
export function openWhenRead(client: QueryClient, file: string, open: () => void): void {
  const language = import("./CodeEditor").then((editor) => editor.loadLanguage(file));
  void Promise.allSettled([client.prefetchQuery(fileQuery(file)), language]).finally(() => flushSync(open));
}

/** Git status of a project's worktrees. */
/** The GitHub account (see SignIn): read before the window first shows; set again once signing in finds it. */
export const accountQuery = queryOptions({ queryKey: ["github-account"], queryFn: () => api.gitHubAccount() });

export const statusQuery = (projectId: string) => queryOptions({ queryKey: ["status", projectId], queryFn: () => api.getStatus(projectId) });

/** Git status of a project's worktrees (none for null), refreshed every few seconds while the window is visible. */
export function useProjectStatus(projectId: string | null): Record<string, WorktreeStatus> | undefined {
  return useQuery({ ...statusQuery(projectId ?? ""), enabled: projectId !== null, staleTime: 0, refetchInterval: 5000, refetchOnWindowFocus: true }).data;
}

/** A newer version of the app, found and downloading, or downloaded (see updates.ts); null with none. */
export function useAppUpdate(): AppUpdate | null {
  const client = useQueryClient();
  useEffect(() => api.onAppUpdate((update) => client.setQueryData(["update"], update)), [client]);
  return useQuery({ queryKey: ["update"], queryFn: () => api.appUpdate() }).data ?? null;
}

const noAgentThreads: AgentThread[] = [];

/** Other coding agents' chats in a project's worktrees, newest first. */
export const agentThreadsQuery = (projectId: string) =>
  queryOptions({ queryKey: ["agent-threads", projectId], queryFn: () => api.getAgentThreads(projectId) });

/** A worktree's instruction files for agents (AGENTS.md, CLAUDE.md), kept once read. */
export const instructionsQuery = (worktree: string) =>
  queryOptions({ queryKey: ["instructions", worktree], queryFn: () => api.instructions(worktree), staleTime: 30_000, gcTime: Infinity });

/**
 * A worktree's test suites and how each went when last run (its Tests tab): looked at again as its
 * agents work in it, and each time they're shown, as they can change outside the app too (a new
 * worktree's folder's, say, or edited by hand).
 */
/** A worktree's tests, kept once read (they're small), so its Tests tab draws them at once, and reads them again then. */
export const testsQuery = (worktree: string) => queryOptions({ queryKey: ["tests", worktree], queryFn: () => api.tests(worktree), staleTime: 0, gcTime: Infinity });

/** Another agent's chat as its files have it, and when it was read from, to tell when it has changed since. */
export const agentThreadQuery = (thread: Pick<AgentThread, "agent" | "id">) =>
  queryOptions({
    queryKey: ["agent-thread", thread.agent, thread.id],
    queryFn: async () => ({ readAt: Date.now(), messages: await api.readAgentThread(thread.agent, thread.id) }),
    staleTime: Infinity,
  });

/** `agentThreadsQuery`, looked for again every few seconds. */
export function useAgentThreads(projectId: string | null): AgentThread[] {
  return (
    useQuery({
      ...agentThreadsQuery(projectId ?? ""),
      enabled: projectId !== null,
      refetchInterval: 10_000,
      refetchOnWindowFocus: true,
    }).data ?? noAgentThreads
  );
}

/** A browser tab's page (none for null): its address and title, kept current by the app's subscription to its changes. */
export function useBrowserState(id: string | null): BrowserState | undefined {
  return useQuery({ queryKey: ["browser", id], queryFn: () => api.browserState(id!), enabled: id !== null, staleTime: Infinity, retry: false }).data;
}

const noComments: PendingComment[] = [];

/** A pull request's comments not submitted yet (by its URL); none for null. */
export function usePendingComments(url: string | null): PendingComment[] {
  return useQuery({ queryKey: ["pending", url], queryFn: () => api.pendingComments(url!), enabled: url !== null }).data ?? noComments;
}

/** Submits the pull request's pending comments as one review, then fetches it again to show them. */
export function useSubmitReview(url: string | null) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api.submitReview(url!),
    onSuccess: (left) => {
      client.setQueryData(["pending", url], left);
      void client.invalidateQueries({ queryKey: ["pr", url] });
    },
  });
}

const noSuggestions: Suggestion[] = [];

export function useSuggestions(): Suggestion[] {
  return useQuery({ queryKey: ["suggestions"], queryFn: api.suggestProjects }).data ?? noSuggestions;
}

/**
 * Shows `optimistic` right away, then whatever state the main process returns, with the
 * optimistic changes still on their way laid over it: a reply to an earlier change can come
 * back after a later one was shown, and mustn't undo it for a moment.
 * On failure the state is refetched, undoing the optimistic change.
 */
export function useUpdateState() {
  const client = useQueryClient();
  const pending = useRef(new Map<number, (state: AppState) => AppState>());
  const count = useRef(0);
  return useCallback(
    async (request: () => Promise<AppState>, optimistic?: (state: AppState) => AppState) => {
      const id = ++count.current;
      // A fetch already on its way has the state from before this change: it's dropped.
      void client.cancelQueries({ queryKey: stateKey }, { revert: false });
      // Shown with whatever else changes at the same time, e.g. the tab shown after one closes.
      if (optimistic) {
        pending.current.set(id, optimistic);
        client.setQueryData<AppState>(stateKey, (state) => state && optimistic(state));
      }
      try {
        const next = await request();
        pending.current.delete(id);
        client.setQueryData(stateKey, [...pending.current.values()].reduce((state, change) => change(state), next));
      } catch (err) {
        pending.current.delete(id);
        void client.invalidateQueries({ queryKey: stateKey });
        throw err;
      }
    },
    [client],
  );
}

/**
 * Callbacks with a stable identity that always run the latest version, so memoized
 * rows don't re-render just because a parent created new closures.
 */
export function useStableCallbacks<T extends Record<string, (...args: never[]) => unknown>>(callbacks: T): T {
  const latest = useRef(callbacks);
  latest.current = callbacks;
  return useMemo(() => {
    const stable = {} as Record<string, unknown>;
    for (const key of Object.keys(latest.current)) {
      stable[key] = (...args: never[]) => latest.current[key](...args);
    }
    return stable as T;
  }, []);
}
