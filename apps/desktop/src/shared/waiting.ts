import type { UserRequest } from "./types";

const ALLOW: Record<string, string> = {
  bash: "Allow a command",
  run_in_terminal: "Allow a command",
  write_file: "Allow a file change",
  edit_file: "Allow a file change",
  str_replace_based_edit_tool: "Allow a file change",
};

/** A tool call waiting for the user, in a few words: for the sidebar and notifications. */
export function requestLabel(request: Pick<UserRequest, "kind"> & Partial<{ tool: string; name: string; questions: unknown[] }>): string {
  if (request.kind === "approval") return ALLOW[request.tool ?? ""] ?? "Allow a tool";
  if (request.kind === "env") return `Enter ${request.name}`;
  return request.questions?.length === 1 ? "Answer a question" : "Answer questions";
}
