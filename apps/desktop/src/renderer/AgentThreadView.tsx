import { useQuery } from "@tanstack/react-query";
import type { FileUIPart, UIMessage } from "ai";
import { useEffect, useMemo } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { AgentThread, Message } from "../shared/types";
import { api, errorMessage } from "./api";
import { chatFile } from "./chatFile";
import { MessageList } from "./ThreadView";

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
  /** Goes on with a Claude Code chat in a new chat here, with the chat attached as Markdown. */
  onContinue(file: FileUIPart): void;
}

/** Another coding agent's chat as its files have it, read again when they change; only read. */
export function AgentThreadView({ thread, onRun, onContinue }: AgentThreadViewProps) {
  const { data, error, refetch } = useQuery({
    queryKey: ["agent-thread", thread.agent, thread.id],
    // When it was read from, to tell when the chat has changed since.
    queryFn: async () => ({ readAt: Date.now(), messages: await api.readAgentThread(thread.agent, thread.id) }),
    staleTime: Infinity,
  });
  // The sidebar looks for changes every few seconds; read again when it finds one.
  useEffect(() => {
    if (data && thread.updatedAt >= data.readAt) void refetch();
  }, [data, thread.updatedAt, refetch]);
  // Not the agent's summaries of earlier records: they're for going on with the chat.
  const messages = useMemo(() => (data?.messages ?? []).filter((m) => !m.summary).map(toUIMessage), [data]);
  // Opens at the bottom and stays there as the chat grows, unless the user scrolls up.
  const { scrollRef, contentRef } = useStickToBottom({ initial: "instant", resize: "instant" });

  return (
    <div className="thread">
      <div className="messages" ref={scrollRef}>
        <div className="messages-inner" ref={contentRef}>
          <MessageList messages={messages} onRun={onRun} />
          {error && <p className="error">{errorMessage(error)}</p>}
        </div>
      </div>
      {thread.agent === "claude" && (
        <div className="thread-composer agent-continue">
          <button
            type="button"
            className="button"
            disabled={!data}
            onClick={() => data && void chatFile(thread, data.messages).then(onContinue)}
          >
            Continue in Void
          </button>
        </div>
      )}
    </div>
  );
}
