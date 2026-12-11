import { isToolUIPart, type FileUIPart } from "ai";
import type { AgentKind, AgentThread, Message } from "../shared/types";
import { textDataUrl } from "./attachments";
import { describeCall } from "./ToolCall";

const AGENTS: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", cursor: "Cursor", copilot: "Copilot" };

/**
 * Another agent's chat as a Markdown file, to go on with in a chat here: its messages under who sent them, with a line for each
 * tool call (not their results); paths in the worktree, relative to it.
 */
export function chatFile(thread: AgentThread, messages: Message[]): FileUIPart {
  const agent = AGENTS[thread.agent];
  const blocks = [`# ${thread.title}`, `A chat with ${agent} in \`${thread.worktreePath}\`.`];
  for (const m of messages) {
    if (m.summary || m.role === "user") {
      blocks.push(m.summary ? "## Summary of the chat before this" : "## User", m.text.trim());
      continue;
    }
    blocks.push(`## ${agent}`);
    let calls: string[] = [];
    const end = () => {
      if (calls.length > 0) blocks.push(calls.join("\n"));
      calls = [];
    };
    for (const part of m.parts ?? [{ type: "text", text: m.text }]) {
      if (isToolUIPart(part)) {
        const line = describeCall(part, true)[1].replaceAll(`${thread.worktreePath}/`, "").replace(/\s+/g, " ").trim();
        calls.push(`- ${line.length > 300 ? `${line.slice(0, 300)}…` : line}${part.state === "output-error" ? " (failed)" : ""}`);
      } else if (part.type === "text" && part.text.trim()) {
        end();
        blocks.push(part.text.trim());
      }
    }
    end();
  }
  const filename = `${thread.title.replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80) || "Chat"}.md`;
  return { type: "file", mediaType: "text/markdown", filename, url: textDataUrl(`${blocks.join("\n\n")}\n`, "text/markdown") };
}
