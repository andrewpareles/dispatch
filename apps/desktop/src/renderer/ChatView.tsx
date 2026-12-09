import clsx from "clsx";
import { LoaderCircle, Wrench } from "lucide-react";
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from "react";
import type { Answer, Live, Message, Part, Request } from "../shared/model";
import { call, useChat } from "./api";
import { Composer } from "./Composer";
import { Markdown } from "./Markdown";
import { LARGE, SMALL } from "./ui";

/** How close to the bottom counts as at it, in pixels: there, the chat stays at the bottom as it grows. */
const NEAR_BOTTOM = 40;
/** Dispatch's own tools, as the user reads them. */
const DISPATCH_TOOLS: Record<string, string> = {
  start_agent: "Started an agent",
  wait_for_agents: "Waited for its agents",
  run_tests: "Ran its tests",
  ask_user: "Asked you",
  stop_reviews: "Stopped its reviews",
  add_reviewer: "Added a reviewer",
  finish_review: "Gave its verdict",
  create_pr: "Made the pull request",
  merge_pr: "Merged the pull request",
};

type ToolPart = Extract<Part, { type: "tool" }>;

/** The end of a start_agent or add_reviewer call's output: the chat of the agent or reviewer it made. */
const ITS_CHAT = / \(Its chat: ([\w-]+)\.\)$/;

/** The agent each of a manager's start_agent calls started: its chat, by the call's ID. */
function agentsStarted(messages: Message[]): Map<string, string> {
  const parts = messages.flatMap((m) => (m.role === "agent" ? m.parts : []));
  return new Map(parts.flatMap((p) => (p.type === "tool" && p.dispatch && (p.name === "start_agent" || p.name === "add_reviewer") ? [ITS_CHAT.exec(p.output)?.[1]].flatMap((chatId) => (chatId ? [[p.id, chatId] as const] : [])) : [])));
}

const answer = (id: string, given: Answer) => void call("answer", id, given);

/** A tool call: what it was, on what; asking first, Allow and Deny on it; asking the user, the questions in its place. */
function ToolView({ part, asks, agent, onOpenAgent }: { part: ToolPart; asks: Request | undefined; agent: string | undefined; onOpenAgent: (chatId: string) => void }): ReactElement {
  if (asks?.kind === "questions") return <Questions request={asks} />;
  return (
    <details className="tool" data-state={part.state}>
      <summary>
        {part.state === "running" ? <LoaderCircle size={SMALL} className="spin" /> : <Wrench size={SMALL} />}
        <span className="tool-name">{part.dispatch ? (DISPATCH_TOOLS[part.name] ?? part.name) : part.name}</span>
        <span className="faint">{part.summary}</span>
        {agent !== undefined && (
          <button
            type="button"
            className="link open-agent"
            onClick={(e) => {
              e.preventDefault();
              onOpenAgent(agent);
            }}
          >
            Open its chat
          </button>
        )}
        {asks?.kind === "approval" && <Approval request={asks} />}
      </summary>
      {part.output && <pre>{part.output.replace(ITS_CHAT, "")}</pre>}
    </details>
  );
}

function MessageView({ message, inline, started, onOpenAgent }: { message: Message; inline: (part: ToolPart) => Request | undefined; started: Map<string, string>; onOpenAgent: (chatId: string) => void }): ReactElement {
  switch (message.role) {
    case "user":
      return <div className="bubble">{message.text}</div>;
    case "app": {
      // A line, opened for the rest: its reviewers' findings, or the user's own edit of spec.md (the spec as it reads now).
      const [headline = "", ...rest] = message.text.split("\n");
      const spec = message.about === "spec";
      return (
        <details className="app-message">
          <summary>
            <span className={clsx("who", spec && "file")}>{spec ? "spec.md" : "Review"}</span> {spec ? "You edited it" : headline.replace(/:$/, "")}
          </summary>
          <pre>{rest.join("\n").trim()}</pre>
        </details>
      );
    }
    case "agent":
      return (
        <div className="reply">
          {message.parts.map((part, i) =>
            part.type === "tool" ? (
              <ToolView key={i} part={part} asks={inline(part)} agent={started.get(part.id)} onOpenAgent={onOpenAgent} />
            ) : part.type === "text" ? (
              <Markdown key={i} text={part.text} />
            ) : (
              <details key={i} className="thinking">
                <summary>Thinking</summary>
                <p>{part.text}</p>
              </details>
            ),
          )}
          {message.error && <p className="error">{message.error}</p>}
        </div>
      );
  }
}

