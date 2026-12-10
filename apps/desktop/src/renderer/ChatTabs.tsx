import { arrayMove } from "@dnd-kit/sortable";
import clsx from "clsx";
import { History, Plus, X } from "lucide-react";
import { DropdownMenu, Tabs } from "radix-ui";
import { useState, type CSSProperties, type HTMLAttributes, type ReactNode } from "react";
import type { AgentPlace, AgentThread, Thread } from "../shared/types";
import { AgentIcon } from "./AgentIcon";
import { usePopupBounds } from "./popups";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { SortableTabs, useSortableTab } from "./sortableTabs";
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

/** The chat's header's tabs: the chat as a conversation (Chat) or as a spec (Spec), which is the chat mode; or its tests. */
export type MainView = "chat" | "spec" | "tests";

const MAIN_LABELS: Record<MainView, string> = { chat: "Chat", spec: "Spec Manager", tests: "Tests" };

/** A task's agent, as its tab in the task's header: picked, it shows the agent's chat; its × deletes its branch, asking first. */
export interface AgentTab {
  /** Its branch's worktree. */
  key: string;
  label: string;
  onPick(): void;
  /** Its ×; none on someone else's task, which is only read. */
  onClose?(): void;
}

/** An agent's tab's value among the header's tabs. */
export const agentTabValue = (key: string) => `agent:${key}`;

/** Where the header's tabs' order, as last dragged, is kept. */
const MAIN_ORDER = "main-tab-order";
const MAIN_VIEWS: MainView[] = ["chat", "spec", "tests"];

/** The header's tabs' order, the same over every chat (Chat in it while it's not shown, too), with what moves one: as dragged, kept after a restart. */
export function useMainTabOrder(): [MainView[], (from: MainView, to: MainView) => void] {
  const [order, setOrder] = useState<MainView[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(MAIN_ORDER) ?? "null");
      if (Array.isArray(saved) && saved.length === MAIN_VIEWS.length && MAIN_VIEWS.every((view) => saved.includes(view))) return saved as MainView[];
    } catch {
      // As it starts, then.
    }
    return MAIN_VIEWS;
  });
  const move = (from: MainView, to: MainView) =>
    setOrder((current) => {
      const next = arrayMove(current, current.indexOf(from), current.indexOf(to));
      try {
        localStorage.setItem(MAIN_ORDER, JSON.stringify(next));
      } catch {
        // Kept until the app quits, then.
      }
      return next;
    });
  return [order, move];
}

/**
 * Across the chat's header, at its left: `tabs`, in their order, each of which can be dragged to
 * another place among them, and some right-clicked for a menu (`menus`); then `children` (the
 * place's past chats). A tab's picked as it's clicked, not as it's pressed: one pressed to be dragged
 * isn't. Over a task (`agents`, docs/design.md, A task): its chat's tab, Spec Manager whichever its
 * mode, then its agents' tabs, then PR Reviewers, then Tests, then + for another agent, last.
 */
export function MainTabs({
  tabs,
  view,
  menus,
  onChange,
  onClose,
  onMove,
  manager,
  agents,
  onAddAgent,
  review,
  children,
}: {
  tabs: { view: MainView; closable?: boolean }[];
  /** A chat of the app's (or a new one): its tab is its Spec Manager in either mode. Another agent's chat's is Chat. */
  manager?: boolean;
  /** The tab shown: a view, or an agent's (`agentTabValue`). */
  view: string;
  menus?: Partial<Record<MainView, MenuEntry[]>>;
  onChange(view: MainView): void;
  onClose(view: MainView): void;
  onMove(from: MainView, to: MainView): void;
  agents?: AgentTab[];
  /** The + after its agents: a new agent, on a branch of its own (a new worktree) or in the task's worktree (here). */
  onAddAgent?(where: AgentPlace): void;
  /** Its PR Reviewers tab, once its project has PR reviewers: after its agents, before Tests. */
  review?: AgentTab;
  children?: ReactNode;
}) {
  // Over a task, Tests comes last, after its agents.
  const last = agents ? tabs.find((tab) => tab.view === "tests") : undefined;
  const sortable = last ? tabs.filter((tab) => tab !== last) : tabs;
  const pick = (value: string) => {
    const agent = [...(agents ?? []), ...(review ? [review] : [])].find((a) => agentTabValue(a.key) === value);
    if (agent) agent.onPick();
    else onChange(value as MainView);
  };
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={pick}>
      <Tabs.List className="main-tab-list" aria-label="The chat, as a spec or a conversation, its agents, or its tests">
        <SortableTabs ids={sortable.map((tab) => tab.view)} onMove={(from, to) => onMove(from as MainView, to as MainView)}>
          {sortable.map((tab) => (
            <MainTabItem
              key={tab.view}
              view={tab.view}
              label={tab.view === "chat" && manager ? MAIN_LABELS.spec : MAIN_LABELS[tab.view]}
              menu={menus?.[tab.view]}
              selected={tab.view === view}
              onPick={() => onChange(tab.view)}
              onClose={tab.closable ? () => onClose(tab.view) : undefined}
            />
          ))}
        </SortableTabs>
        {agents?.map((agent) => (
          <TabItem key={agent.key} value={agentTabValue(agent.key)} label={agent.label} selected={agentTabValue(agent.key) === view} onPick={agent.onPick} onClose={agent.onClose} />
        ))}
        {review && <TabItem value={agentTabValue(review.key)} label={review.label} selected={agentTabValue(review.key) === view} onPick={review.onPick} />}
        {last && <TabItem value={last.view} label={MAIN_LABELS[last.view]} selected={last.view === view} onPick={() => onChange(last.view)} />}
        {/* + last, at the very right of the task's tabs. */}
        {onAddAgent && <NewAgent onAdd={onAddAgent} />}
        {children}
        <span className="main-header-space" />
      </Tabs.List>
    </Tabs.Root>
  );
}

