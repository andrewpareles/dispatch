import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef } from "react";
import type { AppState, Suggestion, WorktreeStatus } from "../shared/types";
import { api } from "./api";

export const stateKey = ["state"] as const;

export function useAppState(): AppState | undefined {
  return useQuery({ queryKey: stateKey, queryFn: api.getState }).data;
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

const noSuggestions: Suggestion[] = [];

export function useSuggestions(): Suggestion[] {
  return useQuery({ queryKey: ["suggestions"], queryFn: api.suggestProjects }).data ?? noSuggestions;
}

/**
 * Shows `optimistic` right away, then whatever state the main process returns.
 * On failure the state is refetched, undoing the optimistic change.
 */
export function useUpdateState() {
  const client = useQueryClient();
  return useCallback(
    async (request: () => Promise<AppState>, optimistic?: (state: AppState) => AppState) => {
      if (optimistic) client.setQueryData<AppState>(stateKey, (state) => state && optimistic(state));
      try {
        client.setQueryData(stateKey, await request());
      } catch (err) {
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
