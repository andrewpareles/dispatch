import type { AgentKind, AgentThread, Message } from "../../shared/types";
import { claude } from "./claude";
import { codex } from "./codex";
import { copilot } from "./copilot";
import { cursor } from "./cursor";
import { opencode } from "./opencode";
import { gone, logOnce, type AgentSource } from "./shared";

const SOURCES: Record<AgentKind, AgentSource> = { claude, codex, opencode, cursor, copilot };

/** Each source's last list for a set of worktrees. */
const lastFound = new Map<string, AgentThread[]>();

/** Other coding agents' chats in these worktrees or their subfolders, newest first. */
export async function findAgentThreads(worktrees: string[]): Promise<AgentThread[]> {
  const found = await Promise.all(
    Object.entries(SOURCES).map(async ([agent, source]) => {
      const key = `${agent}\n${worktrees.join("\n")}`;
      try {
        const threads = await source.find(worktrees);
        lastFound.set(key, threads);
        return threads;
      } catch (err) {
        // A database the agent is writing to can be locked for a moment: keep what it had.
        if (!/database is locked|SQLITE_BUSY/.test(String(err))) logOnce(`${agent} chats: ${String(err)}`);
        return lastFound.get(key) ?? [];
      }
    }),
  );
  return found.flat().sort((a, b) => b.updatedAt - a.updatedAt);
}

export const isAgentKind = (agent: unknown): agent is AgentKind => typeof agent === "string" && Object.hasOwn(SOURCES, agent);

/** An agent chat's messages, with its tool calls as the chat view shows them. */
export function readAgentThread(agent: AgentKind, id: string): Promise<Message[]> {
  if (!isAgentKind(agent) || !/^[\w.:-]+$/.test(id)) return Promise.reject(gone());
  return SOURCES[agent].read(id);
}
