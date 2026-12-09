import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { RemoteChat, RemoteTask, Thread } from "../shared/types";
import { api, errorMessage } from "./api";
import { agentTabValue, MainTabs } from "./ChatTabs";
import { EmptyState } from "./ui/EmptyState";
import { ErrorNote } from "./ErrorNote";
import { RightClickMenus } from "./RightClickMenu";
import { SpecView } from "./SpecView";
import { MessageList, useChatScroll } from "./ThreadView";
import { Remote } from "./Widget";

const noop = () => {};
const nothing = () => Promise.reject(new Error("Only its creator can change it."));

/** A shared chat as a chat of the app's, to show as one: its messages as its spec's items or its conversation are drawn. */
function asThread(task: RemoteTask, chat: RemoteChat): Thread {
  return { id: chat.id, projectId: task.projectId, worktreePath: null, worktreeLabel: "", title: chat.title, createdAt: chat.messages[0]?.createdAt ?? task.updatedAt, updatedAt: task.updatedAt, mode: "spec", messages: chat.messages };
}

/**
 * Someone else's task, shared with the org (docs/design.md, A task, only read): Back, then its Spec Manager and its agents'
 * tabs; its spec's items, or an agent's chat, as its creator's computer sends them, followed while it shows. Nothing to
 * write in, and no column beside it: its code is on their computer.
 */
export function RemoteTaskPage({ task, back }: { task: RemoteTask; back: ReactNode }) {
  const client = useQueryClient();
  const key = ["remote-task", task.id];
  const { data: chats, error } = useQuery({ queryKey: key, queryFn: () => api.remoteTask(task.id) });
  // Followed while it shows: each change to its chats is read again.
  useEffect(() => {
    void api.watchRemoteTask(task.id).catch(() => {});
    const off = api.onRemoteTaskChanged((id) => {
      if (id === task.id) void client.invalidateQueries({ queryKey: key });
    });
    return () => {
      off();
      void api.watchRemoteTask(null).catch(() => {});
    };
  }, [task.id]);
  const [shownId, setShownId] = useState<string | null>(null);
  const manager = chats?.find((c) => c.kind === "manager") ?? chats?.[0];
  const agents = chats?.filter((c) => c.kind === "agent") ?? [];
  const shown = chats?.find((c) => c.id === shownId) ?? manager;
  const messages = useMemo((): UIMessage[] => (shown?.messages ?? []).map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] })), [shown]);
  const { scrollRef, contentRef } = useChatScroll(chats !== undefined);
  const working = task.status === "working";
  return (
    <div className="remote-task" data-title={task.title}>
      {/* Its title alone, and who made it (docs/design.md, Bar); Back and its tabs in the bar under it. */}
      <header className="bar">
        <span className="bar-title">{task.title}</span>
        <span className="bar-detail">{task.creatorName}</span>
      </header>
      <header className="bar main-header">
        {back}
        <MainTabs
          tabs={[{ view: "spec" }]}
          view={shown && shown !== manager ? agentTabValue(shown.id) : "spec"}
          onChange={() => setShownId(null)}
          onClose={noop}
          onMove={noop}
          agents={agents.map((chat, i) => ({ key: chat.id, label: `Agent ${i + 1}`, onPick: () => setShownId(chat.id) }))}
        />
      </header>
      <div className="thread">
        <div className="messages" ref={scrollRef}>
          <RightClickMenus>
            {/* What's in it came from them: its visuals aren't drawn here (Widget.tsx). */}
            <Remote.Provider value>
              <div className="messages-inner" ref={contentRef}>
                {shown && shown === manager ? (
                  <SpecView thread={asThread(task, shown)} messages={messages} replying={working} requests={[]} onAnswer={noop} onSend={nothing} readOnly />
                ) : shown ? (
                  <MessageList messages={messages} />
                ) : null}
                {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
              </div>
            </Remote.Provider>
          </RightClickMenus>
        </div>
        {chats && chats.length === 0 && <EmptyState>Nothing shared yet</EmptyState>}
      </div>
    </div>
  );
}
