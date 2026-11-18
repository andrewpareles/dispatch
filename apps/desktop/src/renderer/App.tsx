import { useQueryClient } from "@tanstack/react-query";
import type { FileUIPart } from "ai";
import clsx from "clsx";
import { FileDiff, Globe, SquareTerminal } from "lucide-react";
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import { Group, Panel, Separator, useDefaultLayout } from "react-resizable-panels";
import { createHtmlPortalNode, InPortal, OutPortal } from "react-reverse-portal";
import type { AgentThread, AppCommand, AppState, PanelKind, SortableKind, Suggestion, Worktree, WorktreeStatus } from "../shared/types";
import { isUnread } from "./activity";
import { api, errorMessage } from "./api";
import { agentKey, ChatTabs, NEW_TAB, placeTabs, type Tab } from "./ChatTabs";
import { useConfirm } from "./ConfirmDialog";
import { mergePrompt } from "./merge";
import { NewChat } from "./NewChat";
import {
  agentThreadsQuery,
  stateKey,
  useAgentThreads,
  useAiSettings,
  useAppState,
  useStableCallbacks,
  useSuggestions,
  useUpdateState,
} from "./queries";
import { SettingsModal, type SettingsSection } from "./SettingsModal";
import { Sidebar } from "./Sidebar";
import { isPlace, noProject, projectTarget, type Target } from "./target";
import { Tip } from "./Tip";
import "./panels.css";

// The chat view brings the AI SDK and the Markdown renderer, so its code loads once the window is
// first idle; from then on a chat draws at once. (`lazy` alone waits on the import even once it's
// loaded, and React then keeps the fallback, nothing, up for 300ms.)
const ThreadView = lazyWithPreload(() => import("./ThreadView").then((m) => ({ default: m.ThreadView })));
const AgentThreadView = lazyWithPreload(() => import("./AgentThreadView").then((m) => ({ default: m.AgentThreadView })));
requestIdleCallback(() => {
  void ThreadView.preload();
  void AgentThreadView.preload();
});
// The panes (xterm.js, the diff viewer) load when one is first opened.
const TerminalPane = lazy(() => import("./Panes").then((m) => ({ default: m.TerminalPane })));
const BrowserPane = lazy(() => import("./Panes").then((m) => ({ default: m.BrowserPane })));
const ChangesPane = lazy(() => import("./Panes").then((m) => ({ default: m.ChangesPane })));

/** The header's pane toggles, in order. */
const PANES: { kind: PanelKind; label: string; icon: ReactNode; keys: string }[] = [
  { kind: "changes", label: "Changes", icon: <FileDiff size={15} />, keys: api.platform === "darwin" ? "⇧⌘D" : "Ctrl+Shift+D" },
  { kind: "terminal", label: "Terminal", icon: <SquareTerminal size={15} />, keys: api.platform === "darwin" ? "⌘J" : "Ctrl+J" },
  { kind: "browser", label: "Browser", icon: <Globe size={15} />, keys: api.platform === "darwin" ? "⇧⌘B" : "Ctrl+Shift+B" },
];

// What each pane draws into. It's moved, not drawn again, when the pane changes column.
const slot = () => createHtmlPortalNode({ attributes: { class: "pane-slot" } });
const SLOTS: Record<PanelKind, ReturnType<typeof slot>> = { changes: slot(), terminal: slot(), browser: slot() };
/** The panes beside the chat, top to bottom. */
const SIDE = ["browser", "changes"] as const;

/** `panes` with `kind` added at the end, or taken out. */
const withPane = (panes: PanelKind[], kind: PanelKind, open: boolean) =>
  panes.includes(kind) === open ? panes : open ? [...panes, kind] : panes.filter((k) => k !== kind);
const noPanes: PanelKind[] = [];

/** The new-chat page (with the draft's project/worktree and files), an existing chat, or another coding agent's chat to read. */
export type View =
  | { kind: "new"; target: Target | null; send?: Send; files?: FileUIPart[] }
  | { kind: "thread"; threadId: string }
  | { kind: "agent"; projectId: string; thread: AgentThread };

