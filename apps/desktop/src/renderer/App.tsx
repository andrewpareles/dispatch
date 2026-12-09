import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { FileUIPart } from "ai";
import clsx from "clsx";
import { ArrowLeft, LoaderCircle, PanelRight } from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import type { AgentPlace, AgentThread, AiSettings, AppCommand, NewProjectKind, AppState, BrowserState, ChatMode, Project, RequestAnswer, SkillId, SortableKind, Suggestion, Thread, UserRequest, Visibility, Worktree, WorktreeStatus } from "../shared/types";
import { repliedUnseen } from "./activity";
import { api, errorMessage } from "./api";
import { agentKey, agentTabValue, MainTabs, NEW_TAB, PastChats, placeTabs, useMainTabOrder, type AgentTab, type MainTab, type MainView, type Tab } from "./ChatTabs";
import type { MenuEntry } from "./RightClickMenu";
import { EyeToggle } from "./Eye";
import { Kanban } from "./Kanban";
import { RemoteTaskPage } from "./RemoteTask";
import { BotFeedbackSuggestion, BotPage, latestRuns, ReviewsView, useBots, useProjectRuns } from "./PrBots";
import { EmptyState } from "./ui/EmptyState";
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
  useProjectStatus,
  useStableCallbacks,
  useSuggestions,
  useUpdateState,
} from "./queries";
import { SettingsModal, type SettingsSection } from "./SettingsModal";
import { closeFileTab } from "./fileDrafts";
import { draftKey, draftOf, setDraft } from "./newChatDrafts";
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
/** A new chat's title while it's being made, as the main process will title it: its first line, cut at 80. */
const firstLine = (text: string) => text.split("\n")[0].trim().slice(0, 80);

/** The tab of a task's agent whose new worktree is being made, until it's there. */
const MAKING = "agent being made";

type Toggle = "terminal" | "side";
/** The header's button: the column beside the chat. */
const TOGGLES: { kind: Toggle; label: string; icon: ReactNode; keys: string }[] = [
  { kind: "side", label: "Side panel", icon: <PanelRight size={16} />, keys: api.platform === "darwin" ? "⌥⌘B" : "Ctrl+Alt+B" },
];

/** What the agent is asked when Create PR, or Merge PR, is clicked. */

/**
 * The new-chat page (with the draft's project/worktree and files, for the new chat's tab `tab`), an
 * existing chat, or another coding agent's chat to read.
 */
