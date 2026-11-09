import { useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { useEffect, useMemo } from "react";
import { useStickToBottom } from "use-stick-to-bottom";
import type { AgentThread, Message } from "../shared/types";
import { api, errorMessage } from "./api";
import { MessageList } from "./ThreadView";

// Messages a read didn't change stay the same objects (TanStack Query keeps equal data), and
// so do their UI messages: only new ones are drawn.
const uiMessages = new WeakMap<Message, UIMessage>();
function toUIMessage(m: Message): UIMessage {
  let ui = uiMessages.get(m);
  if (!ui) uiMessages.set(m, (ui = { id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));
  return ui;
}

/** Another coding agent's chat as its files have it, read again when they change; only read. */
export function AgentThreadView({ thread, onRun }: { thread: AgentThread; onRun(command: string): void }) {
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
  const messages = useMemo(() => (data?.messages ?? []).map(toUIMessage), [data]);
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
    </div>
  );
}
