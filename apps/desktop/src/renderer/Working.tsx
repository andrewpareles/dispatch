import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { useEffect, useState } from "react";
import type { UserRequest } from "../shared/types";
import { describeCall, PlanSteps, TODO_TOOLS, type Part } from "./ToolCall";
import { VoidBraille } from "./ui/VoidBraille";

/** How long it's been, as a stopwatch says it: 14s, 11m 14s, 1h 2m. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** Now, to the second, while `on`. */
function useSecond(on: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

const running = (part: Part) => part.state === "input-streaming" || part.state === "input-available";

/**
 * Under a spec, while its agent works (docs/design.md, Working): the plan it keeps for this reply, if it has one, not to be
 * opened or closed; then the Braille cube, small, what it's doing (the tool it's running, as its line would say it, "Editing
 * cart.ts"; waiting on the user, if that's what's holding it; else thinking) and how long the reply's been going; and under
 * that, how many subagents are working: its own (in the background or not) and a task's branches' agents, which go on
 * showing once the reply's over.
 */
export function Working({ replying, reply, since, requests, agents }: { replying: boolean; reply?: UIMessage; since?: number; requests: UserRequest[]; agents: number }) {
  const now = useSecond(replying && since !== undefined);
  const calls = (replying && reply?.parts.filter((part): part is Part => isToolUIPart(part))) || [];
  const going = calls.filter(running);
  const subagents = agents + going.filter((call) => getToolName(call) === "agent" && !(call.input as { run_in_background?: unknown } | undefined)?.run_in_background).length;
  const plan = [...calls].reverse().find((call) => TODO_TOOLS.has(getToolName(call)) && call.state !== "output-error") ?? null;
  if (!replying && subagents === 0) return null;
  const count = subagents === 1 ? "1 subagent running" : `${subagents} subagents running`;
  const doing = going.some((call) => requests.some((r) => r.id === call.toolCallId))
    ? "Waiting on you"
    : going.length > 0
      ? describeCall(going.at(-1)!)[1]
      : "Thinking";
  return (
    <div className="working">
      {plan && <PlanSteps part={plan} />}
      <p className="working-line">
        <VoidBraille small />
        <span className="working-what">{replying ? doing : count}</span>
        {replying && since !== undefined && <span className="working-time">{elapsed(now - since)}</span>}
      </p>
      {replying && subagents > 0 && <p className="working-agents">{count}</p>}
    </div>
  );
}
