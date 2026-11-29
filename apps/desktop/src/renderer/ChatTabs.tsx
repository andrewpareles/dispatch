import { History } from "lucide-react";
import { DropdownMenu, Tabs } from "radix-ui";
import type { AgentThread, Thread } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { Tip } from "./Tip";

/** One of a place's chats, open (a row in the sidebar) or closed (in Past chats): one of the app's, or another agent's, found in its worktree's files. */
export type Tab = { kind: "chat"; key: string; thread: Thread } | { kind: "agent"; key: string; thread: AgentThread };

/**
 * A new chat's tab, until its first message makes it a chat. A place can have several (another
 * for each +), all showing the one new-chat page: the first's key is this, the rest numbered.
 */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/**
 * A place's chats (a worktree's, or a project's or no project's without a folder): its open ones,
 * in the order they started, and the rest, its history, newest first. The app's are open until
 * closed. Other agents' are in its history (and suggested to go on with in a new chat), but for
 * the one shown (`shown`), which, like any shown chat, stays open.
 */
export function placeTabs(
  threads: Thread[],
  agentThreads: AgentThread[],
  place: { projectId: string | null; worktreePath: string | null },
  shown: string | null,
): { tabs: Tab[]; closed: Tab[] } {
  // Newest first, as found; other agents' chats are only in worktrees.
  const found = place.worktreePath === null ? [] : agentThreads.filter((t) => t.worktreePath === place.worktreePath);
  const all: Tab[] = [
    ...threads
      .filter((t) => t.projectId === place.projectId && t.worktreePath === place.worktreePath)
      .map((thread): Tab => ({ kind: "chat", key: thread.id, thread })),
    ...found.map((thread): Tab => ({ kind: "agent", key: agentKey(thread), thread })),
  ];
  const isTab = (tab: Tab) => tab.key === shown || (tab.kind === "chat" && !tab.thread.archivedAt);
  return {
    tabs: all.filter(isTab).sort((a, b) => a.thread.createdAt - b.thread.createdAt),
    closed: all.filter((tab) => !isTab(tab)).sort((a, b) => b.thread.updatedAt - a.thread.updatedAt),
  };
}

/** What shows over a chat's input: the chat, or its worktree's tests. */
export type MainTab = "chat" | "tests";

/** At the left of the chat's header: its tabs, Chat and Tests, which are always there. */
export function MainTabs({ tab, onChange }: { tab: MainTab; onChange(tab: MainTab): void }) {
  return (
    <Tabs.Root className="main-tabs" value={tab} activationMode="manual" onValueChange={(value) => onChange(value as MainTab)}>
      <Tabs.List className="main-tab-list" aria-label="Chat or its tests">
        <Tabs.Trigger value="chat" className="main-tab">
          <span className="label">Chat</span>
        </Tabs.Trigger>
        <Tabs.Trigger value="tests" className="main-tab">
          <span className="label">Tests</span>
        </Tabs.Trigger>
      </Tabs.List>
    </Tabs.Root>
  );
}

/** The place's closed chats, newest first; choosing one opens it again. */
export function PastChats({ closed, onReopen }: { closed: Tab[]; onReopen(tab: Tab): void }) {
  // The app's own chats leave a logo's space, to line up with other agents' when there are some.
  const logos = closed.some((tab) => tab.kind === "agent");
  return (
    <DropdownMenu.Root>
      <Tip label="Past chats">
        <DropdownMenu.Trigger asChild>
          <button type="button" className="icon-button" aria-label="Past chats">
            <History size={16} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu chat-history" align="start" sideOffset={4} collisionPadding={8}>
          <div className="menu-scroll">
            {closed.map((tab) => (
              <DropdownMenu.Item key={tab.key} className="menu-item" data-tab={tab.key} onSelect={() => onReopen(tab)}>
                {tab.kind === "agent" ? <AgentIcon agent={tab.thread.agent} /> : logos && <span className="agent-icon" />}
                <span className="label">{tab.thread.title}</span>
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
