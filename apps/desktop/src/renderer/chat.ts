import { Chat } from "@ai-sdk/react";
import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import type { Thread } from "../shared/types";
import { api, errorMessage } from "./api";

/**
 * The main process replies to the thread as saved (the user's message is saved before it
 * asks), streaming UI message chunks back over IPC.
 */
const transport: ChatTransport<UIMessage> = {
  async sendMessages({ chatId, abortSignal }) {
    let unsubscribe = () => {};
    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        unsubscribe = api.onReplyChunk((threadId, chunk) => {
          if (threadId !== chatId) return;
          if (chunk) {
            controller.enqueue(chunk);
          } else {
            unsubscribe();
            controller.close();
          }
        });
      },
      cancel: () => unsubscribe(),
    });
    abortSignal?.addEventListener("abort", () => void api.stopReply(chatId));
    try {
      await api.reply(chatId);
    } catch (err) {
      unsubscribe();
      throw new Error(errorMessage(err));
    }
    return stream;
  },
  reconnectToStream: async () => null,
};

const chats = new Map<string, Chat<UIMessage>>();

/** One Chat per thread for the session, so a reply keeps streaming while another chat is open. */
export function chatFor(thread: Thread): Chat<UIMessage> {
  let chat = chats.get(thread.id);
  if (!chat) {
    chat = new Chat<UIMessage>({
      id: thread.id,
      transport,
      messages: thread.messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] })),
    });
    chats.set(thread.id, chat);
  }
  return chat;
}

export function messageText(message: UIMessage): string {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
}
