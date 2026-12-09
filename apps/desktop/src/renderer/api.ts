import { useEffect, useMemo, useState } from "react";
import type { Account, AgentInfo, AppSettings, Bridge, Calls, Events, Member } from "../shared/ipc";
import { messageOf, type Board, type Chat, type Live, type Project } from "../shared/model";

declare global {
  interface Window {
    /** The preload script's bridge to the main process. */
    dispatch: Bridge;
  }
}

const bridge = window.dispatch;
export const platform = bridge.platform;

/** Calls the main process (see Calls). */
export function call<K extends keyof Calls>(name: K, ...args: Parameters<Calls[K]>): Promise<Awaited<ReturnType<Calls[K]>>> {
  return bridge.invoke(name, ...args) as Promise<Awaited<ReturnType<Calls[K]>>>;
}

/** Listens for a message from the main process (see Events); returns the unsubscribe function. */
export function on<K extends keyof Events>(name: K, listener: Events[K]): () => void {
  return bridge.on(name, listener as (...args: unknown[]) => void);
}

/** An error's message, for the user, without Electron's "Error invoking remote method" before it. */
export function errorText(cause: unknown): string {
  return messageOf(cause).replace(/^Error invoking remote method '[^']+': (Error: )?/, "");
}

/** Where a value comes from: the main process, by key; and the event that says a key's value changed, if any. */
interface Source<T> {
  load: (key: string) => Promise<T>;
  event: "board" | "chat" | null;
}

/** `source`'s value for `key`, loaded again whenever its event says it changed. */
function useLoaded<T>(source: Source<T>, key: string | null): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    if (key === null) return;
    let current = true;
    const reload = () => {
      source.load(key).then(
        (loaded) => {
          if (current) setValue(loaded);
        },
        (error: unknown) => {
          console.error("Couldn't load.", { key, error });
        },
      );
    };
    reload();
    const off = source.event ? on(source.event, (changed) => changed === key && reload()) : () => undefined;
    return () => {
      current = false;
      off();
    };
  }, [source, key]);
  return value;
}

const PROJECTS: Source<Project[]> = { load: () => call("projects"), event: null };
const BOARD: Source<Board> = { load: (projectId) => call("board", projectId), event: "board" };
const CHAT: Source<Chat | null> = { load: (chatId) => call("chat", chatId), event: "chat" };
const TITLES: Source<Record<string, string>> = { load: (chatIds) => call("titles", chatIds.split(",").filter(Boolean)), event: null };
const AGENTS: Source<AgentInfo[]> = { load: () => call("agents"), event: null };
const APP_SETTINGS: Source<AppSettings> = { load: () => call("appSettings"), event: null };

/** The account shown's projects, loaded again as `version` changes, and as the account shown does. */
export function useProjects(version: number): Project[] {
  const [account, setAccount] = useState(0);
  useEffect(() => on("account", () => setAccount((n) => n + 1)), []);
  return useLoaded(PROJECTS, `${String(version)}.${String(account)}`) ?? [];
}
export function useBoard(projectId: string | null): Board | undefined {
  return useLoaded(BOARD, projectId);
}
export function useChat(chatId: string): Chat | null | undefined {
  return useLoaded(CHAT, chatId);
}
/** Chats' titles by their IDs (agents' names, which don't change), loaded again as the IDs do. */
export function useTitles(chatIds: string[]): Record<string, string> {
  return useLoaded(TITLES, chatIds.join(",")) ?? {};
}
export function useAgents(): AgentInfo[] {
  return useLoaded(AGENTS, "") ?? [];
}
export function useAppSettings(version: number): AppSettings | undefined {
  return useLoaded(APP_SETTINGS, String(version));
}

/** What `load` gives, loaded again whenever the account changes (who's signed in, their orgs, their members). */
function useOfAccount<T>(load: () => Promise<T>): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let current = true;
    const reload = () => {
      load().then(
        (loaded) => {
          if (current) setValue(loaded);
        },
        (error: unknown) => {
          console.error("Couldn't load the account.", { error });
        },
      );
    };
    reload();
    const off = on("account", reload);
    return () => {
      current = false;
      off();
    };
  }, [load]);
  return value;
}

const loadAccount = () => call("account");

/** The account: null if this build has no cloud; undefined while it loads. */
export function useAccount(): Account | null | undefined {
  return useOfAccount(loadAccount);
}

/** An org's members. */
export function useMembers(orgId: string): Member[] {
  const load = useMemo(() => () => call("members", orgId), [orgId]);
  return useOfAccount(load) ?? [];
}

const NOTHING_LIVE: Live = { replying: [], failed: [], requests: [], ais: [] };

export function useLive(): Live {
  const [live, setLive] = useState(NOTHING_LIVE);
  useEffect(() => {
    void call("live").then(setLive);
    return on("live", setLive);
  }, []);
  return live;
}

/** The time now, again every `ms`, for times that count. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, ms);
    return () => {
      clearInterval(timer);
    };
  }, [ms]);
  return now;
}

const MINUTE_MS = 60_000;
const HOUR_MINUTES = 60;
const DAY_MINUTES = 1440;

/** A short time since `at`: "now", "4m", "3h", "2d". */
export function since(at: number, now: number): string {
  const minutes = Math.round((now - at) / MINUTE_MS);
  if (minutes < 1) return "now";
  if (minutes < HOUR_MINUTES) return `${String(minutes)}m`;
  return minutes < DAY_MINUTES ? `${String(Math.round(minutes / HOUR_MINUTES))}h` : `${String(Math.round(minutes / DAY_MINUTES))}d`;
}
