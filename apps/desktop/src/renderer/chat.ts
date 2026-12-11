import { Chat } from "@ai-sdk/react";
import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import type { Thread } from "../shared/types";
import { api, errorMessage, on } from "./api";

/**
 * The main process replies to the thread as saved (the user's message is saved before it
 * asks), streaming UI message chunks back over IPC.
 */
const transport: ChatTransport<UIMessage> = {
  async sendMessages({ chatId, abortSignal }) {
    let unsubscribe = () => {};
    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        unsubscribe = on("ai:chunk", (threadId, chunk) => {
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

/** A chat's messages as saved, as the AI SDK's. */
export const uiMessages = (thread: Thread): UIMessage[] =>
  thread.messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));

/** One Chat per thread for the session, so a reply keeps streaming while another chat is open. */
export function chatFor(thread: Thread): Chat<UIMessage> {
  let chat = chats.get(thread.id);
  if (!chat) {
    chat = new Chat<UIMessage>({ id: thread.id, transport, messages: uiMessages(thread) });
    chats.set(thread.id, chat);
  }
  return chat;
}

/** Whether a reply is going in the chat here: streaming, or ended but not yet closed. */
export function replyGoing(threadId: string): boolean {
  const status = chats.get(threadId)?.status;
  return status === "submitted" || status === "streaming";
}

/** Replies in the chat as saved, whose last message the main process added, unless a reply's already going. */
export function replyAsSaved(thread: Thread): void {
  const chat = chatFor(thread);
  if (chat.status === "submitted" || chat.status === "streaming") return;
  chat.messages = uiMessages(thread);
  void chat.regenerate();
}

/**
 * Asks again for the reply that failed, in the chat as saved: to the user's message; or, cut off
 * partway, going on from what of it was saved (the request a message-less send makes, which goes
 * on with the last message if it's the agent's).
 */
export function retryReply(thread: Thread): void {
  const chat = chatFor(thread);
  if (chat.status === "submitted" || chat.status === "streaming") return;
  chat.messages = uiMessages(thread);
  void chat.sendMessage();
}

export function messageText(message: UIMessage): string {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
}
