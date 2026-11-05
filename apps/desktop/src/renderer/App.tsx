import { useEffect, useRef, useState } from "react";
import type { AppState, Suggestion, Thread, ThreadMenuAction } from "../shared/types";
import { api } from "./api";
import { chatFor } from "./chat";
import { NewChat } from "./NewChat";
import { SettingsModal } from "./SettingsModal";
import { Sidebar } from "./Sidebar";
import { projectTarget, type Target } from "./target";
import { ThreadView } from "./ThreadView";

/** Either the new-chat page (with the draft's project/worktree) or an existing thread. */
export type View = { kind: "new"; target: Target | null } | { kind: "thread"; threadId: string };

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [view, setView] = useState<View>({ kind: "new", target: null });
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const onMenuAction = useRef<(threadId: string, action: ThreadMenuAction) => void>(() => {});

  useEffect(() => {
    void api.getState().then((loaded) => {
      setState(loaded);
      setView({ kind: "new", target: loaded.projects[0] ? projectTarget(loaded, loaded.projects[0].id) : null });
    });
    // Slower (reads other agents' history and asks git about each folder), so it arrives later.
    api.suggestProjects().then(setSuggestions, () => {});
    return api.onThreadMenu((threadId, action) => onMenuAction.current(threadId, action));
  }, []);

  // A finished reply has been saved to its thread, which also moves the thread up.
  useEffect(
    () =>
      api.onReplyChunk((_threadId, chunk) => {
        if (chunk === null) api.getState().then(setState, console.error);
      }),
    [],
  );

  if (!state) return null;

  const thread: Thread | undefined =
    view.kind === "thread" ? state.threads.find((t) => t.id === view.threadId) : undefined;
  const startNew = (target: Target | null) => setView({ kind: "new", target });

  // New chat from the top of the sidebar: stay where the user is.
  const newChat = () => {
    if (thread) startNew({ projectId: thread.projectId, worktreePath: thread.worktreePath });
    else if (view.kind === "new" && view.target) startNew(view.target);
    else startNew(state.projects[0] ? projectTarget(state, state.projects[0].id) : null);
  };

  // Leaving an open chat that was archived or deleted: start a new one in the same worktree.
  const leave = (gone: Thread | undefined) => {
    if (gone && view.kind === "thread" && view.threadId === gone.id) {
      startNew({ projectId: gone.projectId, worktreePath: gone.worktreePath });
    }
  };

  const rename = async (threadId: string, title: string) => {
    setRenamingId(null);
    setState({ ...state, threads: state.threads.map((t) => (t.id === threadId ? { ...t, title } : t)) });
    setState(await api.renameThread(threadId, title));
  };
  const archive = async (threadId: string, archived: boolean) => {
    const target = state.threads.find((t) => t.id === threadId);
    setState(await api.archiveThread(threadId, archived));
    if (archived) leave(target);
  };
  const remove = async (threadId: string) => {
    const target = state.threads.find((t) => t.id === threadId);
    const { state: next, deleted } = await api.deleteThread(threadId);
    setState(next);
    if (deleted) leave(target);
  };
  const report = (err: unknown) => console.error(err);

  onMenuAction.current = (threadId, action) => {
    if (action === "rename") setRenamingId(threadId);
    else if (action === "archive") archive(threadId, true).catch(report);
    else remove(threadId).catch(report);
  };

  return (
    <div className="app">
      <Sidebar
        state={state}
        view={view}
        renamingId={renamingId}
        onNewChat={newChat}
        onNewWorktree={(projectId) => startNew({ projectId, worktreePath: null })}
        onNewChatIn={(projectId, worktreePath) => startNew({ projectId, worktreePath })}
        onOpenThread={(threadId) => setView({ kind: "thread", threadId })}
        onRenameStart={setRenamingId}
        onRename={(threadId, title) => rename(threadId, title).catch(report)}
        onRenameCancel={() => setRenamingId(null)}
        onThreadMenu={(threadId) => api.showThreadMenu(threadId).catch(report)}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <main className="main">
        <div className="titlebar" />
        {thread ? (
          <ThreadView
            key={thread.id}
            thread={thread}
            onSend={async (text) => setState(await api.sendMessage(thread.id, text))}
          />
        ) : (
          <NewChat
            state={state}
            suggestions={suggestions}
            target={view.kind === "new" ? view.target : null}
            onTargetChange={startNew}
            onAddProject={async (path) => {
              const { state: next, projectId } = await api.addProject(path);
              setState(next);
              setSuggestions((current) => current.filter((s) => !next.projects.some((p) => p.path === s.path)));
              if (projectId) startNew(projectTarget(next, projectId));
            }}
            onSubmit={async (target, text) => {
              const { state: next, threadId } = await api.createThread({ ...target, text });
              setState(next);
              setView({ kind: "thread", threadId });
              const created = next.threads.find((t) => t.id === threadId);
              if (created) void chatFor(created).regenerate(); // the first reply
            }}
          />
        )}
      </main>
      {settingsOpen && (
        <SettingsModal
          state={state}
          onClose={() => setSettingsOpen(false)}
          onUnarchive={(threadId) => archive(threadId, false).catch(report)}
          onDelete={(threadId) => remove(threadId).catch(report)}
        />
      )}
    </div>
  );
}
