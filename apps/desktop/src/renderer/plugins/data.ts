import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { ImportableServer, PluginInfo } from "../../shared/types";
import { api, on } from "../api";

export const pluginsKey = ["plugins"] as const;
export const importableKey = ["plugins-importable"] as const;

/** The plugins added, each as it is now: read again whenever one changes (connected, signing in, failed, taken out). */
export function usePlugins(): PluginInfo[] | undefined {
  const client = useQueryClient();
  useEffect(() => on("plugins:changed", () => void client.invalidateQueries({ queryKey: pluginsKey })), [client]);
  return useQuery({ queryKey: pluginsKey, queryFn: api.plugins }).data;
}

/** The curated plugins, and, `search`ed, the registry's servers that can be added after them, a page at a time. */
export function useRegistry(search: string) {
  return useInfiniteQuery({
    queryKey: ["plugins-registry", search],
    queryFn: ({ pageParam }) => api.pluginRegistry(search, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });
}

/** The MCP servers set up in other apps on this computer. */
export function useImportable(): ImportableServer[] | undefined {
  return useQuery({ queryKey: importableKey, queryFn: api.importableServers }).data;
}

/** A logo's address, as a data: URL once it's read (the page loads no images from the web); null till then, or if it can't be. */
export function useLogo(url: string | null): string | null {
  return useQuery({ queryKey: ["plugin-logo", url], queryFn: () => api.pluginIcon(url!), enabled: url !== null }).data ?? null;
}

/** The plugin a registry entry, or another app's server, was added as. */
export const addedAs = (plugins: PluginInfo[] | undefined, name: string, where?: string) => plugins?.find((p) => p.name === name || (where !== undefined && p.where === where));

/** `value`, once it's stayed the same for `ms`. */
export function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}
