import { messageOf } from "../../shared/model";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { exec } from "../children";
import { type Agent, type AgentTurn } from "./types";

/**
 * An agent for tests (--mock-ai), which works as the real ones do: its own tools, and Dispatch's
 * over MCP. Each line of its prompt is a step: `/write <file> <text>` writes a file, `/bash
 * <command>` runs one (asking first, as Settings says), `/tool <name> <json>` calls one of
 * Dispatch's tools; any other line it says back. It ends saying "Done.". As a reviewer, it judges by the app's own rule:
 * what its instructions quote must be in the changes.
 */
export const mock: Agent = {
  id: "mock",
  name: "Mock",
  find: () => Promise.resolve({ path: "mock", how: "Built in, for tests" }),
  models: () => Promise.resolve([{ id: "mock", label: "Mock" }, { id: "mock-2", label: "Mock 2" }]),
  run: async (_found, turn) => {
    if (!turn.session) turn.emit({ type: "session", id: randomUUID() });
    // A reviewer (read-only) given the changes to review gives its verdict; else each line is a step.
    const [, changes] = /````diff\n([\s\S]*?)\n````/.exec(turn.prompt) ?? [];
    if (turn.kind === "chat" && turn.readOnly && changes !== undefined) await review(turn, changes);
    else for (const line of turn.prompt.split("\n").filter((l) => l.trim())) await step(turn, line.trim());
    turn.emit({ type: "text", delta: "Done.\n" });
  },
};

/** A second agent like it, so tests can switch a chat to another agent's model. */
export const mockB: Agent = { ...mock, id: "mock-b", name: "Mock B", models: () => Promise.resolve([{ id: "b", label: "B" }]) };

/** The phrases a text quotes ("dark mode", `--force`). */
const quoted = (text: string) => [...new Set([...text.matchAll(/["“`]([^"”`\n]{2,60})["”`]/g)].map((m) => m[1] ?? ""))];

/** Its verdict on `changes` by the app's own rule (what its instructions quote must be in them), given with finish_review. */
async function review(turn: AgentTurn, changes: string): Promise<void> {
  const [, mine = ""] = /Your instructions[^\n]*:\n([\s\S]*)$/.exec(turn.instructions) ?? [];
  const missing = quoted(mine).filter((p) => !changes.toLowerCase().includes(p.toLowerCase()));
  const verdict = missing.length
    ? { verdict: "fail", summary: `Rules: the changes don't have “${missing.join("”, “")}”.`, critique: `The changes should include "${missing.join('", "')}", and don't.` }
    : { verdict: "pass", summary: "Rules: nothing missing.", critique: "" };
  await act(turn, { kind: "tool", first: "finish_review", rest: JSON.stringify(verdict) });
}

async function step(turn: AgentTurn, line: string): Promise<void> {
  const [, kind = "", first = "", rest = ""] = /^\/(write|bash|tool) (\S+)\s*([\s\S]*)$/.exec(line) ?? [];
  if (kind === "write" || kind === "bash" || kind === "tool") return act(turn, { kind, first, rest });
  turn.emit({ type: "text", delta: `Mock got: ${line}\n` });
}

async function act(turn: AgentTurn, step: { kind: "write" | "bash" | "tool"; first: string; rest: string }): Promise<void> {
  const id = randomUUID();
  const input: unknown = step.kind === "tool" ? JSON.parse(step.rest || "{}") : step.kind === "write" ? { file_path: step.first } : { command: `${step.first} ${step.rest}`.trim() };
  const name = { write: "Write", bash: "Bash", tool: step.first }[step.kind];
  turn.emit({ type: "tool-start", id, name, server: step.kind === "tool" ? "dispatch" : null, input });
  turn.emit({ type: "tool-end", id, ...(await outcome(turn, { ...step, id, input })) });
}

async function outcome(turn: AgentTurn, step: { kind: "write" | "bash" | "tool"; id: string; first: string; rest: string; input: unknown }): Promise<{ output: string; error: boolean }> {
  switch (step.kind) {
    case "write":
      if (turn.kind === "chat" && turn.readOnly) return { output: "This only reads.", error: true };
      await writeFile(path.join(turn.cwd, step.first), step.rest);
      return { output: `Wrote ${step.first}.`, error: false };
    case "bash": {
      const command = `${step.first} ${step.rest}`.trim();
      if (turn.kind === "chat" && turn.readOnly) return { output: "This only reads.", error: true };
      if (!(await turn.approve({ id: step.id, tool: "Run command", summary: command }))) return { output: "The user declined.", error: true };
      return { output: await exec({ file: "sh", args: ["-c", command], cwd: turn.cwd }).then((done) => done.stdout, messageOf), error: false };
    }
    case "tool":
      return callTool(turn, { name: step.first, input: step.input });
  }
}

const Answer = z.object({ result: z.object({ content: z.array(z.object({ text: z.string() })), isError: z.boolean().optional() }) });

/** Calls one of Dispatch's tools as an agent does: over MCP. */
async function callTool(turn: AgentTurn, call: { name: string; input: unknown }): Promise<{ output: string; error: boolean }> {
  if (turn.kind === "job") return { output: "No tools in a job.", error: true };
  const res = await fetch(turn.mcp.url, {
    method: "POST",
    headers: { ...turn.mcp.headers, "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: call.name, arguments: call.input } }),
    signal: turn.signal,
  });
  const { result } = Answer.parse(await res.json());
  return { output: result.content.map((c) => c.text).join("\n"), error: result.isError === true };
}
