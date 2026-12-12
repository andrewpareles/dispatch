import clsx from "clsx";
import { Cloud, LoaderCircle, Plus, Search, SearchCheck, SearchX, X, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useRef, type HTMLAttributes, type ReactElement, type ReactNode, type Ref } from "react";
import type { AgentThread, Review, Thread } from "../shared/types";
import { RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { useTabScrollbar } from "./tabScrollbar";
import { Tip } from "./Tip";

/** One of a place's chats, open (a row in the sidebar) or closed (in Past chats): the app's, or another agent's, found in its worktree's files. */
type Tab = { kind: "chat"; key: string; thread: Thread } | { kind: "agent"; key: string; thread: AgentThread };

/** A new chat's tab, until its first message makes it a chat: the first's key is this, the rest numbered. */
export const NEW_TAB = "new";

export const agentKey = (thread: AgentThread) => `${thread.agent}:${thread.id}`;

/**
 * A place's chats: its open ones, in the order they started, and the rest, newest first. The app's are open until closed;
 * other agents' (only in worktrees) are in its history, but for the one shown (`shown`), which stays open.
 */
export function placeTabs(threads: Thread[], agentThreads: AgentThread[], place: { projectId: string | null; worktreePath: string | null }, shown: string | null): { tabs: Tab[]; closed: Tab[] } {
  const all: Tab[] = [
    ...threads.filter((t) => t.projectId === place.projectId && t.worktreePath === place.worktreePath).map((thread): Tab => ({ kind: "chat", key: thread.id, thread })),
    ...agentThreads.filter((t) => t.worktreePath === place.worktreePath).map((thread): Tab => ({ kind: "agent", key: agentKey(thread), thread })),
  ];
  const isTab = (tab: Tab) => tab.key === shown || (tab.kind === "chat" && !tab.thread.archivedAt);
  return {
    tabs: all.filter(isTab).sort((a, b) => a.thread.createdAt - b.thread.createdAt),
    closed: all.filter((tab) => !isTab(tab)).sort((a, b) => b.thread.updatedAt - a.thread.updatedAt),
  };
}

/** The chat's mode, as its tab in the header shows it: a conversation (Chat), or a spec. */
type MainView = "chat" | "spec";

/** A task's agent, as its tab in the task's header: picked, it shows the agent's chat; its × deletes its branch, asking first. */
export interface AgentTab {
  /** Its branch's worktree. */
  key: string;
  label: string;
  onPick: () => void;
  /** None on someone else's task, which is only read. */
  onClose?: () => void;
  /** A reviewer's: its last verdict, and whether it reviews every pull request in the cloud too. */
  reviewer?: { review?: Review | undefined; cloud: boolean };
  menu?: MenuEntry[] | undefined;
}

export const agentTabValue = (key: string) => `agent:${key}`;

/** A reviewer's icon (docs/design.md, A task): a magnifier, checked once it passed the work, crossed once it failed it, turning while it reviews. */
const VERDICTS: Record<Review["state"], [LucideIcon, string?]> = { none: [Search], running: [LoaderCircle], passed: [SearchCheck, "Passed"], failed: [SearchX, "Failed"] };
function reviewerIcon(review: Review | undefined) {
  const verdict = review?.state ?? "none";
  const [Icon, label] = VERDICTS[verdict];
  return <Icon size={14} className={clsx(verdict === "running" && "spin", "reviewer-icon")} data-verdict={verdict} aria-label={label} />;
}

const withMenu = (key: string, menu: MenuEntry[] | undefined, tab: ReactElement) => (menu ? <RightClickMenu key={key} entries={menu}>{tab}</RightClickMenu> : tab);

/**
 * Across the chat's header: the chat's tab, for its mode (Swarm manager, whatever its mode, over a chat of the app's: `manager`);
 * over a task (docs/design.md, A task), its agents' tabs, then + for another (⌘T).
 */
export function MainTabs({ mode, view, manager = false, menu, onChange, agents = [], onAddAgent }: {
  mode: MainView;
  /** The tab shown: the chat's, or an agent's (`agentTabValue`). */
  view: string;
  manager?: boolean;
  menu?: MenuEntry[] | undefined;
  onChange: (view: MainView) => void;
  agents?: AgentTab[] | undefined;
  onAddAgent?: (() => void) | undefined;
}) {
  const pick = (value: string) => (agents.find((agent) => agentTabValue(agent.key) === value)?.onPick ?? (() => onChange(mode)))();
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  return (
    <Tabs.Root className="main-tabs" value={view} activationMode="manual" onValueChange={pick}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="The chat, as a spec or a conversation, its agents, or its tests" {...scrollbar.events}>
        {withMenu(
          mode,
          menu,
          <TabItem key={mode} value={mode} label={mode === "chat" && !manager ? "Chat" : "Swarm manager"} selected={view === mode} onPick={() => onChange(mode)} />,
        )}
        {agents.map(({ key, label, onPick, onClose, reviewer, menu: entries }) =>
          withMenu(
            key,
            entries,
            <TabItem
              key={key}
              value={agentTabValue(key)}
              label={label}
              icon={reviewer && reviewerIcon(reviewer.review)}
              after={reviewer?.cloud && <Cloud size={12} className="reviewer-cloud" aria-label="Reviews every PR" />}
              selected={agentTabValue(key) === view}
              onPick={onPick}
              onClose={onClose}
            />,
          ),
        )}
        {onAddAgent && (
          <Tip label={<>New agent<span className="tip-keys">⌘T</span></>}>
            <button type="button" className="icon-button small main-tab-add" aria-label="New agent" onClick={onAddAgent}><Plus size={14} /></button>
          </Tip>
        )}
        <span className="main-header-space" />
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}

interface TabItemProps extends HTMLAttributes<HTMLDivElement> {
  ref?: Ref<HTMLDivElement>;
  value: string;
  label: string;
  /** Before its words (a reviewer's magnifier), and after them (its cloud). */
  icon?: ReactNode;
  after?: ReactNode;
  selected: boolean;
  onPick: () => void;
  onClose?: (() => void) | undefined;
}

/** Picked as it's clicked, not as it's pressed (as a Radix tab is). In a right-click menu, it's its trigger: what that gives it goes on its box. */
function TabItem({ value, label, icon, after, selected, onPick, onClose, ...trigger }: TabItemProps) {
  return (
    <div {...trigger} className={clsx("main-tab-item", selected && "selected")} onAuxClick={(e) => e.button === 1 && onClose?.()}>
      <Tabs.Trigger value={value} className="main-tab" data-view={value} onMouseDown={(e) => e.preventDefault()} onClick={onPick}>
        {icon}
        <span className="label">{label}</span>
        {after}
      </Tabs.Trigger>
      {onClose && <button type="button" className="main-tab-close" aria-label={`Close ${label}`} onClick={onClose}><X size={12} /></button>}
    </div>
  );
}