export type View =
  | { kind: "new"; target: Target | null; send?: Send; files?: FileUIPart[]; tab?: string }
  | { kind: "thread"; threadId: string }
  | { kind: "agent"; projectId: string; thread: AgentThread }
  | { kind: "plugins" }
  /** Someone else's task, shared with the org: to read. */
  | { kind: "remote"; taskId: string }
  /** A project's review bot's page (null: a new bot's). */
  | { kind: "bot"; projectId: string; botId: string | null }
  /** A chat being started (its worktree and its chat being made): its page at once, quiet until it's there. */
  | { kind: "starting"; key: string }
  /** A project being made: its Kanban at once, quiet until it's there. */
  | { kind: "making-project"; key: string };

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
  /** Chats being started, by key: each one's page there at once (its title, its tab), quiet until it's made. */
  const [starting, setStarting] = useState<ReadonlyMap<string, { title: string; target: Target; spec: boolean }>>(() => new Map());
  /** Projects being made, by key, named: each one's row and its Kanban there at once, quiet until it's made. */
  const [makingProjects, setMakingProjects] = useState<{ key: string; name: string }[]>([]);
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
  /** The header's tabs' order, as dragged. */
  const [tabOrder, moveTab] = useMainTabOrder();
  /**
   * Whose column beside the chat shows, by its key (sideKey: a task's, else a chat's; NEW_TAB, the new-chat page's): each
   * closed, with no tabs, until it's opened there, then as it was left, for as long as the app's open.
   */
  const [sideOpenFor, setSideOpenFor] = useState<ReadonlySet<string>>(() => new Set());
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
  /** Someone else's shared task shown, as the org has it now. */
  const remoteShown = view.kind === "remote" ? state?.remoteTasks.find((t) => t.id === view.taskId) : undefined;
  /** The project whose review bot's page shows. */
  const botProject = (view.kind === "bot" && state?.projects.find((p) => p.id === view.projectId)) || null;
  // Where what's shown is: a chat's place, or the new chat's target; a shared task's project here.
  const at =
    thread ??
    (view.kind === "new"
      ? view.target
      : view.kind === "agent"
        ? agentTarget(view)
        : view.kind === "remote" && remoteShown?.projectId
          ? projectTarget(remoteShown.projectId)
          : view.kind === "bot"
            ? projectTarget(view.projectId)
            : view.kind === "starting"
              ? (starting.get(view.key)?.target ?? null)
              : null);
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
  /** The project whose Kanban shows (docs/design.md, The Kanban): its new chat's page, for the project itself rather than a worktree. */
  const kanbanId = view.kind === "new" && view.target?.worktreePath === null ? view.target.projectId : null;
  const kanbanProject = (kanbanId && state?.projects.find((p) => p.id === kanbanId)) || null;
  /**
   * A chat in a project is shown as its task (docs/design.md, A task): its Spec Manager is its task's first chat, and in a
   * repository, its agents are its branches' chats, oldest first. Elsewhere a chat is its own task.
   */
  const taskRoot = useMemo(() => {
    if (!thread?.projectId || !state) return null;
    if (!atProject?.git || !task?.worktreePath) return thread;
    const chats = state.threads.filter((t) => t.worktreePath === task.worktreePath && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt);
    return chats[0] ?? thread;
  }, [thread, state?.threads, atProject?.git, task?.worktreePath]);
  const agentChats = useMemo(() => {
    if (!taskRoot || !state || !atProject?.git || !task?.worktreePath) return [];
    const inPlace = (path: string) => state.threads.filter((t) => t.worktreePath === path && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt);
    // Oldest first: those working in its worktree (its other chats), and those on branches of their own (a branch's first chat).
    return [
      ...inPlace(task.worktreePath)
        .filter((t) => t.id !== taskRoot.id)
        .map((chat) => ({ key: chat.id, branch: null as (typeof branches)[number] | null, chat })),
      ...branches.flatMap((branch) => {
        const chat = inPlace(branch.path)[0];
        return chat ? [{ key: branch.path, branch, chat }] : [];
      }),
    ].sort((a, b) => a.chat.createdAt - b.chat.createdAt);
  }, [taskRoot, branches, state?.threads, atProject?.git, task?.worktreePath]);
  /** The agent whose chat is shown, if it's one of the task's. */
  const shownAgent = agentChats.find((a) => a.chat.id === thread?.id) ?? null;
  // A task's project's review bots, and their latest runs on its pull request: its Review Bots tab, and their feedback to review.
  const reviewProject = taskRoot && atProject?.git && task?.worktreePath ? atProject.id : null;
  const projectBots = useBots(reviewProject);
  const projectRuns = useProjectRuns(reviewProject);
  const taskStatuses = useProjectStatus(reviewProject);
  const taskPr = task?.worktreePath ? taskStatuses?.[task.worktreePath]?.pr?.number : undefined;
  const taskRuns = useMemo(() => latestRuns(projectRuns, taskPr), [projectRuns, taskPr]);
  /** The Review tab shown, the task's and its bot's: none once another tab's picked. */
  const [reviewFor, setReviewFor] = useState<string | null>(null);
  /** The view shown now, for what finishes later: shown, it moves on to what was made; else it stays where the user went. */
  const viewRef = useRef<View | null>(null);
  viewRef.current = view;
  /** A task's agent being made in a new worktree (a moment): its tab, there at once, shown (as picked) until another is. */
  const [making, setMaking] = useState<{ task: string; label: string; shown: boolean } | null>(null);
  const makingRef = useRef(making);
  makingRef.current = making;
  const makingShown = !!making?.shown && making.task === taskRoot?.id;
  const hideMaking = () => setMaking((m) => (m?.shown ? { ...m, shown: false } : m));
  const reviewsShown = !!reviewFor && reviewFor === taskRoot?.id && projectBots.length > 0;
  // The folder of what's shown (for a new worktree, its repository's checkout): the terminal is its shell. None without a folder.
  const cwd = at?.worktreePath ?? atProject?.path ?? null;
  /** Whose column beside the chat this is: its task's, its agents' too (docs/design.md, A task); else the chat's own. */
  const sideKey = taskRoot?.id ?? shownKey ?? NEW_TAB;
  /** Over the chat, its title alone (docs/design.md, Bar): its task's, else its own; another agent's chat's; a new chat's. */
  const pageTitle = taskRoot?.title ?? thread?.title ?? agentThread?.title ?? "New chat";
  const sideOpen = sideOpenFor.has(sideKey);
  /** Shows or hides the column beside the chat: the shown task's, unless another's key is given. */
  const setSideOpen = (open: boolean, key = sideKey) =>
    setSideOpenFor((keys) => {
      if (keys.has(key) === open) return keys;
      const next = new Set(keys);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  const panes = useMemo(() => {
    const open = panesByTab[sideKey] ?? noPanes;
    return cwd === null ? withoutFolder(open) : open;
  }, [panesByTab, sideKey, cwd]);
  /** Changes what's open with a task: the shown one, unless another's key is given. */
  const updatePanes = (change: (panes: Panes) => Panes, key = sideKey) =>
    setPanesByTab((all) => {
      const current = all[key] ?? noPanes;
      const next = change(current);
      return next === current ? all : { ...all, [key]: next };
    });
  /** The column beside the chat shows: it's been opened for the task, and the task has a tab there. */
  const sideShown = sideOpen && panes.side.length > 0;
  /**
   * The column beside the chat hides and shows (the task's own); opened with nothing in it, a new tab's there to choose
   * in. For the terminal, its tab comes to the front with the column showing, and once it's there, the column hides.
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
      const box = document.querySelector<HTMLTextAreaElement>(".conversation .composer textarea, .kanban .composer textarea");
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
  const startChat = async (
    target: Target,
    text: string,
    { files, worktreeName, spec = appMode === "spec", tab = "chat", visibility }: { files?: FileUIPart[]; worktreeName?: string; spec?: boolean; tab?: MainTab; visibility?: Visibility } = {},
  ) => {
    // Its page at once, with the title it'll have and its tab, quiet while its worktree and its chat are made; from where it
    // was started, the box's emptied for the next. Only then is it waited on.
    const key = `starting:${Date.now()}:${Math.random()}`;
    const from = view;
    setStarting((all) => new Map(all).set(key, { title: worktreeName || firstLine(text), target, spec }));
    setView({ kind: "starting", key });
    void (async () => {
      try {
        await made();
      } catch (err) {
        // Back where it was started, what was typed back in its box (unless something else has been typed there since), saying
        // why it wasn't.
        if (!draftOf(draftKey(target))) setDraft(draftKey(target), text);
        if (viewRef.current?.kind === "starting" && viewRef.current.key === key) setView(from);
        report(err);
      } finally {
        setStarting((all) => {
          const rest = new Map(all);
          rest.delete(key);
          return rest;
        });
      }
    })();
    async function made() {
    // The chat's code too, so the chat shows with its first reply started, not a frame before.
    const [{ state: next, threadId }, { chatFor }] = await Promise.all([
      api.createThread({ ...target, text, files, worktreeName, model: aiSettings?.model ?? undefined, spec, visibility }),
      import("./chat"),
    ]);
    // Its worktree's instructions too (a new worktree's, made just now), so their card shows with the chat, not a moment after, pushing it down.
    const folder = next.threads.find((t) => t.id === threadId)?.worktreePath;
    if (folder) await client.ensureQueryData(instructionsQuery(folder)).catch(() => {});
    client.setQueryData(stateKey, next);
    void client.invalidateQueries({ queryKey: ["status", target.projectId] });
    // Its task keeps the panes its page had open (a new worktree's task is the chat; in a worktree, its first chat's), shown
    // if they were, and the page's start closed and empty again.
    const made = next.threads.find((t) => t.id === threadId);
    const inRepo = !!made?.projectId && !!next.projects.find((p) => p.id === made.projectId)?.git;
    const owner =
      (inRepo && folder ? next.threads.filter((t) => t.worktreePath === folder && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt)[0]?.id : undefined) ??
      threadId;
    setPanesByTab((all) => ({ ...all, [owner]: all[NEW_TAB] ?? noPanes, [NEW_TAB]: noPanes }));
    setSideOpenFor((keys) => {
      if (!keys.has(NEW_TAB)) return keys;
      const moved = new Set(keys);
      moved.delete(NEW_TAB);
      moved.add(owner);
      return moved;
    });
    if (from.kind === "new" && from.target && newKey) dropNewTab(from.target, newKey);
    // The chat on `tab`; the page it was started from, if a new chat's, back on Chat for the next.
    setMainTabs((tabs) => {
      const next = new Map(tabs);
      if (from.kind === "new") next.delete(mainKey);
      if (tab !== "chat") next.set(threadId, tab);
      return next;
    });
    // Shown in its page's place, unless the user's gone elsewhere meanwhile.
    if (viewRef.current?.kind === "starting" && viewRef.current.key === key) setView({ kind: "thread", threadId });
    const created = next.threads.find((t) => t.id === threadId);
    if (created && !spec) void chatFor(created).regenerate(); // the first reply
    }
  };
  /** ⌘Enter on the Kanban: the task added to Unassigned, not started, the Kanban still shown; the page's files go with it. */
  const addUnassigned = async (target: Target, text: string, visibility?: Visibility) => {
    const { state: next } = await api.createThread({ ...target, text, files, model: aiSettings?.model ?? undefined, spec: appMode === "spec", start: false, visibility });
    client.setQueryData(stateKey, next);
    if (files?.length) setView((current) => (current?.kind === "new" ? { ...current, files: undefined } : current));
  };
  /** An Unassigned task's Start: its worktree's made and its agent starts on it; a chat's first reply is asked for here. */
  const startTask = (chat: Thread) =>
    update(
      () => api.startThread(chat.id),
      // Out of Unassigned, its agent at work, at once: as it will be once its worktree's made.
      (s) => ({ ...s, threads: s.threads.map((t) => (t.id === chat.id ? { ...t, unassigned: undefined } : t)), replying: [...s.replying, chat.id] }),
    )
      .then(async () => {
        if (chat.mode === "spec") return;
        const started = client.getQueryData<AppState>(stateKey)?.threads.find((t) => t.id === chat.id);
        if (started) void (await import("./chat")).chatFor(started).regenerate();
      })
      .catch(report);
  /** A new agent for the task shown (its +): a branch of its own, its tab shown. */
  const addAgent = (where: AgentPlace) => {
    if (!task?.projectId || !task.worktreePath || !taskRoot) return;
    const projectId = task.projectId;
    setReviewFor(null);
    if (where === "worktree") setMaking({ task: taskRoot.id, label: `Agent ${agentChats.length + 1}`, shown: true });
    void api.createAgent(projectId, task.worktreePath, where).then(
      ({ state: next, threadId }) => {
        client.setQueryData(stateKey, next);
        void client.invalidateQueries({ queryKey: ["status", projectId] });
        // Shown, as it was asked for, unless another tab's been picked while its worktree was made.
        if (where === "here" || makingRef.current?.shown) setView({ kind: "thread", threadId });
        setMaking(null);
      },
      (err) => {
        setMaking(null);
        report(err);
      },
    );
  };
  /** An agent's ×: its branch deleted, asking first, as a worktree's Delete does; if it was shown, its task's Spec Manager shows. */
  const removeAgent = (branch: string) =>
    void (async () => {
      if (!task?.projectId) return;
      const projectId = task.projectId;
      const root = taskRoot;
      const { label, detail } = await api.worktreeDeletion(projectId, branch);
      if (!(await confirm({ title: `Delete “${label}”?`, description: detail, action: "Delete", danger: true }))) return;
      const { state: next } = await api.deleteWorktree(projectId, branch);
      client.setQueryData(stateKey, next);
      void client.invalidateQueries({ queryKey: ["status", projectId] });
      if (thread?.worktreePath === branch && root) setView({ kind: "thread", threadId: root.id });
    })().catch(report);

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

  /** Where New chat goes: the Kanban of the project shown, else the first project's; for a chat in no project, a new one there. */
  const newChatTarget = (): Target => {
    if (at && at.projectId === null) return noProject;
    const projectId = at?.projectId ?? state?.projects[0]?.id;
    return projectId ? projectTarget(projectId) : noProject;
  };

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
    /** The sidebar's New chat, and ⌘N: the project's Kanban, its input box to start a task (outside a project, a new chat). */
    openNewChat: () => {
      const target = newChatTarget();
      if (view.kind === "new" && view.target?.projectId === target.projectId && view.target?.worktreePath === target.worktreePath) return;
      showNewChat(target);
    },
    /** A worktree's row, with no chat of the app's: its new chat. */
    openNewChatAt: (projectId: string, worktreePath: string) => showNewChat({ projectId, worktreePath }),
    newChatIn: (projectId: string) => startNew(projectTarget(projectId)),
    createProject: (name: string, how: NewProjectKind) => {
      // Its row and its Kanban at once, quiet while its folder (and its GitHub repository) is made; then the project's own.
      const key = `project:${Date.now()}:${Math.random()}`;
      const from = view;
      setMakingProjects((all) => [...all, { key, name }]);
      setView({ kind: "making-project", key });
      const shown = () => viewRef.current?.kind === "making-project" && viewRef.current.key === key;
      void api.createProject(name, how).then(
        ({ state: next, projectId, error }) => {
          client.setQueryData(stateKey, next);
          setMakingProjects((all) => all.filter((p) => p.key !== key));
          if (shown()) startNew(projectTarget(projectId));
          if (error) report(new Error(error));
        },
        (err: unknown) => {
          setMakingProjects((all) => all.filter((p) => p.key !== key));
          if (shown()) setView(from);
          report(err);
        },
      );
    },
    addExistingProject: () => void addProject().catch(report),
    openPendingProject: (key: string) => setView({ kind: "making-project", key }),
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
    switchOrg: (orgId: string) => void api.switchOrg(orgId).then(() => client.invalidateQueries({ queryKey: stateKey }), report),
    /** Settings, on Share with friends: the org's invite link and members. */
    openShare: () => {
      setSettingsSection("share");
      setSettingsOpen(true);
    },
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
      // For the task shown now, wherever the user is once it's read.
      const key = sideKey;
      openWhenRead(client, file, () => {
        setSideOpen(true, key);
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
      const owner = sideKey;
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
      // The page is made first; the task it's for is the one shown now, wherever the user is by then.
      const owner = sideKey;
      void api.browserOpen(shownKey).then((id) => updatePanes((p) => chooseBrowser(p, key, id), owner), report);
    },
  });
  /** What the suggestion over the input box asks the shown task's agent to do. */
  const prActions = useStableCallbacks({
    mergeBranches: () => task?.projectId && task.worktreePath && actions.mergeBranches(task.projectId, task.worktreePath),
    createPr: () => task?.projectId && task.worktreePath && actions.createPrIn(task.projectId, task.worktreePath),
    mergePr: (number: number) => task?.projectId && task.worktreePath && actions.mergePrIn(task.projectId, task.worktreePath, number),
  });
  // The task's next step, floating over the input box, in its branches too (their work goes into it): not for a new chat that
  // will make a worktree. A review bot failed its pull request's latest commit: reviewing that feedback first.
  const failedReviews = projectBots.flatMap((bot) => {
    const run = taskRuns.get(bot.id);
    return run?.status === "failed" ? [{ bot, run }] : [];
  });
  const suggestion =
    atPlace && task?.projectId && task.worktreePath ? (
      failedReviews.length > 0 ? (
        <BotFeedbackSuggestion failed={failedReviews} onSend={(text) => instructIn(task.projectId!, task.worktreePath!, text, [])} />
      ) : (
        <PrSuggestion projectId={task.projectId} task={task.worktreePath} branches={branches} actions={prActions} />
      )
    ) : null;

  // A reply started or ended, or a tool call started or stopped waiting: fetch the state again.
  useEffect(() => api.onStateChanged(() => void client.invalidateQueries({ queryKey: stateKey })), [client]);
  useEffect(() => api.onWorktreeChanged((worktree) => refreshWorktree(client, worktree)), [client]);
  // Each chat's folder's instruction files, read ahead: its card shows with the chat, not a moment after, pushing it down.
  const folders = useMemo(() => [...new Set(state?.threads.flatMap((t) => (t.worktreePath ? [t.worktreePath] : [])))].join("\n"), [state?.threads]);
  useEffect(() => {
    for (const folder of folders.split("\n")) if (folder) void client.prefetchQuery(instructionsQuery(folder));
  }, [client, folders]);

  /** Whose column a chat's is, as sideKey is for the chat shown: its task's (its task's first chat, in a repository), else its own. */
  const sideKeyOf = (threadId: string): string => {
    const chat = state?.threads.find((t) => t.id === threadId);
    if (!state || !chat?.projectId || !chat.worktreePath || !state.projects.find((p) => p.id === chat.projectId)?.git) return threadId;
    const taskPath = taskPlace(state.projects, { projectId: chat.projectId, worktreePath: chat.worktreePath }).worktreePath;
    return state.threads.filter((t) => t.worktreePath === taskPath && !t.archivedAt).sort((a, b) => a.createdAt - b.createdAt)[0]?.id ?? threadId;
  };
  // What a chat's agent opens beside it, in its task's column, wherever the user is when it does: read as it comes, not as
  // the app first drew.
  const agentPanes = useStableCallbacks({
    terminal: (threadId: string) => {
      const key = sideKeyOf(threadId);
      setSideOpen(true, key);
      updatePanes((p) => openSide(p, "terminal"), key);
    },
    page: (threadId: string, id: string) => {
      const key = sideKeyOf(threadId);
      setSideOpen(true, key);
      updatePanes((p) => openBrowser(p, id), key);
    },
  });
  // A chat's agent ran a command in the terminal: its tab beside that chat comes to the front, and the column shows.
  useEffect(() => api.onShowPanel((_kind, threadId) => agentPanes.terminal(threadId)), [agentPanes]);
  // A chat's agent opened a page: it gets a tab of its own beside that chat, in front, and the column shows.
  useEffect(() => api.onBrowserOpened((threadId, id) => agentPanes.page(threadId, id)), [agentPanes]);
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
  // While one of a task's agents shows, its Spec Manager and Chat tabs are its first chat's.
  const headerChat = shownAgent && taskRoot ? taskRoot : thread;
  const headerMode: ChatMode = headerChat ? modeOf(headerChat) : shownMode;
  // One tab for the chat, its mode's view (named Spec Manager either way, but over another agent's chat); and Tests.
  const headerTabs = tabOrder.filter((tab) => tab === "tests" || tab === (headerMode === "spec" ? "spec" : "chat")).map((tab) => ({ view: tab }));
  /** The project a page in it goes Back to, its Kanban (docs/design.md, Back): any page in a project but the Kanban. */
  const backTo = !kanbanProject && view.kind !== "plugins" ? (atProject ?? null) : null;
  const backButton = backTo && (
    <Tip label={`Back to ${backTo.name}`}>
      <button type="button" className="icon-button bar-back" aria-label={`Back to ${backTo.name}`} onClick={() => showNewChat(projectTarget(backTo.id))}>
        <ArrowLeft size={16} />
      </button>
    </Tip>
  );
  // In a repository, a task's agents: a tab each, + for another; a branch's agent can't have its own.
  const agentTabs: AgentTab[] | undefined =
    taskRoot && atProject?.git && task?.worktreePath
      ? agentChats.map(({ key, branch, chat }, i): AgentTab => ({
          key,
          label: `Agent ${i + 1}`,
          onPick: () => {
            setReviewFor(null);
            hideMaking();
            setView({ kind: "thread", threadId: chat.id });
          },
          // A branch's agent goes with its branch, one working here with its chat: asking first, either way.
          onClose: () => (branch ? removeAgent(branch.path) : actions.remove(chat.id)),
        })).concat(
          making && making.task === taskRoot.id
            ? [{ key: MAKING, label: making.label, onPick: () => setMaking((m) => m && { ...m, shown: true }) }]
            : [],
        )
      : undefined;
  // Its Review Bots tab, once its project has review bots: each one's latest run on the task's pull request.
  const reviewTab: AgentTab | undefined =
    agentTabs && taskRoot && projectBots.length > 0
      ? {
          key: "review-bots",
          label: "Review Bots",
          onPick: () => {
            hideMaking();
            setReviewFor(taskRoot.id);
          },
        }
      : undefined;
  // The task's eye, by its chats' input boxes: its first chat's, shared or kept here (from before tasks were shared: kept here).
  const eye = taskRoot && (
    <EyeToggle
      visibility={taskRoot.visibility ?? "private"}
      onChange={(visibility) =>
        update(
          () => api.setThreadVisibility(taskRoot.id, visibility),
          (s) => ({ ...s, threads: s.threads.map((t) => (t.id === taskRoot.id ? { ...t, visibility } : t)) }),
        ).catch(report)
      }
    />
  );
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
    pickMode(thread, mode);
  };
  /** A chat as its spec, on its Spec tab: what's sent to it there (Refresh's message, say) shows. */
  const showSpec = (chat: Thread) => {
    setMainTabs((tabs) => new Map(tabs).set(chat.id, "chat"));
    if (modeOf(chat) !== "spec") pickMode(chat, "spec");
  };
  /** Over a task with one of its agents shown: Spec Manager or Chat shows its first chat, as picked; Tests, the agent's worktree's. */
  const pickTaskTab = (tab: MainView) => {
    setReviewFor(null);
    hideMaking();
    if (!shownAgent || !taskRoot || tab === "tests") return pickTab(tab);
    setMainTabs((tabs) => new Map(tabs).set(taskRoot.id, "chat"));
    setView({ kind: "thread", threadId: taskRoot.id });
    const mode = tab === "spec" ? "spec" : "legacy";
    if (modeOf(taskRoot) !== mode) pickMode(taskRoot, mode);
  };
  /**
   * Its tab's right-click menu: the other mode, Chat or Spec, for the chat (over a task's agent, its first chat), shown in it;
   * on a new chat's page, the mode new chats start in. Another agent's chat is a chat, only.
   */
  const otherMode: ChatMode = headerMode === "spec" ? "legacy" : "spec";
  const switchMode = (mode: ChatMode) => {
    if (!headerChat) return setChatMode(mode);
    setReviewFor(null);
    hideMaking();
    if (shownAgent && taskRoot) setView({ kind: "thread", threadId: taskRoot.id });
    setMainTabs((tabs) => new Map(tabs).set(headerChat.id, "chat"));
    pickMode(headerChat, mode);
  };
  const modeMenu: MenuEntry[] | undefined =
    !headerChat && agentThread ? undefined : [{ label: otherMode === "spec" ? "Spec mode" : "Chat mode", run: () => switchMode(otherMode) }];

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

  // The new chat's input box: a page of its own in a worktree, or kept at the bottom of a project's Kanban (`docked`).
  const newChat = (docked: boolean) => (
    <NewChat
      key={send?.id}
      docked={docked}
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
      onSubmit={(target, text, visibility) => startChat(target, text, { files, worktreeName: send?.worktreeName, visibility })}
      onSubmitAlt={addUnassigned}
    />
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
            pending={makingProjects}
            pendingShown={view.kind === "making-project" ? view.key : null}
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
            {/* A project's home: its tasks, and the input box to start another; no tabs, no column beside it. */}
            {kanbanProject && (
              <Kanban
                state={state}
                project={kanbanProject}
                composer={newChat(true)}
                onOpen={(chat) => actions.openChat(chat.id)}
                onStart={startTask}
                onOpenRemote={(task) => setView({ kind: "remote", taskId: task.id })}
                onOpenBot={(botId) => setView({ kind: "bot", projectId: kanbanProject.id, botId })}
                actions={actions}
              />
            )}
            {/* A review bot's page, from the Kanban; saved, the bot's own; deleted, the Kanban again. */}
            {view.kind === "bot" && botProject && (
              <BotPage
                key={view.botId ?? "new"}
                project={botProject}
                botId={view.botId}
                back={backButton}
                onSaved={(botId) => setView({ kind: "bot", projectId: botProject.id, botId })}
                onDeleted={() => showNewChat(projectTarget(botProject.id))}
              />
            )}
            {/* Someone else's shared task, to read; unshared meanwhile, it says so. */}
            {view.kind === "remote" &&
              (remoteShown ? (
                <RemoteTaskPage task={remoteShown} back={backButton} />
              ) : (
                <div className="remote-task">
                  <EmptyState>No longer shared</EmptyState>
                </div>
              ))}
            {/* An attachment clicked in the chat opens in the Files tab. */}
            {/* A chat being started: its title, its tab, Back; its page quiet until it's made, then the chat's in its place. */}
            {view.kind === "starting" && (
              <div className="page-pending">
                <header className="bar page-title">
                  <span className="bar-title">{starting.get(view.key)?.title ?? ""}</span>
                </header>
                <header className="bar main-header">
                  {backButton}
                  <MainTabs
                    manager
                    tabs={[{ view: starting.get(view.key)?.spec === false ? "chat" : "spec" }, { view: "tests" }]}
                    view={starting.get(view.key)?.spec === false ? "chat" : "spec"}
                    onChange={() => {}}
                    onClose={() => {}}
                    onMove={() => {}}
                  />
                </header>
                <div className="page-loading" role="status" aria-label="Starting it">
                  <LoaderCircle size={14} className="spin" />
                </div>
              </div>
            )}
            {/* A project being made: its Kanban's title, its page quiet until it's made, then its Kanban in its place. */}
            {view.kind === "making-project" && (
              <div className="page-pending">
                <header className="bar">
                  <span className="bar-title">Project {makingProjects.find((p) => p.key === view.key)?.name ?? ""}</span>
                </header>
                <div className="page-loading" role="status" aria-label="Making it">
                  <LoaderCircle size={14} className="spin" />
                </div>
              </div>
            )}
            {view.kind !== "plugins" && view.kind !== "remote" && view.kind !== "bot" && view.kind !== "starting" && view.kind !== "making-project" && !kanbanProject && <OpenAttachment.Provider value={actions.openAttachment}>
              {/* Its title alone (docs/design.md, Bar), across the chat and the column beside it; their tabs and buttons in the bars under it. */}
              <header className="bar page-title">
                <span className="bar-title">{pageTitle}</span>
              </header>
              <Group orientation="horizontal" className="main-split">
                <ChatPane>
                  <Group orientation="vertical" className="chat-split">
                    <Panel id="conversation" minSize="160px" className="conversation">
                      <header className="bar main-header">
                        {backButton}
                        <MainTabs
                          manager={!!headerChat || !agentThread}
                          tabs={headerTabs}
                          view={
                            makingShown
                              ? agentTabValue(MAKING)
                              : reviewsShown
                                ? agentTabValue("review-bots")
                                : mainTab === "tests"
                                  ? "tests"
                                  : shownAgent
                                    ? agentTabValue(shownAgent.key)
                                    : shownMode === "spec"
                                      ? "spec"
                                      : "chat"
                          }
                          // Right-clicked, the chat's tab switches it to its other mode.
                          menus={modeMenu ? { spec: modeMenu, chat: modeMenu } : undefined}
                          onChange={pickTaskTab}
                          onClose={() => {}}
                          onMove={moveTab}
                          agents={agentTabs}
                          onAddAgent={agentTabs ? addAgent : undefined}
                          review={reviewTab}
                        >
                          {/* The place's chats are rows in the sidebar; its closed ones are here. */}
                          {closed.length > 0 && <PastChats closed={closed} onReopen={actions.reopen} />}
                        </MainTabs>
                        {!sideShown && toggles}
                      </header>
                      {/* A new worktree's agent's tab, as any tab, while its worktree's made: its page quiet, a spinner only after a moment. */}
                      {makingShown && (
                        <div className="page-loading" role="status" aria-label="Making its worktree">
                          <LoaderCircle size={14} className="spin" />
                        </div>
                      )}
                      {/* A Review tab: its bot's latest run on the task's pull request, in the chat's place. */}
                      {!makingShown && reviewsShown && <ReviewsView bots={projectBots} runs={taskRuns} pr={taskPr} />}
                      {!makingShown && !reviewsShown && <KeptChats shown={thread?.id ?? null} kept={kept}>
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
                                // An Unassigned task starts as it's written to: its worktree first, then what was sent.
                                onSend={(text, files) =>
                                  update(async () => {
                                    if (kept.unassigned) await api.startThread(kept.id);
                                    return api.sendMessage(kept.id, text, files);
                                  })
                                }
                                onSendSpec={(text, files) =>
                                  update(async () => {
                                    if (kept.unassigned) await api.startThread(kept.id);
                                    return api.sendSpec(kept.id, text, files);
                                  })
                                }
                                onModelChange={(model) =>
                                  update(
                                    () => api.setThreadModel(kept.id, model),
                                    (s) => ({ ...s, threads: s.threads.map((t) => (t.id === kept.id ? { ...t, model } : t)) }),
                                  ).catch(report)
                                }
                                onOpenSettings={actions.openApiKeys}
                                suggestion={shown ? suggestion : undefined}
                                beside={shown ? eye : undefined}
                              />
                            </Suspense>
                          );
                        }}
                      </KeptChats>}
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
                              {newChat(false)}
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
