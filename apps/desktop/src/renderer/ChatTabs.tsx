import clsx from "clsx";
import { History, Plus, X } from "lucide-react";
import { DropdownMenu, Tabs } from "radix-ui";
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from "react";
import type { AgentThread, Thread } from "../shared/types";
import { chatActivity, type Activity } from "./activity";
import { AgentIcon } from "./AgentIcon";
import { api } from "./api";
import { ActivityDot } from "./Indicators";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";

/** One of a worktree's chats: one of the app's, or another agent's, found in its files. */
export type Tab = { kind: "chat"; key: string; thread: Thread } | { kind: "agent"; key: string; thread: AgentThread };

/** The new-chat page's tab, until its first message makes it a chat. */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/** How many of a worktree's newest chats from other agents are tabs until closed. */
const RECENT_AGENT_TABS = 5;

/**
 * A worktree's chats: its tabs, in the order the chats started, and the rest, newest first.
 * The app's chats are tabs until closed. Another agent's is a tab while it's among the newest
 * few, or once opened from the history, until closed. The shown one (`shown`) stays a tab.
 */
export function worktreeTabs(
  threads: Thread[],
  agentThreads: AgentThread[],
  agentTabs: Record<string, boolean>,
  worktree: { projectId: string; worktreePath: string },
  shown: string | null,
): { tabs: Tab[]; closed: Tab[] } {
  // Newest first, as found.
  const found = agentThreads.filter((t) => t.worktreePath === worktree.worktreePath);
  const recent = new Set(found.slice(0, RECENT_AGENT_TABS).map(agentKey));
  const all: Tab[] = [
    ...threads
      .filter((t) => t.projectId === worktree.projectId && t.worktreePath === worktree.worktreePath)
      .map((thread): Tab => ({ kind: "chat", key: thread.id, thread })),
    ...found.map((thread): Tab => ({ kind: "agent", key: agentKey(thread), thread })),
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
  /** Closes the new chat's tab, back to another of the worktree's chats; with none, the new chat goes to a new worktree. */
  closeNew(): void;
  /** Makes a chat from the history a tab again, and shows it. */
  reopen(tab: Tab): void;
  newChat(): void;
  startRename(threadId: string): void;
  /** `null`: cancelled, or the name didn't change. */
  finishRename(threadId: string, title: string | null): void;
  remove(threadId: string): void;
}

interface ChatTabsProps {
  tabs: Tab[];
  /** The worktree's other chats, for its history. */
  closed: Tab[];
  /** The shown tab's key, or NEW_TAB. */
  selected: string;
  /** The new chat's tab can be closed: it's in a worktree, not about to make one. */
  newClosable: boolean;
  renamingId: string | null;
  /** Chats with a reply in progress. */
  replying: ReadonlySet<string>;
  actions: TabActions;
}

const newChatKeys = api.platform === "darwin" ? "⌘N" : "Ctrl+N";

/** The worktree's chats as tabs, a button for a new one, and the history of the rest. */
export const ChatTabs = memo(function ChatTabs({ tabs, closed, selected, newClosable, renamingId, replying, actions }: ChatTabsProps) {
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
        {selected === NEW_TAB && (
          <div
            className="chat-tab selected"
            data-tab={NEW_TAB}
            onAuxClick={(e) => {
              if (e.button === 1 && newClosable) actions.closeNew();
            }}
          >
            <Tabs.Trigger value={NEW_TAB} className="chat-tab-main">
              <span className="label">New chat</span>
            </Tabs.Trigger>
            {newClosable && (
              <button type="button" className="chat-tab-close" aria-label="Close tab" onClick={actions.closeNew}>
                <X size={12} />
              </button>
            )}
          </div>
        )}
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
  // Radix menus give focus back to their trigger when they close; after Rename the
  // inline input needs to keep it.
  const renameChosen = useRef(false);
  const keepRenameFocus = (event: Event) => {
    if (renameChosen.current) {
      event.preventDefault();
      renameChosen.current = false;
    }
  };
  const close: MenuEntry = { label: "Close", run: () => actions.close(tab) };
  const menu: MenuEntry[] = chat
    ? [
        {
          label: "Rename",
          run: () => {
            renameChosen.current = true;
            actions.startRename(chat.id);
          },
        },
        close,
        "separator",
        { label: "Delete…", run: () => actions.remove(chat.id), danger: true },
      ]
    : [close];

  return (
    <RightClickMenu entries={menu} disabled={renaming} onCloseAutoFocus={keepRenameFocus}>
      <div
        className={clsx("chat-tab", selected && "selected")}
        data-tab={tab.key}
        // A middle click closes it, as in a browser.
        onAuxClick={(e) => {
          if (e.button === 1) actions.close(tab);
        }}
      >
        {renaming && chat ? (
          <RenameInput value={chat.title} onDone={(title) => actions.finishRename(chat.id, title)} />
        ) : (
          <>
            <Tabs.Trigger value={tab.key} className="chat-tab-main" onDoubleClick={chat ? () => actions.startRename(chat.id) : undefined}>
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

/** The worktree's chats that aren't tabs, newest first; choosing one makes it a tab again. */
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

/** Enter or clicking away saves; Escape cancels. Reports null when nothing changed. */
function RenameInput({ value, onDone }: { value: string; onDone(next: string | null): void }) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  const finish = (raw: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const next = raw?.replace(/\s+/g, " ").trim();
    onDone(next && next !== value ? next : null);
  };
  // Focus a frame later rather than on mount: when Rename comes from a menu, the closing
  // menu still traps focus, would pull it back, and that blur would end the rename at once.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <input
      ref={input}
      className="tab-input"
      aria-label="Chat name"
      defaultValue={value}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
