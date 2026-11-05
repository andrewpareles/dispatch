import { useEffect, useState } from "react";
import type { AppState, Thread } from "../shared/types";
import { api } from "./api";
import { NewChat } from "./NewChat";
import { Sidebar } from "./Sidebar";
import { projectTarget, type Target } from "./target";
import { ThreadView } from "./ThreadView";

/** Either the new-chat page (with the draft's project/worktree) or an existing thread. */
export type View = { kind: "new"; target: Target | null } | { kind: "thread"; threadId: string };

export function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [view, setView] = useState<View>({ kind: "new", target: null });

  useEffect(() => {
    void api.getState().then((loaded) => {
      setState(loaded);
      setView({ kind: "new", target: loaded.projects[0] ? projectTarget(loaded, loaded.projects[0].id) : null });
    });
  }, []);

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

  return (
    <div className="app">
      <Sidebar
        state={state}
        view={view}
        onNewChat={newChat}
        onNewWorktree={(projectId) => startNew({ projectId, worktreePath: null })}
        onNewChatIn={(projectId, worktreePath) => startNew({ projectId, worktreePath })}
        onOpenThread={(threadId) => setView({ kind: "thread", threadId })}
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
            target={view.kind === "new" ? view.target : null}
            onTargetChange={startNew}
            onAddProject={async () => {
              const { state: next, projectId } = await api.addProject();
              setState(next);
              if (projectId) startNew(projectTarget(next, projectId));
            }}
            onSubmit={async (target, text) => {
              const { state: next, threadId } = await api.createThread({ ...target, text });
              setState(next);
              setView({ kind: "thread", threadId });
            }}
          />
        )}
      </main>
    </div>
  );
}
