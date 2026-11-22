import clsx from "clsx";
import { GitBranch, History, Plus, X } from "lucide-react";
import { DropdownMenu, Tabs } from "radix-ui";
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { AgentThread, Thread, Worktree } from "../shared/types";
import { chatActivity, type Activity } from "./activity";
import { AgentIcon } from "./AgentIcon";
import { api } from "./api";
import { ActivityDot } from "./Indicators";
import { NameInput } from "./NameInput";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";

/** One of a place's chats: one of the app's, or another agent's, found in its worktree's files; `branch`, the task's branch it's in, if it's in one. */
export type Tab = ({ kind: "chat"; key: string; thread: Thread } | { kind: "agent"; key: string; thread: AgentThread }) & { branch?: string };

/**
 * A new chat's tab, until its first message makes it a chat. A place can have several (another
 * for each +), all showing the one new-chat page: the first's key is this, the rest numbered.
 */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/** How many of a worktree's newest chats from other agents are tabs until closed. */
const RECENT_AGENT_TABS = 5;

/**
 * A place's chats (a task's and its branches', or a project's or no project's without a folder):
 * its tabs, in the order the chats started, and the rest, newest first. The app's chats are tabs
 * until closed. Another agent's is a tab while it's among the newest few, or once opened from the
 * history, until closed. The shown one (`shown`) stays a tab.
 */
export function placeTabs(
  threads: Thread[],
  agentThreads: AgentThread[],
  agentTabs: Record<string, boolean>,
  place: { projectId: string | null; worktreePath: string | null },
  shown: string | null,
  branches: Worktree[] = [],
): { tabs: Tab[]; closed: Tab[] } {
  const branchOf = new Map(branches.map((w) => [w.path, w.label]));
  const here = (worktreePath: string | null) => worktreePath === place.worktreePath || (worktreePath !== null && branchOf.has(worktreePath));
  // Newest first, as found; other agents' chats are only in worktrees.
  const found = place.worktreePath === null ? [] : agentThreads.filter((t) => here(t.worktreePath));
  const recent = new Set(found.slice(0, RECENT_AGENT_TABS).map(agentKey));
  const branch = (worktreePath: string | null) => (worktreePath === null ? undefined : branchOf.get(worktreePath));
  const all: Tab[] = [
    ...threads
      .filter((t) => t.projectId === place.projectId && here(t.worktreePath))
      .map((thread): Tab => ({ kind: "chat", key: thread.id, thread, branch: branch(thread.worktreePath) })),
    ...found.map((thread): Tab => ({ kind: "agent", key: agentKey(thread), thread, branch: branch(thread.worktreePath) })),
  ];
  const isTab = (tab: Tab) =>
    tab.key === shown || (tab.kind === "chat" ? !tab.thread.archivedAt : (agentTabs[tab.key] ?? recent.has(tab.key)));
  return {
    tabs: all.filter(isTab).sort((a, b) => a.thread.createdAt - b.thread.createdAt),
    closed: all.filter((tab) => !isTab(tab)).sort((a, b) => b.thread.updatedAt - a.thread.updatedAt),
  };
}

export interface TabActions {
  open(tab: Tab): void;
  close(tab: Tab): void;
  /** Shows a new chat's tab. */
  openNew(key: string): void;
  /** Closes a new chat's tab; if it's shown, back to another of the place's tabs; with none in a worktree, the new chat goes to a new worktree. */
  closeNew(key: string): void;
  /** Makes a chat from the history a tab again, and shows it. */
  reopen(tab: Tab): void;
  newChat(): void;
  startRename(threadId: string): void;
  /** `null`: cancelled, or the name didn't change. */
  finishRename(threadId: string, title: string | null): void;
  remove(threadId: string): void;
  /** A new chat in the Claude Code chat's worktree, with the chat attached as Markdown. */
  continueInVoid(thread: AgentThread): void;
}

interface ChatTabsProps {
  tabs: Tab[];
  /** New chats' tabs' keys, after the chats. */
  newTabs: string[];
  /** The place's other chats, for its history. */
  closed: Tab[];
  /** The shown tab's key: a chat's, or a new chat's. */
  selected: string;
  /** New chats' tabs have an ×: there are other tabs beside them. */
  newClosable: boolean;
  renamingId: string | null;
  /** Chats with a reply in progress. */
  replying: ReadonlySet<string>;
  actions: TabActions;
}

const newChatKeys = api.platform === "darwin" ? "⌘N" : "Ctrl+N";

