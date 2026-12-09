import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FileUIPart } from "ai";
import clsx from "clsx";
import { PanelRight } from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import type { AgentThread, AiSettings, AppCommand, AppState, BrowserState, ChatMode, Project, RequestAnswer, SkillId, SortableKind, Suggestion, Thread, UserRequest, Worktree, WorktreeStatus } from "../shared/types";
import { repliedUnseen } from "./activity";
import { api, errorMessage } from "./api";
import { agentKey, MainTabs, NEW_TAB, PastChats, placeTabs, useMainTabOrder, type MainTab, type MainView, type Tab } from "./ChatTabs";
import { TestsView } from "./TestsView";
import { FileLinks } from "./fileLinks";
import { KEPT_CHATS, KeptChats } from "./KeptChats";
import { PopupBoundary } from "./popups";
import { useConfirm, useConfirming } from "./ConfirmDialog";
import { attachmentKey, OpenAttachment } from "./attachmentFiles";
import { textDataUrl } from "./attachments";
import { mergeMessage } from "./merge";
import { NewChat } from "./NewChat";
import { PrSuggestion } from "./prAction";
import {
  accountQuery,
  agentThreadQuery,
  agentThreadsQuery,
  aiSettingsKey,
  instructionsQuery,
  openWhenRead,
  refreshWorktree,
  stateKey,
  testsQuery,
  useAgentThreads,
  useAiSettings,
  useSetChatMode,
  useAppState,
  useStableCallbacks,
  useSuggestions,
  useUpdateState,
} from "./queries";
import { SettingsModal, type SettingsSection } from "./SettingsModal";
import { closeFileTab } from "./fileDrafts";
import { chooseBrowser, closeFile, closeSide, isLoneNewTab, noPanes, openBrowser, openFile, openSide, withFirstTab, withoutFolder, type Panes } from "./sideTabs";
import { Sidebar } from "./Sidebar";
import { SignIn } from "./SignIn";
import { isPlace, noProject, projectTarget, type Target } from "./target";
import { Tip } from "./Tip";
import "./panels.css";

// The chat view brings the AI SDK and the Markdown renderer, so its code loads once the window is
// first idle; from then on a chat draws at once. (`lazy` alone waits on the import even once it's
// loaded, and React then keeps the fallback, nothing, up for 300ms.)
const ThreadView = lazyWithPreload(() => import("./ThreadView").then((m) => ({ default: m.ThreadView })));
const AgentThreadView = lazyWithPreload(() => import("./AgentThreadView").then((m) => ({ default: m.AgentThreadView })));
// The panes (xterm.js, the diff viewer) too, so the column beside the chat opens at once the first time.
const SidePanel = lazyWithPreload(() => import("./Panes").then((m) => ({ default: m.SidePanel })));
// The Plugins page, likewise.
const PluginsPage = lazyWithPreload(() => import("./plugins/PluginsPage").then((m) => ({ default: m.PluginsPage })));
requestIdleCallback(() => {
  void ThreadView.preload();
  void AgentThreadView.preload();
  void SidePanel.preload();
  void PluginsPage.preload();
});

