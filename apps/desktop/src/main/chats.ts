import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { AppSettings } from "../shared/ipc";
import { messageOf, type Chat, type Message, type Part } from "../shared/model";
import type { Agents } from "./agents";
import { serve, type Tool } from "./agents/bridge";
import type { AgentEvent } from "./agents/types";
import { emit } from "./ipc";
import { ask, setFailed, setReplying, track } from "./live";
import { notify } from "./notify";
import { asText } from "./json";
import type { Store } from "./store";

type AgentMessage = Extract<Message, { role: "agent" }>;
/** What's written to a chat: by the user, or by the app (what its reviewers found, or the user's edit of its spec). */
export type Said = { role: "user"; text: string } | { role: "app"; text: string; about: "review" | "spec" };

/** What the board gives a chat's turns: Dispatch's tools for its agent, and what it's told; and what it does once a chat's idle. */
export interface ChatHooks {
  /** Its tools and what it's told, and whether it only reads (a reviewer's). */
  turn(chat: Chat): Promise<{ tools: Record<string, Tool>; instructions: string; readOnly: boolean }>;
  idle(chat: Chat): void;
}

/** A chat's file is saved, and the window told, at most this often as its agent works. */
const SAVE_MS = 120;
const SUMMARY_CHARS = 140;
/** How much of what was said before a turn without a session is given (the end of it). */
const EARLIER_CHARS = 40_000;
/** A tool call's input's fields that say best what it's called on, first to last. */
const TELLING = ["command", "file_path", "path", "files", "description", "name", "pattern", "query", "url", "prompt"];
const Fields = z.record(z.string(), z.unknown());

/** What a tool call's called on, in a line: its command, its file; else its first text. */
function summaryOf(input: unknown): string {
  const fields = Fields.safeParse(input);
  if (!fields.success) return asText(input).slice(0, SUMMARY_CHARS);
  const values = [...TELLING.map((key) => fields.data[key]), ...Object.values(fields.data)];
  const said = values.find((value): value is string => typeof value === "string" && value.trim() !== "") ?? "";
  return (said.split("\n")[0] ?? "").slice(0, SUMMARY_CHARS);
}

/** What the user and the app said since the agent last replied: its next turn's prompt. */
function pending(chat: Chat): string {
  const last = chat.messages.findLastIndex((m) => m.role === "agent");
  return chat.messages
    .slice(last + 1)
    .flatMap((m) => (m.role === "agent" ? [] : [m.role === "app" && m.about === "review" ? `[review]\n${m.text}` : m.text]))
    .join("\n\n");
}

/** A model's agent: "codex" of "codex:gpt-6.2-sol". */
const agentOf = (model: string) => model.split(":")[0] ?? model;

/** What was said before the agent last replied (the end of it), quoted. */
function earlier(chat: Chat): string {
  const last = chat.messages.findLastIndex((m) => m.role === "agent");
  const said = chat.messages.slice(0, last + 1).map((m) => (m.role === "agent" ? `Agent: ${m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("").trim()}` : `${m.role === "app" ? "Dispatch" : "User"}: ${m.text}`));
  return said.join("\n\n").slice(-EARLIER_CHARS).split("\n").map((line) => `> ${line}`).join("\n");
}

/** A turn's prompt: what's new; and, for a chat that went on before in a session it can't go on with (its model's now another agent's), what was said first. */
function promptOf(chat: Chat): string {
  if (chat.session !== null || !chat.messages.some((m) => m.role === "agent")) return pending(chat);
  return `This chat went on before, in a session you don't have (another model's): you take it over. What was said:\n\n${earlier(chat)}\n\nNow:\n\n${pending(chat)}`;
}

/** An agent's event, into its message's parts. */
function apply(parts: Part[], event: AgentEvent): void {
  switch (event.type) {
    case "text":
    case "reasoning": {
      const type = event.type === "text" ? "text" : "thinking";
      const last = parts.at(-1);
      if (last?.type === type) last.text += event.delta;
      else parts.push({ type, text: event.delta });
      return;
    }
    case "tool-start":
      parts.push({ type: "tool", id: event.id, name: event.name, dispatch: event.server === "dispatch", summary: summaryOf(event.input), state: "running", output: "" });
      return;
    case "tool-end":
      return endTool(parts, event);
    case "session":
      return;
  }
}

function endTool(parts: Part[], event: Extract<AgentEvent, { type: "tool-end" }>): void {
  const part = parts.find((p) => p.type === "tool" && p.id === event.id);
  if (part?.type === "tool") Object.assign(part, { state: event.error ? "failed" : "done", output: event.output });
}

/** The last line of what an agent's doing, for the box of AIs running. */
function lastLine(parts: Part[]): string {
  const last = parts.at(-1);
  return last?.type === "tool" ? `⏺ ${last.name}` : (last?.text ?? "");
}

/**
 * Every chat's conversation with its agent: what's written to it is saved, and its agent replies in
 * a turn of its own, one turn at a time; what's written meanwhile goes in the next.
 */
export class Chats {
  private readonly running = new Map<string, AbortController>();
  private readonly waiters = new Map<string, (() => void)[]>();
  hooks: ChatHooks = { turn: () => Promise.resolve({ tools: {}, instructions: "", readOnly: false }), idle: () => undefined };