/** A message the new-chat page sends as soon as it opens. */
interface Send {
  /** Remounts the page for each one, so it starts fresh and goes out once. */
  id: number;
  text: string;
  /** What the new worktree's branch is named after, instead of the message. */
  worktreeName: string;
}

export function App() {
  const state = useAppState();
  const aiSettings = useAiSettings();
  const suggestions = useSuggestions();
  const update = useUpdateState();
  const client = useQueryClient();
  const confirm = useConfirm();
  const [chosenView, setView] = useState<View | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("keys");
  /** Each chat's panes beside it, in the order they were opened, by its tab's key; NEW_TAB: the new-chat page's. */
  const [panesByTab, setPanesByTab] = useState<Record<string, PanelKind[]>>({});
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
  /** A new chat's page, with none of its panes open yet. */
  const startNew = (target: Target | null, send?: Send, files?: FileUIPart[]) => {
    setPanesByTab((all) => (all[NEW_TAB] ? { ...all, [NEW_TAB]: noPanes } : all));
    setView({ kind: "new", target, send, files });
  };
  // Where what's shown is: a chat's place, or the new chat's target.
  const at = thread ?? (view.kind === "new" ? view.target : view.kind === "agent" ? agentTarget(view) : null);
  /** What's shown is in a place with tabs: a chat, or a new one in a place, not one that will make a worktree. */
  const atPlace = view.kind !== "new" || (!!view.target && !!state && isPlace(view.target, state.projects));
  // Other agents' chats in the shown project, for its worktrees' tabs.
  const agentThreads = useAgentThreads(at?.projectId ?? null);
  // An agent chat as last found, so a new name or new messages show.
  const agentThread =
    view.kind === "agent" ? (agentThreads.find((t) => t.agent === view.thread.agent && t.id === view.thread.id) ?? view.thread) : undefined;
  /** The shown chat's tab; null on the new-chat page. */
  const shownKey = thread ? thread.id : agentThread ? agentKey(agentThread) : null;
  /** A new chat in a place, not about to make a worktree: ⌘W closes it. */
  const newInPlace = view.kind === "new" && atPlace;
  const atProject = state?.projects.find((p) => p.id === at?.projectId);
  // The folder of what's shown (for a new worktree, its repository's checkout): the terminal is its shell. None without a folder.
  const cwd = at?.worktreePath ?? atProject?.path ?? null;
  // Without a folder, there's no terminal or changes, only the browser.
  const panes = useMemo(
    () => (panesByTab[shownKey ?? NEW_TAB] ?? noPanes).filter((kind) => kind === "browser" || cwd !== null),
    [panesByTab, shownKey, cwd],
  );
  /** Opens or closes a pane beside a chat: the shown one, unless another's key is given. */
  const showPane = (kind: PanelKind, open = true, key = shownKey ?? NEW_TAB) =>
    setPanesByTab((all) => {
      const current = all[key] ?? noPanes;
      const next = withPane(current, kind, open);
      return next === current ? all : { ...all, [key]: next };
    });
  const togglePane = (kind: PanelKind) => {
    if (kind === "browser" || cwd !== null) showPane(kind, !panes.includes(kind));
  };
  // Beside the chat, the browser over the changes, whichever was opened first; the terminal goes under the chat.
  const side = SIDE.filter((kind) => panes.includes(kind));
  // The place's chats: its tabs, and its history.
  const { tabs, closed } = useMemo(() => {
    if (!state || !at || !atPlace) return { tabs: [], closed: [] };
    // The shown agent chat stays a tab even if it's no longer found.
    const found = agentThread && !agentThreads.includes(agentThread) ? [agentThread, ...agentThreads] : agentThreads;
    return placeTabs(state.threads, found, state.agentTabs, { projectId: at.projectId, worktreePath: at.worktreePath }, shownKey);
  }, [state?.threads, state?.agentTabs, agentThreads, agentThread, at?.projectId, at?.worktreePath, atPlace, shownKey]);
  const replying = useMemo(() => new Set(state?.replying), [state?.replying]);
  const worktreeLabel = atProject?.worktrees.find((w) => w.path === cwd)?.label ?? null;
  const report = (err: unknown) => console.error(err);

  /** Tabs' keys in the order they were shown, latest last: where closing one goes back to. */
  const shownBefore = useRef<string[]>([]);
  useEffect(() => {
    if (shownKey) shownBefore.current = [...shownBefore.current.filter((key) => key !== shownKey), shownKey];
  }, [shownKey]);
  /** Of `candidates`, the tab shown most recently. */
  const lastShown = (candidates: Tab[]) => {
    for (const key of [...shownBefore.current].reverse()) {
      const tab = candidates.find((t) => t.key === key);
      if (tab) return tab;
    }
  };
  /** Other agents' chats are only in worktrees, so only in projects. */
  const showTab = (projectId: string | null, tab: Tab) => {
    if (tab.kind === "chat") setView({ kind: "thread", threadId: tab.thread.id });
    else if (projectId) setView({ kind: "agent", projectId, thread: tab.thread });
  };
  /** `tab` is leaving the tabs: if it's shown, show the one shown before it, else its neighbor, else a new chat. */
  const leaveTab = (tab: Tab) => {
    if (tab.key !== shownKey || !at || !atPlace) return;
    const i = tabs.findIndex((t) => t.key === tab.key);
    const rest = tabs.filter((t) => t.key !== tab.key);
    const next = lastShown(rest) ?? rest[i] ?? rest[i - 1];
    if (next) showTab(at.projectId, next);
    else startNew({ projectId: at.projectId, worktreePath: at.worktreePath });
  };
  const setAgentTab = (agentThread: AgentThread, open: boolean) =>
    update(
      () => api.setAgentTab(agentThread.agent, agentThread.id, open),
      (s) => ({ ...s, agentTabs: { ...s.agentTabs, [agentKey(agentThread)]: open } }),
    ).catch(report);
  const setArchived = (threadId: string, archived: boolean) =>
    update(
      () => api.archiveThread(threadId, archived),
      (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? { ...t, archivedAt: archived ? Date.now() : undefined } : t)) }),
    ).catch(report);
  // Bumped by each click on a worktree, so only the last one's tab shows.
  const worktreeClicks = useRef(0);

  /** Adds the repository at `path`, or asks for a folder; then opens a new chat in it. */
  const addProject = async (path?: string) => {
    const { state: next, projectId, error } = await api.addProject(path);
    if (error) {
      await confirm({ title: "Couldn’t add that folder", description: error });
      return;
    }
    client.setQueryData(stateKey, next);
    client.setQueryData<Suggestion[]>(["suggestions"], (current) =>
      current?.filter((s) => !next.projects.some((p) => p.path === s.path)),
    );
    if (projectId) startNew(projectTarget(projectId));
  };

  /** Whether `current` shows something in the project (and in the worktree, if given). */
  const showing = (current: View | null, projectId: string, worktreePath?: string) => {
    const at =
      current?.kind === "new"
        ? current.target
        : current?.kind === "thread"
          ? state?.threads.find((t) => t.id === current.threadId)
          : current?.kind === "agent"
            ? agentTarget(current)
            : null;
    return !!at && at.projectId === projectId && (worktreePath === undefined || at.worktreePath === worktreePath);
  };

  const actions = useStableCallbacks({
    newChat: () => {
      if (thread) startNew({ projectId: thread.projectId, worktreePath: thread.worktreePath });
      else if (view.kind === "agent") startNew(agentTarget(view));
      else if (view.kind === "new" && view.target) startNew(view.target);
      else startNew(state?.projects[0] ? projectTarget(state.projects[0].id) : noProject);
    },
    newChatIn: (projectId: string) => startNew(projectTarget(projectId)),
    createProject: (name: string) =>
      void (async () => {
        const { state: next, projectId } = await api.createProject(name);
        client.setQueryData(stateKey, next);
        startNew(projectTarget(projectId));
        // Its settings, to give it a folder.
        setSettingsSection(`project:${projectId}`);
        setSettingsOpen(true);
      })().catch(report),
    openProjectSettings: (projectId: string) => {
      setSettingsSection(`project:${projectId}`);
      setSettingsOpen(true);
    },
    renameWorktree: (projectId: string, worktreePath: string, name: string) =>
      void api.renameWorktree(projectId, worktreePath, name).then(
        (next) => {
          client.setQueryData(stateKey, next);
          void client.invalidateQueries({ queryKey: ["status", projectId] });
        },
        (err: unknown) => confirm({ title: "Couldn’t rename the branch", description: errorMessage(err) }),
      ),
    /** From a Claude Code chat's tab: a new chat in its worktree, with the chat attached. */
    continueInVoid: (agentThread: AgentThread) =>
      void (async () => {
        if (!at?.projectId) return;
        const [messages, { chatFile }] = await Promise.all([api.readAgentThread(agentThread.agent, agentThread.id), import("./chatFile")]);
        startNew({ projectId: at.projectId, worktreePath: agentThread.worktreePath }, undefined, [await chatFile(agentThread, messages)]);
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
    startMerge: (projectId: string, worktrees: Worktree[]) =>
      startNew(
        { projectId, worktreePath: null },
        { id: Date.now(), text: mergePrompt(worktrees, state?.threads ?? []), worktreeName: "merge" },
      ),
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
    openPlace: (projectId: string | null, worktreePath: string | null, pane?: PanelKind) => {
      const click = ++worktreeClicks.current;
      // Other agents' chats are only in worktrees.
      const agents = projectId && worktreePath ? client.ensureQueryData(agentThreadsQuery(projectId)) : Promise.resolve([]);
      void agents
        .catch((): AgentThread[] => [])
        .then((found) => {
          const current = client.getQueryData<AppState>(stateKey);
          if (click !== worktreeClicks.current || !current) return;
          const { tabs } = placeTabs(current.threads, found, current.agentTabs, { projectId, worktreePath }, null);
          const tab = lastShown(tabs) ?? tabs.reduce<Tab | undefined>((newest, t) => (newest && newest.thread.updatedAt >= t.thread.updatedAt ? newest : t), undefined);
          if (tab) showTab(projectId, tab);
          else startNew({ projectId, worktreePath });
          if (pane) showPane(pane, true, tab?.key ?? NEW_TAB);
        });
    },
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
        await update(
          () => api.removeProject(projectId),
          (s) => ({
            ...s,
            projects: s.projects.filter((p) => p.id !== projectId),
            threads: s.threads.filter((t) => t.projectId !== projectId),
          }),
        );
        setView((current) => (showing(current, projectId) ? null : current));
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
    open: (tab: Tab) => at && showTab(at.projectId, tab),
    close: (tab: Tab) => {
      leaveTab(tab);
      if (tab.kind === "chat") setArchived(tab.thread.id, true);
      else setAgentTab(tab.thread, false);
    },
    closeNew: () => {
      if (!at || !atPlace) return;
      // Back to the place's chat shown before it, else its last tab; with none, in a worktree, a new worktree's chat.
      const back = lastShown(tabs) ?? tabs.at(-1);
      if (back) showTab(at.projectId, back);
      else if (at.projectId && at.worktreePath !== null) startNew(projectTarget(at.projectId));
    },
    reopen: (tab: Tab) => {
      if (tab.kind === "chat") setArchived(tab.thread.id, false);
      else setAgentTab(tab.thread, true);
      if (at) showTab(at.projectId, tab);
    },
    startRename: (threadId: string) => setRenamingId(threadId),
    finishRename: (threadId: string, title: string | null) => {
      setRenamingId(null);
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
    /** For the prompts to add a key: Settings, on its API keys. */
    openApiKeys: () => {
      setSettingsSection("keys");
      setSettingsOpen(true);
    },
    answerApproval: (id: string, allowed: boolean) => void api.answerApproval(id, allowed).catch(report),
    /** A command from a reply's ▶ button, in the shown chat's terminal. */
    runCommand: (command: string) => {
      if (!cwd) return;
      showPane("terminal");
      void api.terminalRun(cwd, command).catch(report);
    },
  });

  // A reply started or ended, or a tool call started or stopped waiting: fetch the state again.
  useEffect(() => api.onStateChanged(() => void client.invalidateQueries({ queryKey: stateKey })), [client]);

  // A chat's agent opened a page or ran a command in the terminal: show it beside that chat.
  useEffect(() => api.onShowPanel((kind, threadId) => showPane(kind, true, threadId)), []);

  // Settings… in the app menu (⌘,).
  useEffect(() => api.onOpenSettings(() => setSettingsOpen(true)), []);

  /** Shows the tab after (1) or before (-1) the shown one, wrapping around. */
  const openNeighbor = (step: 1 | -1) => {
    if (!at) return;
    const keys = [...tabs.map((t) => t.key), ...(shownKey ? [] : [NEW_TAB])];
    const i = keys.indexOf(shownKey ?? NEW_TAB);
    const next = tabs.find((t) => t.key === keys[(i + step + keys.length) % keys.length]);
    if (next) showTab(at.projectId, next);
  };

  // Claude's keyboard shortcuts. The main process catches them wherever the focus is.
  const commands = useStableCallbacks({
    run: (command: AppCommand, inBrowser: boolean) => {
      switch (command) {
        case "new-chat":
          return actions.newChat();
        case "next-chat":
          return openNeighbor(1);
        case "previous-chat":
          return openNeighbor(-1);
        case "toggle-changes":
          return togglePane("changes");
        case "toggle-terminal":
          return togglePane("terminal");
        case "toggle-browser":
          return togglePane("browser");
        case "close-pane": {
          // The pane with the focus. The browser's page has it outside this page.
          const kind = inBrowser ? "browser" : document.activeElement?.closest<HTMLElement>("[data-pane]")?.dataset.pane;
          if (kind) showPane(kind as PanelKind, false);
          return;
        }
        case "close-tab": {
          // The shown chat's tab, as its × does; a new chat's even when it's the only tab.
          const shown = tabs.find((t) => t.key === shownKey);
          if (shown) return actions.close(shown);
          if (newInPlace) actions.closeNew();
        }
      }
    },
  });
  useEffect(() => api.onCommand(commands.run), [commands]);

  // The open chat's replies are seen as they arrive.
  const openUnread = thread !== undefined && isUnread(thread);
  useEffect(() => {
    if (!openUnread || !thread) return;
    const readAt = Date.now();
    update(
      () => api.markRead(thread.id),
      (s) => ({ ...s, threads: s.threads.map((t) => (t.id === thread.id ? { ...t, readAt } : t)) }),
    ).catch(report);
  }, [openUnread, thread?.id]);

  if (!state) return null;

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
            current={at && atPlace ? { projectId: at.projectId, worktreePath: at.worktreePath } : null}
            openThreadId={thread?.id ?? null}
            newChatShown={view.kind === "new"}
            actions={actions}
          />
        </Panel>
        <Separator className="split-handle" />
        <Panel id="main" minSize="400px">
          {/* The chat under its tabs, its terminal below it; the browser and changes beside them, top to bottom. */}
          <main className="main">
            <Group orientation="horizontal" className="main-split">
              <Panel id="chat" minSize="360px" className="main-pane">
                <Group orientation="vertical" className="chat-split">
                  <Panel id="conversation" minSize="160px" className="conversation">
                    <header className="main-header">
                      <ChatTabs
                        tabs={tabs}
                        closed={closed}
                        selected={shownKey ?? NEW_TAB}
                        newClosable={newInPlace && tabs.length > 0}
                        renamingId={renamingId}
                        replying={replying}
                        actions={actions}
                      />
                      <div className="panel-toggles">
                        {PANES.filter(({ kind }) => kind === "browser" || cwd !== null).map(({ kind, label, icon, keys }) => (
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
                              className={clsx("icon-button", panes.includes(kind) && "on")}
                              aria-label={label}
                              aria-pressed={panes.includes(kind)}
                              onClick={() => togglePane(kind)}
                            >
                              {icon}
                            </button>
                          </Tip>
                        ))}
                      </div>
                    </header>
                    {thread ? (
                      <Suspense fallback={null}>
                        <ThreadView
                          key={thread.id}
                          thread={thread}
                          approvals={state.approvals.filter((a) => a.threadId === thread.id)}
                          onAnswer={actions.answerApproval}
                          // A command in a reply runs in the chat's terminal, if it has a folder.
                          onRun={cwd !== null ? actions.runCommand : undefined}
                          onSend={(text, files) => update(() => api.sendMessage(thread.id, text, files))}
                          onModelChange={(model) =>
                            update(
                              () => api.setThreadModel(thread.id, model),
                              (s) => ({ ...s, threads: s.threads.map((t) => (t.id === thread.id ? { ...t, model } : t)) }),
                            ).catch(report)
                          }
                          onOpenSettings={actions.openApiKeys}
                        />
                      </Suspense>
                    ) : agentThread ? (
                      <Suspense fallback={null}>
                        <AgentThreadView
                          key={`${agentThread.agent}:${agentThread.id}`}
                          thread={agentThread}
                          onRun={actions.runCommand}
                          onContinue={actions.continueChat}
                        />
                      </Suspense>
                    ) : (
                      <NewChat
                        key={send?.id}
                        state={state}
                        suggestions={suggestions}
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
                        onRemoveFile={(file) =>
                          setView((current) => (current?.kind === "new" ? { ...current, files: current.files?.filter((f) => f !== file) } : current))
                        }
                        // Keeps a pending send and the files, so picking another target doesn't reset the composer.
                        onTargetChange={(target) => setView({ kind: "new", target, send, files })}
                        onAddProject={addProject}
                        onOpenSettings={actions.openApiKeys}
                        onSubmit={async (target, text) => {
                          const { state: next, threadId } = await api.createThread({
                            ...target,
                            text,
                            files,
                            worktreeName: send?.worktreeName,
                            model: aiSettings?.model ?? undefined,
                          });
                          client.setQueryData(stateKey, next);
                          void client.invalidateQueries({ queryKey: ["status", target.projectId] });
                          // The chat keeps the panes its page had open.
                          setPanesByTab((all) => ({ ...all, [threadId]: all[NEW_TAB] ?? noPanes, [NEW_TAB]: noPanes }));
                          setView({ kind: "thread", threadId });
                          const created = next.threads.find((t) => t.id === threadId);
                          if (created) void import("./chat").then(({ chatFor }) => chatFor(created).regenerate()); // the first reply
                        }}
                      />
                    )}
                  </Panel>
                  {panes.includes("terminal") && (
                    <>
                      <Separator className="split-handle-row" />
                      <Panel id="terminal" defaultSize="35%" minSize="120px">
                        <OutPortal node={SLOTS.terminal} />
                      </Panel>
                    </>
                  )}
                </Group>
              </Panel>
              {side.length > 0 && (
                <>
                  <Separator className="split-handle" />
                  <Panel id="side" defaultSize="45%" minSize="240px">
                    <Group orientation="vertical" className="side-split">
                      {side.map((kind, j) => (
                        <Fragment key={kind}>
                          {j > 0 && <Separator className="split-handle-row" />}
                          <Panel id={kind} minSize="160px">
                            <OutPortal node={SLOTS[kind]} />
                          </Panel>
                        </Fragment>
                      ))}
                    </Group>
                  </Panel>
                </>
              )}
            </Group>
          </main>
        </Panel>
      </Group>
      {panes.map((kind) => (
        <InPortal key={kind} node={SLOTS[kind]}>
          <Suspense fallback={null}>
            {kind === "changes" ? (
              <ChangesPane cwd={cwd} worktree={worktreeLabel} onClose={() => showPane("changes", false)} />
            ) : kind === "browser" ? (
              // The page is a native view drawn over the app, so it hides while a dialog is open.
              <BrowserPane visible={!settingsOpen} onClose={() => showPane("browser", false)} />
            ) : (
              <TerminalPane cwd={cwd} worktree={worktreeLabel} onClose={() => showPane("terminal", false)} />
            )}
          </Suspense>
        </InPortal>
      ))}
      <SettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        section={settingsSection}
        onSectionChange={setSettingsSection}
        state={state}
        onUnarchive={(threadId) => update(() => api.archiveThread(threadId, false)).catch(report)}
        onDelete={actions.remove}
        onRestoreWorktree={actions.restoreWorktree}
        onRenameProject={actions.renameProject}
        onSetProjectFolder={actions.setProjectFolder}
      />
    </>
  );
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
