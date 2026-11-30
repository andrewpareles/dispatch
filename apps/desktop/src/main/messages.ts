import type { FileUIPart } from "ai";
import { randomBytes, randomUUID } from "node:crypto";
import { chatText } from "../shared/spec";
import type { Message } from "../shared/types";

/** e.g. "Fix the login bug" -> "fix-the-login-bug-3f9a". */
export function branchName(text: string): string {
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5);
  const slug = words.join("-").slice(0, 40).replace(/-+$/, "");
  return `${slug || "worktree"}-${randomBytes(2).toString("hex")}`;
}

/**
 * The user's message as saved: with a header always, a question's ("[question] …") unless it has
 * one (a spec's item's, or a call on one); none with no words (files alone). With files, its parts
 * are as the AI SDK sends them: the files, then the text.
 */
export function userMessage(typed: string, files: FileUIPart[], createdAt: number): Message {
  const text = chatText(typed);
  const parts = files.length > 0 ? [...files, ...(text ? [{ type: "text" as const, text }] : [])] : undefined;
  return { id: randomUUID(), role: "user", text, parts, createdAt };
}
