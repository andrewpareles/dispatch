import { useQuery } from "@tanstack/react-query";
import type { FileUIPart, UIMessage } from "ai";
import { useEffect, useMemo, type ReactNode } from "react";
import type { AgentThread, Message } from "../shared/types";
import { errorMessage } from "./api";
import { ErrorNote } from "./ErrorNote";
import { chatFile } from "./chatFile";
import { FileLinks } from "./fileLinks";
import { agentThreadQuery } from "./queries";
import { RightClickMenus } from "./RightClickMenu";
import { MessageList, PinnedPlan, pinnedTodo, useChatScroll } from "./ThreadView";

// Messages a read didn't change stay the same objects (TanStack Query keeps equal data), and
// so do their UI messages: only new ones are drawn.
const uiMessages = new WeakMap<Message, UIMessage>();
function toUIMessage(m: Message): UIMessage {
  let ui = uiMessages.get(m);
  if (!ui) uiMessages.set(m, (ui = { id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));
  return ui;
}

interface AgentThreadViewProps {
  thread: AgentThread;
  onRun(command: string): void;
  /** Opens a file a reply linked, beside the chat. */
  onOpenFile(file: string, line: number | null): void;
  /** Goes on with a Claude Code chat in a new chat here, with the chat attached as Markdown. */
  onContinue(file: FileUIPart): void;
  /** Floats over the bottom of the chat: the task's next step. */
  suggestion?: ReactNode;
}

/** Another coding agent's chat as its files have it, read again when they change; only read. */
export function AgentThreadView({ thread, onRun, onOpenFile, onContinue, suggestion }: AgentThreadViewProps) {
  const { data, error, refetch } = useQuery(agentThreadQuery(thread));
  // The sidebar looks for changes every few seconds; read again when it finds one.
  useEffect(() => {
    if (data && thread.updatedAt >= data.readAt) void refetch();
  }, [data, thread.updatedAt, refetch]);
  // Not the agent's summaries of earlier records: they're for going on with the chat.
  const messages = useMemo(() => (data?.messages ?? []).filter((m) => !m.summary).map(toUIMessage), [data]);
  // Opens at the bottom and stays there as the chat grows, unless the user scrolls up.
  const { scrollRef, contentRef } = useChatScroll(data !== undefined);
  const pinned = useMemo(() => pinnedTodo(messages), [messages]);

  return (
    <div className="thread" data-title={thread.title}>
      <div className="messages" ref={scrollRef}>
        <RightClickMenus>
          <div className="messages-inner" ref={contentRef}>
            <FileLinks worktree={thread.worktreePath} onOpen={onOpenFile}>
              <MessageList messages={messages} onRun={onRun} pinned={pinned?.toolCallId ?? null} />
            </FileLinks>
            {error && <ErrorNote>{errorMessage(error)}</ErrorNote>}
          </div>
        </RightClickMenus>
      </div>
      <PinnedPlan part={pinned} />
      {(thread.agent === "claude" || suggestion) && (
        <div className="thread-composer agent-continue">
          <div className="agent-continue-box">
            {suggestion && <div className="composer-suggestion">{suggestion}</div>}
            {thread.agent === "claude" && (
              <button
                type="button"
                className="button large"
                disabled={!data}
                onClick={() => data && void chatFile(thread, data.messages).then(onContinue)}
              >
                Continue in Dispatch
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
