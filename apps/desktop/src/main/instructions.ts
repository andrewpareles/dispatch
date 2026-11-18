import { readFile } from "node:fs/promises";
import path from "node:path";
import type { Instructions } from "../shared/types";

/** Where a repository keeps instructions for coding agents: AGENTS.md (read by most of them), and Claude Code's CLAUDE.md. */
const FILES = ["AGENTS.md", "CLAUDE.md", path.join(".claude", "CLAUDE.md")];
const MAX = 40_000;

/** The worktree's instruction files that have something in them, in that order. */
export async function instructionsIn(worktree: string): Promise<Instructions[]> {
  const found = await Promise.all(
    FILES.map(async (file) => {
      const content = await readFile(path.join(worktree, file), "utf8").then((text) => text.trim(), () => "");
      return content ? { path: file, content: content.length > MAX ? `${content.slice(0, MAX)}\n…` : content } : null;
    }),
  );
  return found.filter((f) => f !== null);
}

/** The instructions as the system prompt carries them. */
export function instructionsPrompt(files: Instructions[]): string | null {
  if (files.length === 0) return null;
  return [
    `The project's instructions for agents, from its ${files.map((f) => f.path).join(" and ")}; follow them:`,
    ...files.map((f) => `<file path="${f.path}">\n${f.content}\n</file>`),
  ].join("\n\n");
}