/** What the header's button and the shortcuts toggle: the column of tabs beside the chat, or its terminal's tab (⌃` and ⌘J). */
type Toggle = "terminal" | "side";
/** The header's button: the column beside the chat. */
const TOGGLES: { kind: Toggle; label: string; icon: ReactNode; keys: string }[] = [
  { kind: "side", label: "Side panel", icon: <PanelRight size={16} />, keys: api.platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B" },
];

/** Where whether the column beside the chat shows is remembered. */
const SIDE_OPEN = "side-panel-open";


/** What the agent is asked when Create PR, or Merge PR, is clicked. */

/**
 * The new-chat page (with the draft's project/worktree and files, for the new chat's tab `tab`), an
 * existing chat, or another coding agent's chat to read.
 */
export type View =
  | { kind: "new"; target: Target | null; send?: Send; files?: FileUIPart[]; tab?: string }
  | { kind: "thread"; threadId: string }
  | { kind: "agent"; projectId: string; thread: AgentThread }
  | { kind: "plugins" };

/** A message the new-chat page sends as soon as it opens. */
interface Send {
  /** Remounts the page for each one, so it starts fresh and goes out once. */
  id: number;
  text: string;
  /** What the new worktree's branch is named after, instead of the message. */
  worktreeName: string;
}

/** A page's address as browsers tell pages apart: parsed, so the same page written two ways is one (a bare host gets its /). */
function pageAddress(url: string): string {
  try {
    return new URL(url).href;
  } catch {
    return url;
  }
}

export function App() {
  const state = useAppState();
  // Each new project is a private repository on the user's GitHub: until they've signed in, the app is the page to sign in on.
  const account = useQuery(accountQuery).data;
  const aiSettings = useAiSettings();
  const setChatMode = useSetChatMode();
  const suggestions = useSuggestions();
  const update = useUpdateState();
  const client = useQueryClient();
  const confirm = useConfirm();
  const confirming = useConfirming();
  // The app's skills, for its buttons' messages; Settings keeps them up to date as they're changed.
  const skills = useQuery({ queryKey: ["skills"], queryFn: api.skills, staleTime: Infinity }).data;
  const [chosenView, setView] = useState<View | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("account");
  /** Each chat's terminal and the tabs beside it, by its tab's key; NEW_TAB: the new-chat page's (all new chats' tabs share it). */
  const [panesByTab, setPanesByTab] = useState<Record<string, Panes>>({});
  // The tab each link opened beside each chat (by the chat's key and the link's address; its page's id, or null while it's
  // made): clicked again, the link brings that tab to the front, as a browser goes to a page that's open, rather than another.
  const linkTabs = useRef(new Map<string, { id: string | null }>());
  /** Each place's new chats' tabs (by placeKey), in the order they were opened, until closed or sent. */
  const [newTabsByPlace, setNewTabsByPlace] = useState<Record<string, string[]>>({});
  /** The tab each chat shows, Chat or Tests, by its ID: Chat until the user picks Tests. */
  const [mainTabs, setMainTabs] = useState<ReadonlyMap<string, MainTab>>(() => new Map());
  /** Each chat's mode as the user just picked it, shown at once, until it's saved with the chat. */
  const [picked, setPicked] = useState<ReadonlyMap<string, ChatMode>>(() => new Map());
  /** How a chat shows: as picked; or its own; or, from before chats had their own, the app's. */
  const modeOf = (t: Thread): ChatMode => picked.get(t.id) ?? t.mode ?? aiSettings?.mode ?? "spec";
  /** The mode new chats start in: Spec, unless the app's is still Chat from before. */
  const appMode: ChatMode = aiSettings?.mode ?? "spec";
  /** The chats of the app's whose Chat tab shows though they're specs: opened from the header's menu (View Chat), or shown as a chat when Spec was picked; until its × closes it. */
  const [chatOpen, setChatOpen] = useState<ReadonlySet<string>>(() => new Set());
  /** The header's tabs' order, as dragged. */
  const [tabOrder, moveTab] = useMainTabOrder();
  /** Whether the column beside the chat shows, for every chat; it's open unless the user hid it, and stays as they left it. */
  const [sideOpen, setSideOpen] = useState(() => {
    try {
      return localStorage.getItem(SIDE_OPEN) !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(SIDE_OPEN, String(sideOpen));
    } catch {
      // Not remembered, then: it's open again next time.
    }
  }, [sideOpen]);
  // The sidebar's width, as last dragged (saved in localStorage).
  const sidebarLayout = useDefaultLayout({ id: "sidebar", onlySaveAfterUserInteractions: true });

  // Until the user picks something, start on a new chat in the first project, else in none.
  const view: View = chosenView ?? {
    kind: "new",
    target: state?.projects[0] ? projectTarget(state.projects[0].id) : noProject,
  };
  const thread = view.kind === "thread" ? state?.threads.find((t) => t.id === view.threadId) : undefined;
  const send = view.kind === "new" ? view.send : undefined;
  const files = view.kind === "new" ? view.files : undefined;
  /** Adds a new chat's tab to the place's, unless it's there. */
  const addNewTab = (place: Target, key: string) =>
    setNewTabsByPlace((all) => {
      const tabs = all[placeKey(place)] ?? [];
      return tabs.includes(key) ? all : { ...all, [placeKey(place)]: [...tabs, key] };
    });
  const dropNewTab = (place: Target, key: string) =>
    setNewTabsByPlace((all) => ({ ...all, [placeKey(place)]: (all[placeKey(place)] ?? []).filter((k) => k !== key) }));
  /**
   * A new chat's page, with none of its panes open yet, unless it's given `panes`: in new chat's tab
   * `tab`, else the place's first, else a first one.
   */
  const startNew = (target: Target | null, send?: Send, files?: FileUIPart[], panes = noPanes, tab?: string) => {
    setPanesByTab((all) => ((all[NEW_TAB] ?? noPanes) === panes ? all : { ...all, [NEW_TAB]: panes }));
    const key = tab ?? (target && newTabsByPlace[placeKey(target)]?.[0]) ?? NEW_TAB;
    if (target) addNewTab(target, key);
    setView({ kind: "new", target, send, files, tab: key });
  };
  // Where what's shown is: a chat's place, or the new chat's target.
  const at = thread ?? (view.kind === "new" ? view.target : view.kind === "agent" ? agentTarget(view) : null);
  /** The place that's shown, where `at` is: a task, or one of its branches. Its chats are the tabs. */
  const place: Target | null = at ? { projectId: at.projectId, worktreePath: at.worktreePath } : null;
  /** The task it's in: the place, or for a task's branch, its task. Its next step floats over the input box. */
  const task = at && state ? taskPlace(state.projects, at) : null;
  const branches = useMemo(
    () => (task && state ? branchesOf(state.projects, task) : []),
    [state?.projects, task?.projectId, task?.worktreePath],
  );
  /** What's shown is in a place with tabs: a chat, or a new one in a place, not one that will make a worktree. */
  const atPlace = view.kind !== "new" || (!!view.target && !!state && isPlace(view.target, state.projects));
  // Other agents' chats in the shown project, for its worktrees' tabs.
  const agentThreads = useAgentThreads(at?.projectId ?? null);
  // An agent chat as last found, so a new name or new messages show.
  const agentThread =
    view.kind === "agent" ? (agentThreads.find((t) => t.agent === view.thread.agent && t.id === view.thread.id) ?? view.thread) : undefined;
  /** The shown chat's tab; null on the new-chat page. */
  const shownKey = thread ? thread.id : agentThread ? agentKey(agentThread) : null;
  /** The shown new chat's tab; null on a chat. */
  const newKey = view.kind === "new" ? (view.tab ?? NEW_TAB) : null;
  /** What's shown over the chat, the new chat's page or another agent's chat: Chat, or Tests, its own, as the user left it. */
  const mainKey = shownKey ?? `new:${newKey ?? NEW_TAB}`;
  const mainTab = mainTabs.get(mainKey) ?? "chat";
  /** Whose tests the Tests tab shows before there's a chat: the worktree it's in, or a new worktree's project folder. */
  const testsAt = at?.worktreePath ?? (at && state?.projects.find((p) => p.id === at.projectId)?.path) ?? null;
  // Read as soon as the place shows: its Tests tab, opened, draws them in its first frame, not empty first.
  useEffect(() => {
    if (testsAt) void client.prefetchQuery(testsQuery(testsAt));
  }, [testsAt]);
  /** The place's new chats' tabs, the shown one among them. */
  const newTabs = useMemo(() => {
    const tabs = place ? (newTabsByPlace[placeKey(place)] ?? []) : [];
    return newKey && !tabs.includes(newKey) ? [...tabs, newKey] : tabs;
  }, [newTabsByPlace, place?.projectId, place?.worktreePath, newKey]);
  /** A new chat in a place, not about to make a worktree: ⌘W closes it. */
  const newInPlace = view.kind === "new" && atPlace;
  const atProject = state?.projects.find((p) => p.id === at?.projectId);
  // The folder of what's shown (for a new worktree, its repository's checkout): the terminal is its shell. None without a folder.
  const cwd = at?.worktreePath ?? atProject?.path ?? null;
  const panes = useMemo(() => {
    const open = panesByTab[shownKey ?? NEW_TAB] ?? noPanes;
    return cwd === null ? withoutFolder(open) : open;
  }, [panesByTab, shownKey, cwd]);
  /** Changes what's open with a chat: the shown one, unless another's key is given. */
  const updatePanes = (change: (panes: Panes) => Panes, key = shownKey ?? NEW_TAB) =>
    setPanesByTab((all) => {
      const current = all[key] ?? noPanes;
      const next = change(current);
      return next === current ? all : { ...all, [key]: next };
    });
  /** The column beside the chat shows: the user hasn't hidden it, and the chat has a tab there. */
  const sideShown = sideOpen && panes.side.length > 0;
  /**
   * The column beside the chat hides and shows (for every chat); for the terminal, its tab comes to
   * the front with the column showing, and once it's there, the column hides.
   */
  const toggle = (kind: Toggle) => {
    if (kind === "terminal") {
      if (cwd === null) return;
      if (sideShown && panes.side.find((t) => t.key === panes.shown)?.kind === "terminal") setSideOpen(false);
      else {
        setSideOpen(true);
        updatePanes((p) => openSide(p, "terminal"));
      }
    } else if (sideShown) setSideOpen(false);
    else {
      setSideOpen(true);
      updatePanes((p) => withFirstTab(cwd === null ? withoutFolder(p) : p));
    }
  };
  const isOpen = (kind: Toggle) => (kind === "terminal" ? sideShown && panes.side.find((t) => t.key === panes.shown)?.kind === "terminal" : sideShown);
  /** Closes a tab beside the chat, and a browser tab's page with it; its only tab, a new one, closes the column. */
  const closeSideTab = (key: string) => {
    if (isLoneNewTab(panes, key)) return setSideOpen(false);
    const tab = panes.side.find((t) => t.key === key);
    if (tab?.kind === "browser") api.browserClose(tab.id);
    updatePanes((p) => closeSide(p, key));
  };
  /** Where the user last clicked or moved the focus: the column beside the chat, or anywhere else. ⌘W closes a tab there. */
  const lastArea = useRef<"side" | "main">("main");
  useEffect(() => {
    const note = (event: Event) => {
      lastArea.current = (event.target as Element | null)?.closest?.('[data-pane="side"]') ? "side" : "main";
    };
    document.addEventListener("pointerdown", note, true);
    document.addEventListener("focusin", note, true);
    return () => {
      document.removeEventListener("pointerdown", note, true);
      document.removeEventListener("focusin", note, true);
    };
  }, []);
  // Typing with nothing to type into focused (the page, or a button, like a sidebar row's) types into the chat's input box.
  useEffect(() => {
    const typeIntoChat = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      const focused = document.activeElement;
      const onButton = focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement;
      if (focused && focused !== document.body && !onButton) return;
      // A button takes Space as a click; menus, dialogs and lists take keys of their own.
      if (onButton && (event.key === " " || focused.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tree"]'))) return;
      const box = document.querySelector<HTMLTextAreaElement>(".conversation .composer textarea");
      // Focused as the key goes down, the box gets the character.
      if (box && !box.disabled) box.focus();
    };
    window.addEventListener("keydown", typeIntoChat, true);
    return () => window.removeEventListener("keydown", typeIntoChat, true);
  }, []);
  // The place's chats: its tabs, and its history.
  const { tabs, closed } = useMemo(() => {
    if (!state || !place || !atPlace) return { tabs: [], closed: [] };
    // The shown agent chat stays a tab even if it's no longer found.
    const found = agentThread && !agentThreads.includes(agentThread) ? [agentThread, ...agentThreads] : agentThreads;
    return placeTabs(state.threads, found, place, shownKey);
  }, [state?.threads, agentThreads, agentThread, place?.projectId, place?.worktreePath, atPlace, shownKey]);
  const replying = useMemo(() => new Set(state?.replying), [state?.replying]);
  // The agents working in the background for the chat shown, which it says under it or its spec: its subagents, and a task's
  // chat, its branches' agents.
  const agentsRunning = useMemo(
    () =>
      (thread ? (state?.subagents[thread.id] ?? 0) : 0) +
      (thread && task && thread.worktreePath === task.worktreePath && branches.length > 0
        ? (state?.threads.filter((t) => replying.has(t.id) && branches.some((b) => b.path === t.worktreePath)).length ?? 0)
        : 0),
    [thread?.id, thread?.worktreePath, task?.worktreePath, branches, state?.threads, state?.subagents, replying],
  );
  // The shown chat's tool calls waiting for the user, the same array while they're the same: its messages don't draw again for each change elsewhere.
  const threadRequests = useMemo(() => {
    const mine = state?.requests.filter((r) => r.threadId === thread?.id) ?? [];
    return mine.length > 0 ? mine : noRequests;
  }, [state?.requests, thread?.id]);
  // The chats shown last, the shown one first, each kept drawn (see KeptChats); while they're there.
  const keptIds = useRef<string[]>([]);
  if (thread && keptIds.current[0] !== thread.id) keptIds.current = [thread.id, ...keptIds.current.filter((id) => id !== thread.id)].slice(0, KEPT_CHATS);
  const kept = keptIds.current.filter((id) => state?.threads.some((t) => t.id === id));
  // What failed with no place of its own to say so (an action from the sidebar or a menu, say): the app's notice says it, with OK.
  const report = (err: unknown) => {
    console.error(err);
    if (err instanceof Error && err.name === "AbortError") return;
    void confirm({ title: "That didn't work", description: errorMessage(err) });
  };

  /**
   * Starts a chat at `target` with its first message, and shows it, on `tab`. As a spec (the app's
   * mode, unless `spec` says), the message is the spec's first item, whose reply the main process asks for.
   */
  const startChat = async (target: Target, text: string, { files, worktreeName, spec = appMode === "spec", tab = "chat" }: { files?: FileUIPart[]; worktreeName?: string; spec?: boolean; tab?: MainTab } = {}) => {
    // The chat's code too, so the chat shows with its first reply started, not a frame before.
    const [{ state: next, threadId }, { chatFor }] = await Promise.all([
      api.createThread({ ...target, text, files, worktreeName, model: aiSettings?.model ?? undefined, spec }),
      import("./chat"),
    ]);
    // Its worktree's instructions too (a new worktree's, made just now), so their card shows with the chat, not a moment after, pushing it down.
    const folder = next.threads.find((t) => t.id === threadId)?.worktreePath;
    if (folder) await client.ensureQueryData(instructionsQuery(folder)).catch(() => {});
    client.setQueryData(stateKey, next);
    void client.invalidateQueries({ queryKey: ["status", target.projectId] });
    // The chat keeps the panes its page had open, and takes its new chat's tab's place.
    setPanesByTab((all) => ({ ...all, [threadId]: all[NEW_TAB] ?? noPanes, [NEW_TAB]: noPanes }));
    if (view.kind === "new" && view.target && newKey) dropNewTab(view.target, newKey);
    // The chat on `tab`; the page it was started from, if a new chat's, back on Chat for the next.
    setMainTabs((tabs) => {
      const next = new Map(tabs);
      if (view.kind === "new") next.delete(mainKey);
      if (tab !== "chat") next.set(threadId, tab);
      return next;
    });
    setView({ kind: "thread", threadId });
    const created = next.threads.find((t) => t.id === threadId);
    if (created && !spec) void chatFor(created).regenerate(); // the first reply
  };

  /** Tabs' keys in the order they were shown, latest last (a new chat's too): where closing one goes back to. */
  const shownBefore = useRef<string[]>([]);
  const shownTab = shownKey ?? newKey;
  useEffect(() => {
    if (shownTab) shownBefore.current = [...shownBefore.current.filter((key) => key !== shownTab), shownTab];
  }, [shownTab]);
  /** Of `candidates`, the tab shown most recently. */
  const lastShown = (candidates: Tab[]) => {
    for (const key of [...shownBefore.current].reverse()) {
      const tab = candidates.find((t) => t.key === key);
      if (tab) return tab;
    }
  };
  /** Of the place's tabs and new chats' tabs, the key of the one shown most recently. */
  const lastShownKey = (keys: string[]) => [...shownBefore.current].reverse().find((key) => keys.includes(key));
  /** Shows a new chat's tab in the place shown: its page as it was, if it's shown. */
  const openNewTab = (key: string) => {
    if (view.kind === "new") setView({ ...view, tab: key });
    else if (place) setView({ kind: "new", target: place, tab: key });
  };
  /** The place's new chat: the one there is, if there's one, rather than another. */
  const showNewChat = (target: Target) => {
    const newest = (newTabsByPlace[placeKey(target)] ?? []).at(-1);
    if (newest) setView({ kind: "new", target, tab: newest });
    else startNew(target);
  };
  /**
   * Other agents' chats are only in worktrees, so only in projects. One shows once it's read, so it
   * doesn't show empty first, unless something else is shown by then.
   */
  const showTab = (projectId: string | null, tab: Tab) => {
    if (tab.kind === "chat") setView({ kind: "thread", threadId: tab.thread.id });
    else if (projectId) {
      const before = chosenView;
      void client
        .ensureQueryData(agentThreadQuery(tab.thread))
        .catch(() => {})
        .then(() => setView((current) => (current === before ? { kind: "agent", projectId, thread: tab.thread } : current)));
    }
  };
  /** `tab` is leaving the tabs: if it's shown, show the one shown before it, else its neighbor, else a new chat. */
  const leaveTab = (tab: Tab) => {
    if (tab.key !== shownKey || !place || !atPlace) return;
    const i = tabs.findIndex((t) => t.key === tab.key);
    const rest = tabs.filter((t) => t.key !== tab.key);
    const next = lastShown(rest) ?? rest[i] ?? rest[i - 1];
    if (next) showTab(place.projectId, next);
    else startNew(place);
  };
  const setArchived = (threadId: string, archived: boolean) =>
    update(
      () => api.archiveThread(threadId, archived),
      (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? { ...t, archivedAt: archived ? Date.now() : undefined } : t)) }),
    ).catch(report);
  // Bumped by each click on a worktree, so only the last one's tab shows.
  const worktreeClicks = useRef(0);

  /** Adds the repository at `path`, or asks for a folder; then opens a new chat in it. Its ID; null for none added. */
  const addProject = async (path?: string): Promise<string | null> => {
    const { state: next, projectId, error } = await api.addProject(path);
    if (error) {
      await confirm({ title: "Couldn’t add that folder", description: error });
      return null;
    }
    client.setQueryData(stateKey, next);
    client.setQueryData<Suggestion[]>(["suggestions"], (current) =>
      current?.filter((s) => !next.projects.some((p) => p.path === s.path)),
    );
    if (projectId) startNew(projectTarget(projectId));
    return projectId ?? null;
  };

  /** A skill as a Markdown file, to send with the message that asks for it (none until they've loaded). */
  const skillFiles = (id: SkillId): FileUIPart[] => {
    const skill = skills?.find((s) => s.id === id);
    return skill ? [{ type: "file", mediaType: "text/markdown", filename: `${id}.md`, url: textDataUrl(skill.content, "text/markdown") }] : [];
  };
  /**
   * Has the worktree's agent do `text`, with `files`, as if it were typed into its chat's Spec: the
   * chat shown, if it's there, else the one there written in last, as its spec (one shown as a
   * conversation is shown as its spec from then on), a new item of it. With no chat there, a new
   * one (keeping what's open beside the chat shown, if it's there).
   */
  const instructIn = (projectId: string, worktreePath: string, text: string, files: FileUIPart[]) => {
    const there = (t: Thread | undefined): t is Thread => !!t && t.projectId === projectId && t.worktreePath === worktreePath && !t.archivedAt;
    const chat = there(thread) ? thread : (state?.threads.filter(there).sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null);
    if (!chat) {
      const here = at?.projectId === projectId && at.worktreePath === worktreePath;
      return startNew({ projectId, worktreePath }, { id: Date.now(), text, worktreeName: "" }, files, here ? panes : noPanes);
    }
    if (modeOf(chat) !== "spec") void update(() => api.setThreadMode(chat.id, "spec")).catch(report);
    void update(() => api.sendSpec(chat.id, text, files)).catch(report);
  };

  /** Where a new chat goes: the place shown, else the first project, else none. */
  const newChatTarget = (): Target =>
    place && view.kind !== "new"
      ? place
      : view.kind === "new" && view.target
        ? view.target
        : state?.projects[0]
          ? projectTarget(state.projects[0].id)
          : noProject;

  /** Whether `current` shows something in the project (and in the worktree, if given: it, or for a task, one of its branches, which go with it). */
  const showing = (current: View | null, projectId: string, worktreePath?: string) => {
    const at =
      current?.kind === "new"
        ? current.target
        : current?.kind === "thread"
          ? state?.threads.find((t) => t.id === current.threadId)
          : current?.kind === "agent"
            ? agentTarget(current)
            : null;
    if (!at || at.projectId !== projectId) return false;
    return worktreePath === undefined || at.worktreePath === worktreePath || (!!state && taskPlace(state.projects, at).worktreePath === worktreePath);
  };

  const actions = useStableCallbacks({
    /** The sidebar's New chat, and ⌘N: the new chat shown, else the place's newest new chat, else a new one. */
    openNewChat: () => {
      if (view.kind === "new") return;
      showNewChat(newChatTarget());
    },
    /** A worktree's row, with no chat of the app's: its new chat. */
    openNewChatAt: (projectId: string, worktreePath: string) => showNewChat({ projectId, worktreePath }),
    newChatIn: (projectId: string) => startNew(projectTarget(projectId)),
    createProject: (name: string) =>
      (async () => {
        const { state: next, projectId, error } = await api.createProject(name);
        client.setQueryData(stateKey, next);
        startNew(projectTarget(projectId));
        if (error) report(new Error(error));
      })().catch(report),
    openProjectSettings: (projectId: string) => {
      setSettingsSection(`project:${projectId}`);
      setSettingsOpen(true);
    },
    /** Resolves once it's renamed, or once it's said why it can't be. */
    renameWorktree: (projectId: string, worktreePath: string, name: string) =>
      api.renameWorktree(projectId, worktreePath, name).then(
        (next) => {
          client.setQueryData(stateKey, next);
          void client.invalidateQueries({ queryKey: ["status", projectId] });
        },
        (err: unknown) => void confirm({ title: "Couldn’t rename the branch", description: errorMessage(err) }),
      ),
    /** From a Claude Code chat's tab: a new chat in its worktree, with the chat attached. */
    continueInVoid: (agentThread: AgentThread) =>
      void (async () => {
        if (!at?.projectId) return;
        startNew({ projectId: at.projectId, worktreePath: agentThread.worktreePath }, undefined, [await agentChatFile(agentThread)]);
      })().catch(report),
    /** On the new chat page: another agent's chat it suggests, attached to it (once). */
    attachAgentChat: (agentThread: AgentThread) =>
      void (async () => {
        const file = await agentChatFile(agentThread);
        setView((current) => {
          const shown = current ?? view;
          if (shown.kind !== "new" || shown.files?.some((f) => f.filename === file.filename)) return shown;
          return { ...shown, files: [...(shown.files ?? []), file] };
        });
      })().catch(report),
    renameProject: (projectId: string, name: string) =>
      update(
        () => api.renameProject(projectId, name),
        (s) => ({ ...s, projects: s.projects.map((p) => (p.id === projectId ? { ...p, name } : p)) }),
      ).catch(report),
    /** Resolves to why the folder can't be the project's, if it can't. */
    setProjectFolder: async (projectId: string, path?: string | null) => {
      const { state: next, error } = await api.setProjectFolder(projectId, path);
      client.setQueryData(stateKey, next);
      void client.invalidateQueries({ queryKey: ["status", projectId] });
      void client.invalidateQueries({ queryKey: ["agent-threads", projectId] });
      return error;
    },
    /** A new chat in the agent chat's worktree, with that chat attached to go on from. */
    continueChat: (file: FileUIPart) => {
      if (view.kind === "agent") startNew(agentTarget(view), undefined, [file]);
    },
    mergeBranches: (projectId: string, task: string) =>
      void (async () => {
        const project = state?.projects.find((p) => p.id === projectId);
        const worktree = project?.worktrees.find((w) => w.path === task);
        const skill = (await client.ensureQueryData({ queryKey: ["skills"], queryFn: api.skills })).find((s) => s.id === "merge-worktrees");
        if (!project || !worktree || !skill) return;
        instructIn(projectId, task, mergeMessage(skill.content, worktree.branch ?? worktree.label, project.defaultBranch), []);
      })().catch(report),
    createPrIn: (projectId: string, worktreePath: string) => instructIn(projectId, worktreePath, "Create a PR", skillFiles("create-pr")),
    mergePrIn: (projectId: string, worktreePath: string, number: number) =>
      instructIn(projectId, worktreePath, `Merge PR #${number}`, skillFiles("merge-pr")),
    archiveWorktree: (projectId: string, worktreePath: string) =>
      void (async () => {
        const project = state?.projects.find((p) => p.id === projectId);
        const worktree = project?.worktrees.find((w) => w.path === worktreePath);
        if (!project || !worktree) return;
        // With uncommitted changes, ask first; they stay in its folder either way.
        const status = client.getQueryData<Record<string, WorktreeStatus>>(["status", projectId])?.[worktreePath];
        if (status && status.added + status.removed > 0) {
          const sure = await confirm({
            title: `Archive “${worktree.label}”?`,
            description: `This worktree has uncommitted changes (+${status.added} −${status.removed}). Are you sure you want to archive it?`,
            action: "Archive",
          });
          if (!sure) return;
        }
        // Shown there: a new chat in a new worktree instead.
        if (showing(view, projectId, worktreePath)) startNew(projectTarget(projectId));
        await update(
          () => api.archiveWorktree(projectId, worktreePath, true),
          (s) => ({
            ...s,
            projects: s.projects.map((p) =>
              p.id === projectId ? { ...p, worktrees: p.worktrees.filter((w) => w.path !== worktreePath), archived: [...p.archived, worktree] } : p,
            ),
          }),
        );
      })().catch(report),
    restoreWorktree: (projectId: string, worktreePath: string) =>
      update(() => api.archiveWorktree(projectId, worktreePath, false)).catch(report),
    openPlace: (projectId: string | null, worktreePath: string | null) => {
      const click = ++worktreeClicks.current;
      // Other agents' chats are only in worktrees.
      const agents = projectId && worktreePath ? client.ensureQueryData(agentThreadsQuery(projectId)) : Promise.resolve([]);
      void agents
        .catch((): AgentThread[] => [])
        .then((found) => {
          const current = client.getQueryData<AppState>(stateKey);
          if (click !== worktreeClicks.current || !current) return;
          const { tabs } = placeTabs(current.threads, found, { projectId, worktreePath }, null);
          const newest = (list: Tab[]) => list.reduce<Tab | undefined>((n, t) => (n && n.thread.updatedAt >= t.thread.updatedAt ? n : t), undefined);
          // None shown there yet: its newest chat.
          const tab = lastShown(tabs) ?? newest(tabs);
          if (tab) showTab(projectId, tab);
          else startNew({ projectId, worktreePath });
        });
    },
    /** A chat that waits on the user, as a tab again if it was closed. */
    openChat: (threadId: string) => {
      const chat = state?.threads.find((t) => t.id === threadId);
      if (!chat) return;
      if (chat.archivedAt) setArchived(chat.id, false);
      setView({ kind: "thread", threadId });
    },
    /** Asks the shown worktree's agent to do something: in the chat shown, if it's this app's and not busy, else in a new one there. */
    removeProject: (projectId: string) =>
      void (async () => {
        const project = state?.projects.find((p) => p.id === projectId);
        if (!project) return;
        // Nothing on disk goes; a project with a folder comes back, chats and all, when that folder's added again.
        const sure = await confirm({
          title: `Remove “${project.name}”?`,
          description: "Are you sure you want to remove this project from the sidebar?",
          action: "Remove",
        });
        if (!sure) return;
        // What's shown there goes with it, not after: the first project's new chat, as at the start.
        setView((current) => (showing(current, projectId) ? null : current));
        await update(
          () => api.removeProject(projectId),
          (s) => ({
            ...s,
            projects: s.projects.filter((p) => p.id !== projectId),
            threads: s.threads.filter((t) => t.projectId !== projectId),
          }),
        );
      })().catch(report),
    deleteWorktree: (projectId: string, worktreePath: string) =>
      void (async () => {
        const { label, detail } = await api.worktreeDeletion(projectId, worktreePath);
        if (!(await confirm({ title: `Delete “${label}”?`, description: detail, action: "Delete", danger: true }))) return;
        try {
          const { state: next, deleted } = await api.deleteWorktree(projectId, worktreePath);
          client.setQueryData(stateKey, next);
          if (deleted) {
            setView((current) =>
              showing(current, projectId, worktreePath) ? { kind: "new", target: projectTarget(projectId) } : current,
            );
          }
        } catch (err) {
          void client.invalidateQueries({ queryKey: stateKey });
          await confirm({ title: `Couldn’t delete “${label}”`, description: errorMessage(err) });
        } finally {
          void client.invalidateQueries({ queryKey: ["status", projectId] });
        }
      })().catch(report),
    openTab: (projectId: string | null, tab: Tab) => showTab(projectId, tab),
    close: (tab: Tab) => {
      leaveTab(tab);
      if (tab.kind === "chat") setArchived(tab.thread.id, true);
    },
    openNew: openNewTab,
    closeNew: (key: string) => {
      if (!place) return;
      dropNewTab(place, key);
      if (key !== newKey || !atPlace) {
        // Not shown, or one of a new worktree's: another of its new chats' tabs shows.
        const rest = newTabs.filter((k) => k !== key);
        if (key === newKey && rest.length) openNewTab(rest.at(-1)!);
        return;
      }
      // Back to the place's tab shown before it (a chat's, or a new chat's), else its last chat; with none, in a worktree, a new worktree's chat.
      const others = newTabs.filter((k) => k !== key);
      const back = lastShownKey([...tabs.map((t) => t.key), ...others]) ?? tabs.at(-1)?.key ?? others.at(-1);
      const backTab = tabs.find((t) => t.key === back);
      if (backTab) showTab(place.projectId, backTab);
      else if (back) openNewTab(back);
      else if (place.projectId && place.worktreePath !== null) startNew(projectTarget(place.projectId));
    },
    reopen: (tab: Tab) => {
      if (tab.kind === "chat") setArchived(tab.thread.id, false);
      if (at) showTab(at.projectId, tab);
    },
    markRead: (threadId: string) => {
      const readAt = Date.now();
      update(
        () => api.markRead(threadId),
        (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? { ...t, readAt, unread: undefined } : t)) }),
      ).catch(report);
    },
    markUnread: (threadId: string) =>
      update(
        () => api.markUnread(threadId),
        (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? { ...t, unread: true as const } : t)) }),
      ).catch(report),
    finishRename: (threadId: string, title: string | null) => {
      if (!title) return;
      update(
        () => api.renameThread(threadId, title),
        (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? { ...t, title } : t)) }),
      ).catch(report);
    },
    remove: (threadId: string) => {
      const gone = state?.threads.find((t) => t.id === threadId);
      if (!gone) return;
      void (async () => {
        if (!(await confirm({ title: `Delete “${gone.title}”?`, description: "This can’t be undone.", action: "Delete", danger: true }))) return;
        const next = await api.deleteThread(threadId);
        leaveTab({ kind: "chat", key: gone.id, thread: gone });
        client.setQueryData(stateKey, next);
      })().catch(report);
    },
    reorder: (kind: SortableKind, parent: string | null, ids: string[]) =>
      update(() => api.reorder(kind, parent, ids), (s) => reorderState(s, kind, parent, ids)).catch(report),
    openSettings: () => setSettingsOpen(true),
    openPlugins: () => setView({ kind: "plugins" }),
    /** For the prompts to add a key: Settings, on its API keys. */
    openApiKeys: () => {
      setSettingsSection("providers");
      setSettingsOpen(true);
    },
    answer: (id: string, answer: RequestAnswer) => void api.answerRequest(id, answer).catch(report),
    /** A command from a reply's ▶ button, in the shown chat's terminal. */
    runCommand: (command: string) => {
      if (!cwd) return;
      setSideOpen(true);
      updatePanes((p) => openSide(p, "terminal"));
      void api.terminalRun(cwd, command).catch(report);
    },
    /** A file a reply linked: its tab beside the chat shows, at the line. */
    openFile: (file: string, line: number | null) => {
      // For the chat shown now, wherever the user is once it's read.
      const key = shownKey ?? NEW_TAB;
      openWhenRead(client, file, () => {
        setSideOpen(true);
        updatePanes((p) => openFile(p, file, line), key);
      });
    },
    /**
     * A web page a link goes to, beside the chat shown: a pull request in a PR tab, any other page in a browser tab of its
     * own; either way in front, the column shown.
     */
    openUrl: (url: string) => {
      setSideOpen(true);
      if (/^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(url)) return updatePanes((p) => openSide(p, "pr", url));
      const owner = shownKey ?? NEW_TAB;
      const link = `${owner}\n${pageAddress(url)}`;
      const made = linkTabs.current.get(link);
      // Still being made (a double click's second): it shows once it's made.
      if (made?.id === null) return;
      // Open already beside this chat, the tab this link opened or another on its page: that tab comes to the front.
      const tabs = (panesByTab[owner] ?? noPanes).side.flatMap((t) => (t.kind === "browser" ? [t] : []));
      const open =
        tabs.find((t) => t.id === made?.id) ?? tabs.find((t) => pageAddress(client.getQueryData<BrowserState>(["browser", t.id])?.url ?? "") === pageAddress(url));
      if (open) return updatePanes((p) => ({ ...p, shown: open.key }), owner);
      const tab = { id: null as string | null };
      linkTabs.current.set(link, tab);
      void api.browserOpen(shownKey).then(
        (id) => {
          tab.id = id;
          void api.browserNavigate(id, url).catch(() => {});
          updatePanes((p) => openBrowser(p, id), owner);
        },
        (err: unknown) => {
          linkTabs.current.delete(link);
          report(err);
        },
      );
    },
    /** An attachment clicked: it opens in the Files tab beside the chat, read-only. */
    openAttachment: (file: FileUIPart) => {
      setSideOpen(true);
      updatePanes((p) => openFile(p, attachmentKey(file), null));
    },
  });

  /** For the column beside the chat: its tabs. */
  const sideActions = useStableCallbacks({
    show: (key: string) => updatePanes((p) => (p.shown === key ? p : { ...p, shown: key })),
    update: (change: (panes: Panes) => Panes) => updatePanes(change),
    close: closeSideTab,
    openBrowser: (key: string) => {
      // The page is made first; the chat it's for is the one shown now, wherever the user is by then.
      const owner = shownKey ?? NEW_TAB;
      void api.browserOpen(shownKey).then((id) => updatePanes((p) => chooseBrowser(p, key, id), owner), report);
    },
  });
  /** What the suggestion over the input box asks the shown task's agent to do. */
  const prActions = useStableCallbacks({
    mergeBranches: () => task?.projectId && task.worktreePath && actions.mergeBranches(task.projectId, task.worktreePath),
    createPr: () => task?.projectId && task.worktreePath && actions.createPrIn(task.projectId, task.worktreePath),
    mergePr: (number: number) => task?.projectId && task.worktreePath && actions.mergePrIn(task.projectId, task.worktreePath, number),
  });
  // The task's next step, floating over the input box, in its branches too (their work goes into it): not for a new chat that will make a worktree.
  const suggestion =
    atPlace && task?.projectId && task.worktreePath ? (
      <PrSuggestion projectId={task.projectId} task={task.worktreePath} branches={branches} actions={prActions} />
    ) : null;

  // A reply started or ended, or a tool call started or stopped waiting: fetch the state again.
  useEffect(() => api.onStateChanged(() => void client.invalidateQueries({ queryKey: stateKey })), [client]);
  useEffect(() => api.onWorktreeChanged((worktree) => refreshWorktree(client, worktree)), [client]);
  // Each chat's folder's instruction files, read ahead: its card shows with the chat, not a moment after, pushing it down.
  const folders = useMemo(() => [...new Set(state?.threads.flatMap((t) => (t.worktreePath ? [t.worktreePath] : [])))].join("\n"), [state?.threads]);
  useEffect(() => {
    for (const folder of folders.split("\n")) if (folder) void client.prefetchQuery(instructionsQuery(folder));
  }, [client, folders]);

  // A chat's agent ran a command in the terminal: its tab beside that chat comes to the front, and the column shows.
  useEffect(
    () =>
      api.onShowPanel((_kind, threadId) => {
        setSideOpen(true);
        updatePanes((p) => openSide(p, "terminal"), threadId);
      }),
    [],
  );
  // A chat's agent opened a page: it gets a tab of its own beside that chat, in front, and the column shows.
  useEffect(
    () =>
      api.onBrowserOpened((threadId, id) => {
        setSideOpen(true);
        updatePanes((p) => openBrowser(p, id), threadId);
      }),
    [],
  );
  // A web link clicked anywhere in the app opens beside the chat (see openUrl); ⌘-clicked (Ctrl, off a Mac), in the system's browser.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const href = (event.target as Element | null)?.closest?.("a[href]")?.getAttribute("href");
      if (!href || !/^https?:\/\//i.test(href) || event.defaultPrevented || event.button !== 0) return;
      event.preventDefault();
      if (api.platform === "darwin" ? event.metaKey : event.ctrlKey) void api.openExternal(href).catch(report);
      else actions.openUrl(href);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  // A link clicked in an agent's visual (see Widget), as the app's own are.
  useEffect(() => {
    const onLink = (event: Event) => {
      const { url, outside } = (event as CustomEvent<{ url: string; outside: boolean }>).detail;
      if (outside) void api.openExternal(url).catch(report);
      else actions.openUrl(url);
    };
    window.addEventListener("dispatch:open-link", onLink);
    return () => window.removeEventListener("dispatch:open-link", onLink);
  }, []);
  // Browser tabs' addresses and titles, for their tabs and toolbars.
  useEffect(() => api.onBrowserState((id, state) => client.setQueryData(["browser", id], state)), [client]);

  // A notification that a chat waits on the user was clicked: show that chat.
  useEffect(() => api.onOpenChat((threadId) => actions.openChat(threadId)), []);
  // A chat a reply links was clicked (see Markdown's ChatLink): show that chat.
  useEffect(() => {
    const onChat = (event: Event) => actions.openChat((event as CustomEvent<string>).detail);
    window.addEventListener("dispatch:open-chat", onChat);
    return () => window.removeEventListener("dispatch:open-chat", onChat);
  }, []);

  // A chat was saved with a message to reply to (a task's branch's first, or one the task sent it): its reply starts, as saved.
  useEffect(
    () =>
      api.onChatReply(
        (threadId) =>
          void (async () => {
            const { replyAsSaved, replyGoing } = await import("./chat");
            // The last reply may still be closing here (a spec's next one asked for as it ends, say): this one waits for it.
            for (let waited = 0; replyGoing(threadId) && waited < 10_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
            // Read as saved now; the page's copy follows from the change it was told of.
            const chat = (await api.getState()).threads.find((t) => t.id === threadId);
            if (!chat || chat.messages.at(-1)?.role !== "user") return;
            replyAsSaved(chat);
          })().catch(report),
      ),
    [client],
  );

  // Settings… in the app menu (⌘,).
  useEffect(() => api.onOpenSettings(() => setSettingsOpen(true)), []);
  // Signed out of GitHub (Disconnect, in Settings): the page to sign in on, with Settings shut, so signing in again is the app.
  const signedOut = account?.signedIn === false;
  useEffect(() => {
    if (signedOut) setSettingsOpen(false);
  }, [signedOut]);

  /** Shows the tab after (1) or before (-1) the shown one, wrapping around: the chats', then the new chats'. */
  const openNeighbor = (step: 1 | -1) => {
    if (!at) return;
    const keys = [...tabs.map((t) => t.key), ...newTabs];
    const i = keys.indexOf(shownKey ?? newKey ?? NEW_TAB);
    const nextKey = keys[(i + step + keys.length) % keys.length];
    const next = tabs.find((t) => t.key === nextKey);
    if (next) showTab(at.projectId, next);
    else if (nextKey && nextKey !== newKey) openNewTab(nextKey);
  };

  // Claude's keyboard shortcuts. The main process catches them wherever the focus is.
  const commands = useStableCallbacks({
    run: (command: AppCommand, inBrowser: boolean) => {
      switch (command) {
        case "new-chat":
          return actions.openNewChat();
        case "next-chat":
          return openNeighbor(1);
        case "previous-chat":
          return openNeighbor(-1);
        case "toggle-terminal":
          return toggle("terminal");
        case "toggle-side":
          return toggle("side");
        case "close-pane": {
          // The column beside the chat, when it has the focus (a browser tab's page has it outside this page).
          const pane = inBrowser ? "side" : document.activeElement?.closest<HTMLElement>("[data-pane]")?.dataset.pane;
          if (pane === "side" && sideShown && panes.shown) closeSideTab(panes.shown);
          return;
        }
        case "close-tab": {
          // The tab in front where the user is: beside the chat (in Files, the file in front; with none, Files itself),
          // or the chat's own (as its × does; a new chat's even when it's the only tab).
          if ((inBrowser || lastArea.current === "side") && sideShown && panes.shown) {
            const front = panes.side.find((t) => t.key === panes.shown);
            if (front?.kind === "files" && front.active) return void closeFileTab(front.active, confirm, (file) => updatePanes((p) => closeFile(p, file)));
            return closeSideTab(panes.shown);
          }
          const shown = tabs.find((t) => t.key === shownKey);
          if (shown) return actions.close(shown);
          if (newKey && (newInPlace || newTabs.length > 1)) actions.closeNew(newKey);
        }
      }
    },
  });
  useEffect(() => api.onCommand(commands.run), [commands]);

  // The open chat's replies are seen as they arrive; marked unread, it's read once it's next opened (not while it's open:
  // marked so there, it stays so till then).
  const unseen = thread !== undefined && repliedUnseen(thread);
  useEffect(() => {
    if (thread && (unseen || thread.unread)) actions.markRead(thread.id);
  }, [unseen, thread?.id]);

  if (!state) return null;
  if (account && !account.signedIn) return <SignIn account={account} />;

  // The header's tabs, in the order they were dragged into. Over a chat of the app's: Spec; Chat, while it's a chat or since
  // it's been opened, with an ×; and Tests. Over a new chat's page, the mode it'll start in's; over another agent's chat, Chat,
  // which it is. Chat and Spec are the chat's mode: picking one switches it.
  const shownMode: ChatMode = thread ? modeOf(thread) : agentThread ? "legacy" : appMode;
  const chatShown = shownMode === "legacy" || (!!thread && chatOpen.has(thread.id));
  const headerTabs = tabOrder
    .filter((tab) => (tab === "chat" ? chatShown : tab === "spec" ? !!thread || shownMode === "spec" : true))
    .map((tab) => ({ view: tab, closable: tab === "chat" && !!thread }));
  /** The chat's own mode (each chat keeps its own), shown at once and then saved; Spec, the app's too, which new chats start in. */
  const pickMode = (chat: Thread, mode: ChatMode) => {
    const id = chat.id;
    setPicked((modes) => new Map(modes).set(id, mode));
    // Saved, or not: shown as the chat has it, unless it's been picked again since.
    const saved = () =>
      setPicked((modes) => {
        if (modes.get(id) !== mode) return modes;
        const rest = new Map(modes);
        rest.delete(id);
        return rest;
      });
    update(() => api.setThreadMode(id, mode)).then(
      () => {
        saved();
        if (mode === "spec" && client.getQueryData<AiSettings>(aiSettingsKey)?.mode !== "spec") setChatMode("spec");
      },
      (err) => {
        saved();
        report(err);
      },
    );
  };
  const pickTab = (tab: MainView) => {
    if (tab === "tests" && mainTab !== "tests") api.trackPane("tests");
    setMainTabs((tabs) => new Map(tabs).set(mainKey, tab === "tests" ? "tests" : "chat"));
    const mode = tab === "spec" ? "spec" : "legacy";
    if (!thread || tab === "tests" || modeOf(thread) === mode) return;
    // Spec, picked over the chat, keeps its Chat tab, until it's closed.
    if (mode === "spec") setChatOpen((open) => new Set(open).add(thread.id));
    pickMode(thread, mode);
  };
  /** A chat as its spec, on its Spec tab: what's sent to it there (Refresh's message, say) shows. */
  const showSpec = (chat: Thread) => {
    setMainTabs((tabs) => new Map(tabs).set(chat.id, "chat"));
    if (modeOf(chat) !== "spec") pickMode(chat, "spec");
  };
  /** View Chat, from the Spec tab's right-click menu: its Chat tab, shown and picked. */
  const viewChat = () => {
    if (!thread) return;
    setChatOpen((open) => new Set(open).add(thread.id));
    pickTab("chat");
  };
  /** The Chat tab's ×: it's hidden; if it was the chat's mode, Spec is. */
  const closeChat = () => {
    if (!thread) return;
    setChatOpen((open) => {
      const rest = new Set(open);
      rest.delete(thread.id);
      return rest;
    });
    if (modeOf(thread) === "legacy") pickMode(thread, "spec");
  };

  // The header's buttons, kept in the window's top right corner: at the right of the chat's header
  // while the column beside it is hidden, and of the column's top row while it shows.
  const toggles = (
    <div className="panel-toggles">
      {TOGGLES.filter(({ kind }) => kind === "side" || cwd !== null).map(({ kind, label, icon, keys }) => (
        <Tip
          key={kind}
          label={
            <>
              {label}
              <span className="tip-keys">{keys}</span>
            </>
          }
        >
          <button
            type="button"
            className={clsx("icon-button", isOpen(kind) && "on")}
            aria-label={label}
            aria-pressed={isOpen(kind)}
            onClick={() => toggle(kind)}
          >
            {icon}
          </button>
        </Tip>
      ))}
    </div>
  );

  return (
    <>
      <Group
        orientation="horizontal"
        className="app"
        defaultLayout={sidebarLayout.defaultLayout}
        onLayoutChanged={sidebarLayout.onLayoutChanged}
      >
        {/* Keeps its width in pixels as the window resizes. */}
        <Panel id="sidebar" defaultSize="264px" minSize="200px" maxSize="480px" groupResizeBehavior="preserve-pixel-size">
          <Sidebar
            state={state}
            currentProject={at?.projectId ?? null}
            current={place && atPlace ? place : null}
            openThreadId={thread?.id ?? null}
            shownKey={shownKey}
            newChatShown={view.kind === "new"}
            pluginsShown={view.kind === "plugins"}
            actions={actions}
          />
        </Panel>
        <Separator className="split-handle" />
        <Panel id="main" minSize="400px">
          {/* The chat; beside it, a column of tabs: changes, the terminal, the browser, pull requests, CI, files. */}
          <main className="main">
            {view.kind === "plugins" && (
              <Suspense fallback={null}>
                <PluginsPage />
              </Suspense>
            )}
            {/* An attachment clicked in the chat opens in the Files tab. */}
            {view.kind !== "plugins" && <OpenAttachment.Provider value={actions.openAttachment}>
              <Group orientation="horizontal" className="main-split">
                <ChatPane>
                  <Group orientation="vertical" className="chat-split">
                    <Panel id="conversation" minSize="160px" className="conversation">
                      <header className="bar main-header">
                        <MainTabs
                          tabs={headerTabs}
                          view={mainTab === "tests" ? "tests" : shownMode === "spec" ? "spec" : "chat"}
                          // Over a chat of the app's whose Chat tab doesn't show: right-clicking Spec, View Chat shows it. Nowhere else.
                          menus={thread && !chatShown ? { spec: [{ label: "View Chat", run: viewChat }] } : undefined}
                          onChange={pickTab}
                          onClose={closeChat}
                          onMove={moveTab}
                        >
                          {/* The place's chats are rows in the sidebar; its closed ones are here. */}
                          {closed.length > 0 && <PastChats closed={closed} onReopen={actions.reopen} />}
                        </MainTabs>
                        {!sideShown && toggles}
                      </header>
                      <KeptChats shown={thread?.id ?? null} kept={kept}>
                        {(id) => {
                          const kept = state.threads.find((t) => t.id === id);
                          if (!kept) return null;
                          // What's only the shown one's: the requests waiting and the next step, the agents running.
                          const shown = kept.id === thread?.id;
                          return (
                            <Suspense fallback={null}>
                              <ThreadView
                                thread={kept}
                                mode={modeOf(kept)}
                                tab={mainTabs.get(kept.id) ?? "chat"}
                                onSpec={() => showSpec(kept)}
                                requests={shown ? threadRequests : noRequests}
                                agentsRunning={shown ? agentsRunning : 0}
                                since={state.replyingSince[kept.id]}
                                onAnswer={actions.answer}
                                // A command in a reply runs in the chat's terminal, if it has a folder.
                                onRun={kept.worktreePath !== null ? actions.runCommand : undefined}
                                onOpenFile={actions.openFile}
                                onSend={(text, files) => update(() => api.sendMessage(kept.id, text, files))}
                                onSendSpec={(text, files) => update(() => api.sendSpec(kept.id, text, files))}
                                onModelChange={(model) =>
                                  update(
                                    () => api.setThreadModel(kept.id, model),
                                    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === kept.id ? { ...t, model } : t)) }),
                                  ).catch(report)
                                }
                                onOpenSettings={actions.openApiKeys}
                                suggestion={shown ? suggestion : undefined}
                              />
                            </Suspense>
                          );
                        }}
                      </KeptChats>
                      {thread ? null : agentThread && mainTab === "chat" ? (
                        <Suspense fallback={null}>
                          <AgentThreadView
                            key={`${agentThread.agent}:${agentThread.id}`}
                            thread={agentThread}
                            onRun={actions.runCommand}
                            onOpenFile={actions.openFile}
                            onContinue={actions.continueChat}
                            suggestion={suggestion}
                          />
                        </Suspense>
                      ) : (
                        <>
                          {mainTab === "tests" && (
                            // Before there's a chat (or for another agent's), the tests of the worktree it's in, as cached; for a
                            // new worktree, those of the folder it's made from, each cleared, as it will have them. Refresh
                            // waits for a chat, to ask its agent.
                            <div className="thread">
                              <div className="messages">
                                <div className="messages-inner">
                                  <FileLinks worktree={testsAt} onOpen={actions.openFile}>
                                    <TestsView
                                      worktree={testsAt}
                                      fresh={!!at && at.worktreePath === null}
                                      messages={[]}
                                      requests={[]}
                                      onAnswer={actions.answer}
                                    />
                                  </FileLinks>
                                </div>
                              </div>
                            </div>
                          )}
                          {/* Kept while its Tests tab shows, so what's typed in it stays. */}
                          {!agentThread && (
                            <div className="new-chat-kept" hidden={mainTab === "tests"}>
                              <NewChat
                                key={send?.id}
                                state={state}
                                suggestions={suggestions}
                                suggestion={suggestion}
                                target={view.kind === "new" ? view.target : null}
                                initialText={send?.text}
                                autoSubmit={send !== undefined}
                                files={files}
                                // Until the user picks something, the page shown is the default one.
                                onAddFiles={(added) =>
                                  setView((current) => {
                                    const shown = current ?? view;
                                    return shown.kind === "new" ? { ...shown, files: [...(shown.files ?? []), ...added] } : shown;
                                  })
                                }
                                onContinue={actions.attachAgentChat}
                                onRemoveFile={(file) =>
                                  setView((current) => (current?.kind === "new" ? { ...current, files: current.files?.filter((f) => f !== file) } : current))
                                }
                                // Keeps a pending send and the files, so picking another target doesn't reset the composer.
                                onTargetChange={(target) => {
                                  if (view.kind === "new" && view.target && newKey) dropNewTab(view.target, newKey);
                                  if (newKey) addNewTab(target, newKey);
                                  setView({ kind: "new", target, send, files, tab: newKey ?? undefined });
                                }}
                                onAddProject={addProject}
                                onOpenSettings={actions.openApiKeys}
                                onSubmit={(target, text) => startChat(target, text, { files, worktreeName: send?.worktreeName })}
                              />
                            </div>
                          )}
                        </>
                      )}
                    </Panel>
                  </Group>
                </ChatPane>
                {sideShown && (
                  <>
                    <Separator className="split-handle" />
                    <Panel id="side" defaultSize="45%" minSize="280px">
                      <Suspense fallback={<div className="bar side-tabs">{toggles}</div>}>
                        <SidePanel
                          panes={panes}
                          toggles={toggles}
                          cwd={cwd}
                          projectId={at?.projectId ?? null}
                          // The page is a native view drawn over the app, so it hides while a dialog is open.
                          browserVisible={!settingsOpen && !confirming}
                          actions={sideActions}
                        />
                      </Suspense>
                    </Panel>
                  </>
                )}
              </Group>
            </OpenAttachment.Provider>}
          </main>
        </Panel>
      </Group>
      <SettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        section={settingsSection}
        onSectionChange={setSettingsSection}
        state={state}
        onUnarchive={(threadId) => update(() => api.archiveThread(threadId, false)).catch(report)}
        onDelete={actions.remove}
        onRestoreWorktree={actions.restoreWorktree}
        onDeleteWorktree={actions.deleteWorktree}
        onRenameProject={actions.renameProject}
        onSetProjectFolder={actions.setProjectFolder}
      />
    </>
  );
}