/** Questions an agent asks the user: an option each, or their own words. */
function Questions({ request }: { request: Extract<Request, { kind: "questions" }> }): ReactElement {
  const [answers, setAnswers] = useState<Record<string, string>>({});
  return (
    <div className="request questions">
      {request.questions.map(({ question, options }) => (
        <fieldset key={question}>
          <legend>{question}</legend>
          {options.map((o) => (
            <button key={o} type="button" className={clsx("chip", answers[question] === o && "on")} onClick={() => setAnswers({ ...answers, [question]: o })}>
              {o}
            </button>
          ))}
          <input placeholder="Or say" value={options.includes(answers[question] ?? "") ? "" : (answers[question] ?? "")} onChange={(e) => setAnswers({ ...answers, [question]: e.target.value })} />
        </fieldset>
      ))}
      <button type="button" className="button" onClick={() => answer(request.id, { kind: "skip" })}>
        Skip
      </button>
      <button type="button" className="button primary" onClick={() => answer(request.id, { kind: "questions", answers })}>
        Answer
      </button>
    </div>
  );
}

function Approval({ request }: { request: Extract<Request, { kind: "approval" }> }): ReactElement {
  // In a tool call's summary, a click mustn't also open or close it.
  const decide = (allow: boolean) => (e: MouseEvent) => {
    e.preventDefault();
    answer(request.id, { kind: "approval", allow });
  };
  return (
    <span className="request approval">
      <button type="button" className="button" onClick={decide(false)}>
        Deny
      </button>
      <button type="button" className="button primary" onClick={decide(true)}>
        Allow
      </button>
    </span>
  );
}

/** A request with no tool call of its own to show it on (Codex asking for more access, say). */
function RequestCard({ request }: { request: Request }): ReactElement {
  if (request.kind === "questions") return <Questions request={request} />;
  return (
    <div className="request-card">
      <b>{request.tool}</b> <code>{request.summary}</code>
      <Approval request={request} />
    </div>
  );
}

/**
 * A chat of a task's swarm, its manager's or an agent's: the conversation, every message as it was written, what waits on
 * the user, and the box to write to it. `top` is shown at the very top (the manager's: spec.md, as it is now).
 */
export function ChatView({ chatId, live, top, placeholder, onOpenAgent }: { chatId: string; live: Live; top: ReactNode; placeholder: string; onOpenAgent: (chatId: string) => void }): ReactElement {
  const chat = useChat(chatId);
  const messages = chat?.messages ?? [];
  const started = agentsStarted(messages);
  const replying = live.replying.includes(chatId);
  const requests = live.requests.filter((r) => r.chatId === chatId);
  const tools = messages.flatMap((m) => (m.role === "agent" ? m.parts : [])).filter((p): p is ToolPart => p.type === "tool");
  // An approval shows on its tool call; questions, on the ask_user call waiting on them.
  const inline = (part: ToolPart) => requests.find((r) => (r.kind === "approval" ? r.callId === part.id : part.dispatch && part.name === "ask_user" && part.state === "running"));
  const loose = requests.filter((r) => !tools.some((p) => inline(p) === r));
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  // Stays at the bottom as the chat grows, unless the user scrolled up.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <div className="chat">
      <div className="messages" ref={scroller} onScroll={(e) => (atBottom.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < NEAR_BOTTOM)}>
        <div className="messages-inner">
          {top}
          {messages.map((m) => (
            <MessageView key={m.id} message={m} inline={inline} started={started} onOpenAgent={onOpenAgent} />
          ))}
          {loose.map((r) => (
            <RequestCard key={r.id} request={r} />
          ))}
          {replying && !requests.length && <LoaderCircle size={LARGE} className="spin working" />}
        </div>
      </div>
      <Composer
        placeholder={placeholder}
        onSend={(text) => call("send", chatId, text)}
        onStop={replying ? () => void call("stop", chatId) : null}
        model={chat ? { value: chat.model, pick: (model) => void call("pickModel", { kind: "chat", chatId }, model) } : null}
      />
    </div>
  );
}

/** A box to write in: Enter sends, Shift+Enter is a new line. */
