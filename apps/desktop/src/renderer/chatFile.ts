import { isToolUIPart, type FileUIPart } from "ai";
import type { AgentKind, AgentThread, Message } from "../shared/types";
import { describeCall } from "./ToolCall";

const AGENTS: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", cursor: "Cursor", copilot: "Copilot" };

/** Another agent's chat as a Markdown file, to go on with it in a chat here. */
export function chatFile(thread: AgentThread, messages: Message[]): Promise<FileUIPart> {
  const filename = `${thread.title.replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80) || "Chat"}.md`;
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ type: "file", mediaType: "text/markdown", filename, url: String(reader.result) });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([chatMarkdown(thread, messages)], { type: "text/markdown" }));
  });
}

/** Its messages under who sent them, with a line for each tool call (not their results); paths in the worktree, relative to it. */
function chatMarkdown(thread: AgentThread, messages: Message[]): string {
  const agent = AGENTS[thread.agent];
  const inWorktree = `${thread.worktreePath}/`;
  const blocks = [`# ${thread.title}`, `A chat with ${agent} in \`${thread.worktreePath}\`.`];
  for (const m of messages) {
    if (m.summary) blocks.push("## Summary of the chat before this", m.text.trim());
    else if (m.role === "user") blocks.push("## User", m.text.trim());
    else {
      blocks.push(`## ${agent}`);
      let calls: string[] = [];
      for (const part of m.parts ?? [{ type: "text", text: m.text }]) {
        if (isToolUIPart(part)) {
          const line = describeCall(part)[1].replaceAll(inWorktree, "").replace(/\s+/g, " ").trim();
          calls.push(`- ${line.length > 300 ? `${line.slice(0, 300)}…` : line}${part.state === "output-error" ? " (failed)" : ""}`);
        } else if (part.type === "text" && part.text.trim()) {
          if (calls.length > 0) blocks.push(calls.join("\n"));
          calls = [];
          blocks.push(part.text.trim());
        }
      }
      if (calls.length > 0) blocks.push(calls.join("\n"));
    }
  }
  return `${blocks.join("\n\n")}\n`;
}
