import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import type { AgentThread, AiSettings, AppState, Suggestion, WorktreeStatus } from "../shared/types";
import { api } from "./api";

export const stateKey = ["state"] as const;

export function useAppState(): AppState | undefined {
  return useQuery({ queryKey: stateKey, queryFn: api.getState }).data;
}

/** Shared by Settings and the model pickers, so they always agree. */
export const aiSettingsKey = ["ai-settings"] as const;

export function useAiSettings(): AiSettings | undefined {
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

/** Git status of a project's worktrees, refreshed every few seconds while the window is visible. */
export function useProjectStatus(projectId: string): Record<string, WorktreeStatus> | undefined {
  return useQuery({
    queryKey: ["status", projectId],
    queryFn: () => api.getStatus(projectId),
    staleTime: 0,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  }).data;
}

const noAgentThreads: AgentThread[] = [];

/** Other coding agents' chats in a project's worktrees, newest first. */
export const agentThreadsQuery = (projectId: string) =>
  queryOptions({ queryKey: ["agent-threads", projectId], queryFn: () => api.getAgentThreads(projectId) });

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
