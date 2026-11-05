import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Globe, SquareTerminal } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import type { AppState, PanelKind, SortableKind, Suggestion, Thread, Worktree } from "../shared/types";
import { isUnread } from "./activity";
import { api } from "./api";
import { mergePrompt } from "./merge";
import { NewChat } from "./NewChat";
import { stateKey, useAiSettings, useAppState, useStableCallbacks, useSuggestions, useUpdateState } from "./queries";
import { SettingsModal } from "./SettingsModal";
import { Sidebar } from "./Sidebar";
import { projectTarget, type Target } from "./target";
import { Tip } from "./Tip";
import "./panels.css";

// The chat view brings the AI SDK and the Markdown renderer, so it loads when a chat first opens.
const ThreadView = lazy(() => import("./ThreadView").then((m) => ({ default: m.ThreadView })));
// The terminal (xterm.js) and browser panes load when one is first opened.
const TerminalPane = lazy(() => import("./Panes").then((m) => ({ default: m.TerminalPane })));
const BrowserPane = lazy(() => import("./Panes").then((m) => ({ default: m.BrowserPane })));

/** Either the new-chat page (with the draft's project/worktree) or an existing chat. */
export type View = { kind: "new"; target: Target | null; send?: Send } | { kind: "thread"; threadId: string };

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
  const [chosenView, setView] = useState<View | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** The terminal or browser beside the chat, or neither. */
  /** The terminal and browser panes beside the chat, each open or closed on its own. */
  const [panes, setPanes] = useState<Record<PanelKind, boolean>>({ terminal: false, browser: false });
  const showPane = (kind: PanelKind, open = true) => setPanes((current) => ({ ...current, [kind]: open }));

  // Until the user picks something, start on a new chat in the first project.
  const view: View = chosenView ?? {
    kind: "new",
    target: state?.projects[0] ? projectTarget(state, state.projects[0].id) : null,
  };
  const thread = view.kind === "thread" ? state?.threads.find((t) => t.id === view.threadId) : undefined;
  const send = view.kind === "new" ? view.send : undefined;
  const startNew = (target: Target | null) => setView({ kind: "new", target });
  // The worktree of what's shown (a new worktree's project's main one): the terminal is its shell.
  const at = thread ?? (view.kind === "new" ? view.target : null);
  const atProject = state?.projects.find((p) => p.id === at?.projectId);
  const cwd = at?.worktreePath ?? atProject?.worktrees.find((w) => w.isMain)?.path ?? atProject?.path ?? null;
  const worktreeLabel = atProject?.worktrees.find((w) => w.path === cwd)?.label ?? null;
  const report = (err: unknown) => console.error(err);

  // If an archived or deleted chat is open, go to a new chat in the same worktree.
  const leave = (gone: Thread | undefined) =>
    gone &&
    setView((current) =>
      current?.kind === "thread" && current.threadId === gone.id
        ? { kind: "new", target: { projectId: gone.projectId, worktreePath: gone.worktreePath } }
        : current,
    );

  /** Whether `current` shows something in the project (and in the worktree, if given). */
  const showing = (current: View | null, projectId: string, worktreePath?: string) => {
    const at =
      current?.kind === "new" ? current.target : current?.kind === "thread" ? state?.threads.find((t) => t.id === current.threadId) : null;
    return !!at && at.projectId === projectId && (worktreePath === undefined || at.worktreePath === worktreePath);
  };

  const actions = useStableCallbacks({
    newChat: () => {
      if (thread) startNew({ projectId: thread.projectId, worktreePath: thread.worktreePath });
      else if (view.kind === "new" && view.target) startNew(view.target);
      else startNew(state?.projects[0] ? projectTarget(state, state.projects[0].id) : null);
    },
    newWorktree: (projectId: string) => startNew({ projectId, worktreePath: null }),
    startMerge: (projectId: string, worktrees: Worktree[]) =>
      setView({
        kind: "new",
        target: { projectId, worktreePath: null },
        send: { id: Date.now(), text: mergePrompt(worktrees, state?.threads ?? []), worktreeName: "merge" },
      }),
    newChatIn: (projectId: string, worktreePath: string) => startNew({ projectId, worktreePath }),
    removeProject: (projectId: string) => {
      update(
        () => api.removeProject(projectId),
        (s) => ({
          ...s,
          projects: s.projects.filter((p) => p.id !== projectId),
          threads: s.threads.filter((t) => t.projectId !== projectId),
        }),
      )
        .then(() => setView((current) => (showing(current, projectId) ? null : current)))
        .catch(report);
    },
    deleteWorktree: (projectId: string, worktreePath: string) => {
      api
        .deleteWorktree(projectId, worktreePath)
        .then(({ state: next, deleted }) => {
          client.setQueryData(stateKey, next);
          void client.invalidateQueries({ queryKey: ["status", projectId] });
          if (!deleted) return;
          setView((current) =>
            showing(current, projectId, worktreePath) ? { kind: "new", target: projectTarget(next, projectId) } : current,
          );
        })
        .catch(report);
    },
    openThread: (threadId: string) => setView({ kind: "thread", threadId }),
    startRename: (threadId: string) => setRenamingId(threadId),
    finishRename: (threadId: string, title: string | null) => {
      setRenamingId(null);
      if (!title) return;
      update(
        () => api.renameThread(threadId, title),
        (s) => ({ ...s, threads: s.threads.map((t) => (t.id === threadId ? { ...t, title } : t)) }),
      ).catch(report);
    },
    archive: (threadId: string) => {
      const gone = state?.threads.find((t) => t.id === threadId);
      update(() => api.archiveThread(threadId, true))
        .then(() => leave(gone))
        .catch(report);
    },
    remove: (threadId: string) => {
      const gone = state?.threads.find((t) => t.id === threadId);
      api
        .deleteThread(threadId)
        .then(({ state: next, deleted }) => {
          client.setQueryData(stateKey, next);
          if (deleted) leave(gone);
        })
        .catch(report);
    },
    reorder: (kind: SortableKind, parent: string | null, ids: string[]) =>
      update(() => api.reorder(kind, parent, ids), (s) => reorderState(s, kind, parent, ids)).catch(report),
    openSettings: () => setSettingsOpen(true),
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

  // The agent opened a page or ran a command in the terminal: show it.
  useEffect(() => api.onShowPanel((kind) => showPane(kind)), []);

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
    <div className="app">
      <Sidebar state={state} view={view} renamingId={renamingId} actions={actions} />
      <main className="main">
        <header className="main-header">
          <h1 className="main-header-title">{thread?.title ?? "New chat"}</h1>
          <div className="panel-toggles">
            {(["terminal", "browser"] as const).map((kind) => (
              <Tip key={kind} label={kind === "terminal" ? "Terminal" : "Browser"}>
                <button
                  type="button"
                  className={clsx("icon-button", panes[kind] && "on")}
                  aria-label={kind === "terminal" ? "Terminal" : "Browser"}
                  aria-pressed={panes[kind]}
                  onClick={() => showPane(kind, !panes[kind])}
                >
                  {kind === "terminal" ? <SquareTerminal size={15} /> : <Globe size={15} />}
                </button>
              </Tip>
            ))}
          </div>
        </header>
        <Group orientation="horizontal" className="main-split">
          <Panel id="chat" minSize="360px" className="main-pane">
            {thread ? (
              <Suspense fallback={null}>
                <ThreadView
                  key={thread.id}
                  thread={thread}
                  approvals={state.approvals.filter((a) => a.threadId === thread.id)}
                  onAnswer={actions.answerApproval}
                  onRun={actions.runCommand}
                  onSend={(text) => update(() => api.sendMessage(thread.id, text))}
                  onModelChange={(model) =>
                    update(
                      () => api.setThreadModel(thread.id, model),
                      (s) => ({ ...s, threads: s.threads.map((t) => (t.id === thread.id ? { ...t, model } : t)) }),
                    ).catch(report)
                  }
                  onOpenSettings={actions.openSettings}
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
                // Keeps a pending send, so picking another target doesn't reset the composer.
                onTargetChange={(target) => setView({ kind: "new", target, send })}
                onAddProject={async (path) => {
                  const { state: next, projectId } = await api.addProject(path);
                  client.setQueryData(stateKey, next);
                  client.setQueryData<Suggestion[]>(["suggestions"], (current) =>
                    current?.filter((s) => !next.projects.some((p) => p.path === s.path)),
                  );
                  if (projectId) startNew(projectTarget(next, projectId));
                }}
                onOpenSettings={actions.openSettings}
                onSubmit={async (target, text) => {
                  const { state: next, threadId } = await api.createThread({
                    ...target,
                    text,
                    worktreeName: send?.worktreeName,
                    model: aiSettings?.model ?? undefined,
                  });
                  client.setQueryData(stateKey, next);
                  void client.invalidateQueries({ queryKey: ["status", target.projectId] });
                  setView({ kind: "thread", threadId });
                  const created = next.threads.find((t) => t.id === threadId);
                  if (created) void import("./chat").then(({ chatFor }) => chatFor(created).regenerate()); // the first reply
                }}
              />
            )}
          </Panel>
          {(panes.browser || panes.terminal) && (
            <>
              <Separator className="split-handle" />
              <Panel id="side" defaultSize="45%" minSize="300px">
                <Suspense fallback={null}>
                  <Group orientation="vertical" className="side-split">
                    {panes.browser && (
                      <Panel id="browser" minSize="160px">
                        {/* The page is a native view drawn over the app, so it hides while a dialog is open. */}
                        <BrowserPane visible={!settingsOpen} onClose={() => showPane("browser", false)} />
                      </Panel>
                    )}
                    {panes.browser && panes.terminal && <Separator className="split-handle-row" />}
                    {panes.terminal && (
                      <Panel id="terminal" minSize="120px">
                        <TerminalPane cwd={cwd} worktree={worktreeLabel} onClose={() => showPane("terminal", false)} />
                      </Panel>
                    )}
                  </Group>
                </Suspense>
              </Panel>
            </>
          )}
        </Group>
      </main>
      <SettingsModal
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        state={state}
        onUnarchive={(threadId) => update(() => api.archiveThread(threadId, false)).catch(report)}
        onDelete={actions.remove}
      />
    </div>
  );
}

/** The state with one list in the new order, matching what the main process will save. */
function reorderState(state: AppState, kind: SortableKind, parent: string | null, ids: string[]): AppState {
  const rank = new Map(ids.map((id, i) => [id, i]));
  const byRank =
    <T,>(key: (item: T) => string) =>
    (a: T, b: T) =>
      (rank.get(key(a)) ?? 0) - (rank.get(key(b)) ?? 0);

  if (kind === "project") return { ...state, projects: [...state.projects].sort(byRank((p) => p.id)) };
  if (kind === "worktree") {
    return {
      ...state,
      projects: state.projects.map((p) =>
        p.id === parent ? { ...p, worktrees: [...p.worktrees].sort(byRank((w) => w.path)) } : p,
      ),
    };
  }
  // Chats: reorder this worktree's chats within the positions they already occupy.
  const slots = state.threads.flatMap((t, i) => (t.worktreePath === parent ? [i] : []));
  const sorted = slots.map((i) => state.threads[i]).sort(byRank((t) => t.id));
  const threads = [...state.threads];
  slots.forEach((slot, k) => (threads[slot] = sorted[k]));
  return { ...state, threads };
}