/** The place's chats as tabs, a button for a new one, and the history of the rest. */
export const ChatTabs = memo(function ChatTabs({ tabs, newTabs, closed, selected, newClosable, renamingId, replying, actions }: ChatTabsProps) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".chat-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);
  // Each edge fades only while there are more tabs past it.
  const fade = useCallback(() => {
    const el = list.current;
    if (!el) return;
    const start = el.scrollLeft > 1;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    el.dataset.fade = start && end ? "both" : start ? "start" : end ? "end" : "";
  }, []);
  useLayoutEffect(fade);
  useEffect(() => {
    const observer = new ResizeObserver(fade);
    if (list.current) observer.observe(list.current);
    return () => observer.disconnect();
  }, [fade]);

  return (
    <Tabs.Root
      className="chat-tabs"
      value={selected}
      // Clicks switch tabs; focus alone doesn't, since a tab gets it back when its menu closes.
      activationMode="manual"
      onValueChange={(key) => {
        const tab = tabs.find((t) => t.key === key);
        if (tab) actions.open(tab);
        else if (newTabs.includes(key)) actions.openNew(key);
      }}
    >
      <Tabs.List
        ref={list}
        className="chat-tab-list"
        aria-label="Chats"
        onScroll={fade}
        // When they don't fit, a mouse wheel scrolls them sideways.
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {tabs.map((tab) => (
          <ChatTab
            key={tab.key}
            tab={tab}
            selected={tab.key === selected}
            renaming={tab.key === renamingId}
            activity={tab.kind === "chat" ? chatActivity(tab.thread, replying, selected) : null}
            actions={actions}
          />
        ))}
        {newTabs.map((key) => (
          <div
            key={key}
            className={clsx("chat-tab", key === selected && "selected")}
            data-tab={key}
            onAuxClick={(e) => {
              if (e.button === 1 && newClosable) actions.closeNew(key);
            }}
          >
            <Tabs.Trigger value={key} className="chat-tab-main">
              <span className="label">New chat</span>
            </Tabs.Trigger>
            {newClosable && (
              <button type="button" className="chat-tab-close" aria-label="Close tab" onClick={() => actions.closeNew(key)}>
                <X size={12} />
              </button>
            )}
          </div>
        ))}
      </Tabs.List>
      <Tip
        label={
          <>
            New chat<span className="tip-keys">{newChatKeys}</span>
          </>
        }
      >
        <button type="button" className="icon-button" aria-label="New chat" onClick={actions.newChat}>
          <Plus size={15} />
        </button>
      </Tip>
      {closed.length > 0 && <PastChats closed={closed} onReopen={actions.reopen} />}
    </Tabs.Root>
  );
});

const ChatTab = memo(function ChatTab({
  tab,
  selected,
  renaming,
  activity,
  actions,
}: {
  tab: Tab;
  selected: boolean;
  renaming: boolean;
  activity: Activity | null;
  actions: TabActions;
}) {
  const chat = tab.kind === "chat" ? tab.thread : null;
  const close: MenuEntry = { label: "Close", key: "c", run: () => actions.close(tab) };
  const menu: MenuEntry[] =
    tab.kind === "chat"
      ? [
          { label: "Rename", key: "r", run: () => actions.startRename(tab.thread.id) },
          close,
          "separator",
          { label: "Delete…", key: "d", run: () => actions.remove(tab.thread.id), danger: true },
        ]
      : [...(tab.thread.agent === "claude" ? [{ label: "Continue in Void", run: () => actions.continueInVoid(tab.thread) }] : []), close];

  return (
    <RightClickMenu entries={menu} disabled={renaming}>
      <div
        className={clsx("chat-tab", selected && "selected")}
        data-tab={tab.key}
        // A middle click closes it, as in a browser.
        onAuxClick={(e) => {
          if (e.button === 1) actions.close(tab);
        }}
      >
        {renaming && chat ? (
          <NameInput className="tab-input" label="Chat name" value={chat.title} onDone={(title) => actions.finishRename(chat.id, title)} />
        ) : (
          <>
            <Tabs.Trigger value={tab.key} className="chat-tab-main" onDoubleClick={chat ? () => actions.startRename(chat.id) : undefined}>
              {tab.branch !== undefined && <GitBranch size={12} className="tab-branch" aria-label={`On ${tab.branch}`} />}
              {tab.kind === "agent" && <AgentIcon agent={tab.thread.agent} />}
              <span className="label">{tab.thread.title}</span>
              {activity && <ActivityDot activity={activity} label={activity === "replying" ? "In progress" : "Unread"} />}
            </Tabs.Trigger>
            <button type="button" className="chat-tab-close" aria-label="Close tab" onClick={() => actions.close(tab)}>
              <X size={12} />
            </button>
          </>
        )}
      </div>
    </RightClickMenu>
  );
});

/** The place's chats that aren't tabs, newest first; choosing one makes it a tab again. */
function PastChats({ closed, onReopen }: { closed: Tab[]; onReopen(tab: Tab): void }) {
  // The app's own chats leave a logo's space, to line up with other agents' when there are some.
  const logos = closed.some((tab) => tab.kind === "agent");
  return (
    <DropdownMenu.Root>
      <Tip label="Past chats">
        <DropdownMenu.Trigger asChild>
          <button type="button" className="icon-button" aria-label="Past chats">
            <History size={15} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu chat-history" align="start" sideOffset={4} collisionPadding={8}>
          {closed.map((tab) => (
            <DropdownMenu.Item key={tab.key} className="menu-item" data-tab={tab.key} onSelect={() => onReopen(tab)}>
              {tab.kind === "agent" ? <AgentIcon agent={tab.thread.agent} /> : logos && <span className="agent-icon" />}
              <span className="label">{tab.thread.title}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