/** A tab in the chat's header, dragged by any of it, with its × if it has one (shown on hover, as the column's tabs' are), and its menu if it has one, right-clicked. */
function MainTabItem({ view, label, menu, selected, onPick, onClose }: { view: MainView; label: string; menu?: MenuEntry[]; selected: boolean; onPick(): void; onClose?(): void }) {
  const { ref, style, listeners, dragging } = useSortableTab(view);
  const tab = (
    <TabItem
      ref={ref}
      style={style}
      dragging={dragging}
      listeners={listeners}
      value={view}
      label={label}
      selected={selected}
      onPick={onPick}
      onClose={onClose}
    />
  );
  return menu ? <RightClickMenu entries={menu}>{tab}</RightClickMenu> : tab;
}

/**
 * A header tab's words, picked as it's clicked, and its × if it closes; dragged, if it's given what drags it. Inside a
 * right-click menu, it's the menu's trigger: what that gives it (its right-click, its state) goes on its box too, each
 * handler run with the drag's of the same event.
 */
function TabItem({
  ref,
  style,
  dragging,
  listeners,
  value,
  label,
  selected,
  onPick,
  onClose,
  ...given
}: {
  ref?: (node: HTMLDivElement | null) => void;
  style?: CSSProperties;
  dragging?: boolean;
  listeners?: Record<string, unknown>;
  value: string;
  label: string;
  selected: boolean;
  onPick(): void;
  onClose?(): void;
} & Omit<HTMLAttributes<HTMLDivElement>, "style">) {
  const handlers: Record<string, unknown> = { ...listeners };
  for (const [name, handler] of Object.entries(given)) {
    const drag = handlers[name];
    handlers[name] =
      typeof drag === "function" && typeof handler === "function"
        ? (event: unknown) => {
            handler(event);
            drag(event);
          }
        : handler;
  }
  return (
    <div
      ref={ref}
      style={style}
      className={clsx("main-tab-item", selected && "selected", dragging && "dragging")}
      {...handlers}
      onAuxClick={(e) => {
        if (e.button === 1) onClose?.();
      }}
    >
      {/* Not picked as it's pressed, as a Radix tab is, but as it's clicked. */}
      <Tabs.Trigger value={value} className="main-tab" data-view={value} onMouseDown={(e) => e.preventDefault()} onClick={onPick}>
        <span className="label">{label}</span>
      </Tabs.Trigger>
      {onClose && (
        <button type="button" className="main-tab-close" aria-label={`Close ${label}`} onClick={onClose}>
          <X size={12} />
        </button>
      )}
    </div>
  );
}

/** + after a task's agents (docs/design.md, A task): its menu, a new agent in a new worktree, or working here, in the task's. */
function NewAgent({ onAdd }: { onAdd(where: AgentPlace): void }) {
  const bounds = usePopupBounds();
  return (
    <DropdownMenu.Root>
      <Tip label="New agent">
        <DropdownMenu.Trigger asChild>
          <button type="button" className="icon-button small main-tab-add" aria-label="New agent">
            <Plus size={14} />
          </button>
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="start" sideOffset={4} {...bounds}>
          <DropdownMenu.Item className="menu-item" onSelect={() => onAdd("worktree")}>
            <span className="label">New worktree</span>
          </DropdownMenu.Item>
          <DropdownMenu.Item className="menu-item" onSelect={() => onAdd("here")}>
            <span className="label">Work here</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** The place's closed chats, newest first; choosing one opens it again. */
export function PastChats({ closed, onReopen }: { closed: Tab[]; onReopen(tab: Tab): void }) {
  // The app's own chats leave a logo's space, to line up with other agents' when there are some.
  const logos = closed.some((tab) => tab.kind === "agent");
  const bounds = usePopupBounds();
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
        <DropdownMenu.Content className="menu chat-history" align="start" sideOffset={4} {...bounds}>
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