  constructor(private readonly app: { store: Store; agents: Agents; settings(): Promise<AppSettings> }) {}

  get(id: string): Promise<Chat | null> {
    return this.app.store.chat(id).get();
  }

  /** A new chat, and its first message, which its agent starts on; with none, it waits for the user's. */
  async create(chat: Omit<Chat, "messages" | "session">, first: string | null): Promise<void> {
    await this.app.store.chat(chat.id).set({ ...chat, session: null, messages: [] });
    if (first !== null) await this.send(chat.id, { role: "user", text: first });
  }

  /** Adds a message (or several, which go in one turn together), which the chat's agent gets in its next turn: now, if it isn't in one. */
  async send(id: string, said: Said | Said[]): Promise<void> {
    const all = (Array.isArray(said) ? said : [said]).map((s) => ({ ...s, id: randomUUID(), at: Date.now() }));
    await this.app.store.chat(id).update((chat) => void chat?.messages.push(...all));
    emit("chat", id);
    if (!this.running.has(id)) void this.loop(id);
  }

  /** Its model, from its next turn. Another agent's can't go on with its session: its next turn starts a new one, given what was said. */
  async setModel(id: string, model: string): Promise<void> {
    await this.app.store.chat(id).update((chat) => {
      if (!chat) return;
      if (agentOf(chat.model) !== agentOf(model)) chat.session = null;
      chat.model = model;
    });
    emit("chat", id);
  }

  stop(id: string): void {
    this.running.get(id)?.abort();
  }

  /** Resolves once the chat's agent has nothing more to reply to. */
  whenIdle(id: string): Promise<void> {
    if (!this.running.has(id)) return Promise.resolve();
    return new Promise((resolve) => this.waiters.set(id, [...(this.waiters.get(id) ?? []), resolve]));
  }

  isRunning(id: string): boolean {
    return this.running.has(id);
  }

  private async loop(id: string): Promise<void> {
    const controller = new AbortController();
    this.running.set(id, controller);
    setReplying(id, true);
    try {
      for (let chat = await this.get(id); chat && pending(chat) && !controller.signal.aborted; chat = await this.get(id)) await this.turn(chat, controller.signal);
    } finally {
      this.running.delete(id);
      setReplying(id, false);
      for (const resolve of this.waiters.get(id) ?? []) resolve();
      this.waiters.delete(id);
      const chat = await this.get(id);
      if (chat && !controller.signal.aborted) this.hooks.idle(chat);
    }
  }

  private async turn(chat: Chat, signal: AbortSignal): Promise<void> {
    const message: AgentMessage = { role: "agent", id: randomUUID(), at: Date.now(), parts: [], error: null };
    const file = this.app.store.chat(chat.id);
    const prompt = promptOf(chat);
    await file.update((c) => void c?.messages.push(message));
    const save = () => file.update((c) => void c?.messages.splice(c.messages.findIndex((m) => m.id === message.id), 1, structuredClone(message)));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const saveSoon = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        void save().then(() => emit("chat", chat.id));
      }, SAVE_MS);
    };
    const box = track({ kind: chat.role, label: chat.title, chatId: chat.id, taskId: chat.taskId }, () => this.stop(chat.id));
    const emitted = (event: AgentEvent) => {
      if (event.type === "session") {
        void file.update((c) => {
          // Kept unless its model's since been switched to another agent's, whose session it isn't.
          if (c && agentOf(c.model) === agentOf(chat.model)) c.session = event.id;
        });
      }
      apply(message.parts, event);
      box.say(lastLine(message.parts));
      saveSoon();
    };
    let served: Awaited<ReturnType<typeof serve>> | null = null;
    try {
      // Its tools and what it's told; for an agent, once its worktree's made, which it may still be.
      const { tools, instructions, readOnly } = await this.hooks.turn(chat);
      signal.throwIfAborted();
      served = await serve(tools, signal);
      await this.app.agents.run(chat.model, { kind: "chat", mcp: served.mcp, readOnly, cwd: chat.cwd, session: chat.session, prompt, instructions, approve: (asked) => this.approve(chat, { ...asked, signal }), emit: emitted, signal });
      setFailed(chat.id, false);
    } catch (error) {
      message.error = signal.aborted ? null : messageOf(error);
      setFailed(chat.id, !signal.aborted);
    } finally {
      served?.stop();
      box.done();
      clearTimeout(timer);
      // A tool call cut off ends, so it doesn't show as going on.
      for (const part of message.parts) if (part.type === "tool" && part.state === "running") Object.assign(part, { state: "failed", output: "Stopped." });
      await save();
      emit("chat", chat.id);
    }
  }

  /** Asks the user before the agent changes their machine, unless they've said not to ask. */
  private async approve(chat: Chat, asked: { id: string | null; tool: string; summary: string; signal: AbortSignal }): Promise<boolean> {
    if ((await this.app.settings()).autoApprove) return true;
    notify({ id: chat.id, title: chat.title, what: `${asked.tool}: ${asked.summary}` });
    const answer = await ask({ kind: "approval", id: randomUUID(), chatId: chat.id, callId: asked.id, tool: asked.tool, summary: asked.summary }, asked.signal);
    return answer.kind === "approval" && answer.allow;
  }
}