/** Another agent's chat as a Markdown file, to go on with it in a new chat. */
async function agentChatFile(agentThread: AgentThread): Promise<FileUIPart> {
  const [messages, { chatFile }] = await Promise.all([api.readAgentThread(agentThread.agent, agentThread.id), import("./chatFile")]);
  return chatFile(agentThread, messages);
}

const noRequests: UserRequest[] = [];

/** A place's key, for its new chats' tabs. */
const placeKey = (place: Target) => `${place.projectId ?? ""}\0${place.worktreePath ?? ""}`;

/** The task a place is in: the place, or for a task's branch, its task. */
/** The chat's pane, beside the side panel: menus and tooltips opened in it stay in it, clear of the browser there. */
function ChatPane({ children }: { children: ReactNode }) {
  const [pane, setPane] = useState<HTMLDivElement | null>(null);
  return (
    <Panel id="chat" minSize="360px" className="main-pane" elementRef={setPane}>
      <PopupBoundary.Provider value={pane}>{children}</PopupBoundary.Provider>
    </Panel>
  );
}

function taskPlace(projects: Project[], place: Target): Target {
  const project = projects.find((p) => p.id === place.projectId);
  const task = place.worktreePath ? project?.worktrees.find((w) => w.path === place.worktreePath)?.task : undefined;
  return task ? { projectId: place.projectId, worktreePath: task } : { projectId: place.projectId, worktreePath: place.worktreePath };
}

/** A task's branches. */
function branchesOf(projects: Project[], task: Target): Worktree[] {
  if (!task.worktreePath) return [];
  return projects.find((p) => p.id === task.projectId)?.worktrees.filter((w) => w.task === task.worktreePath) ?? [];
}

/** Where an agent chat ran, as a new chat's target. */
const agentTarget = (view: { projectId: string; thread: AgentThread }): Target => ({
  projectId: view.projectId,
  worktreePath: view.thread.worktreePath,
});

/** The state with one list in the new order, matching what the main process will save. */
function reorderState(state: AppState, kind: SortableKind, parent: string | null, ids: string[]): AppState {
  const rank = new Map(ids.map((id, i) => [id, i]));
  const byRank =
    <T,>(key: (item: T) => string) =>
    (a: T, b: T) =>
      (rank.get(key(a)) ?? 0) - (rank.get(key(b)) ?? 0);

  if (kind === "project") return { ...state, projects: [...state.projects].sort(byRank((p) => p.id)) };
  return {
    ...state,
    projects: state.projects.map((p) => (p.id === parent ? { ...p, worktrees: [...p.worktrees].sort(byRank((w) => w.path)) } : p)),
  };
}
