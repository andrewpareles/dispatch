import { Chat } from "@ai-sdk/react";
import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import { savedLog } from "../shared/specState";
import type { Thread } from "../shared/types";
import { api, errorMessage, on } from "./api";

/** The main process replies to the thread as saved (the user's message is saved before it asks), streaming chunks back over IPC. */
const transport: ChatTransport<UIMessage> = {
  async sendMessages({ chatId, abortSignal }) {
    let off = () => {};
    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        off = on("ai:chunk", (threadId, chunk) => {
          if (threadId !== chatId) return;
          if (chunk) return controller.enqueue(chunk);
          off();
          controller.close();
        });
      },
      cancel: () => off(),
    });
    abortSignal?.addEventListener("abort", () => void api.stopReply(chatId));
    try {
      await api.reply(chatId);
    } catch (err) {
      off();
      throw new Error(errorMessage(err));
    }
    return stream;
  },
  reconnectToStream: () => Promise.resolve(null),
};

const chats = new Map<string, Chat<UIMessage>>();

/** One Chat per thread for the session, so a reply keeps streaming while another chat is open. */
export function chatFor(thread: Thread): Chat<UIMessage> {
  const chat = chats.get(thread.id) ?? new Chat<UIMessage>({ id: thread.id, transport, messages: savedLog(thread.messages) });
  chats.set(thread.id, chat);
  return chat;
}

/** Whether a reply is going in the chat here: streaming, or ended but not yet closed. */
export function replyGoing(threadId: string): boolean {
  const status = chats.get(threadId)?.status;
  return status === "submitted" || status === "streaming";
}

/** The chat as saved, to reply in, unless a reply's going. */
function asSaved(thread: Thread): Chat<UIMessage> | null {
  if (replyGoing(thread.id)) return null;
  const chat = chatFor(thread);
  chat.messages = savedLog(thread.messages);
  return chat;
}

/** Replies in the chat as saved, whose last message the main process added. */
export const replyAsSaved = (thread: Thread) => void asSaved(thread)?.regenerate();

/** Asks again for the reply that failed: to the user's message; or, cut off partway, going on from what of it was saved. */
export const retryReply = (thread: Thread) => void asSaved(thread)?.sendMessage();
