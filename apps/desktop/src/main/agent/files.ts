import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { glob } from "tinyglobby";
import { z } from "zod";
import { clip } from "../tasks";
import { approve, inside, tool, type WorktreeContext } from "./context";

const exec = promisify(execFile);

/** Reading, searching and changing files in the worktree. */
export function fileTools(ctx: WorktreeContext) {
  return {
    read_file: tool({
      description: "Read a text file in the worktree. Returns numbered lines; use offset and limit for long files.",
      inputSchema: z.object({
        path: z.string().describe("Relative to the worktree"),
        offset: z.number().int().min(1).optional().describe("First line to read, from 1"),
        limit: z.number().int().min(1).max(2000).optional().describe("How many lines (default 1000)"),
      }),
      execute: async ({ path: file, offset = 1, limit = 1000 }) => {
        const lines = (await readFile(inside(ctx, file), "utf8")).split("\n");
        const shown = lines.slice(offset - 1, offset - 1 + limit).map((line, i) => `${String(offset + i).padStart(6)}\t${line}`);
        return { path: file, totalLines: lines.length, content: clip(shown.join("\n"), 60_000) };
      },
    }),

    write_file: tool({
      description: "Create a file in the worktree, or replace one's contents. The user is asked first.",
      inputSchema: z.object({ path: z.string().describe("Relative to the worktree"), content: z.string() }),
      execute: async ({ path: file, content }, { toolCallId }) => {
        const full = inside(ctx, file);
        await approve(ctx, toolCallId, "write_file", `Write ${file} (${content.split("\n").length} lines)`);
        await mkdir(path.dirname(full), { recursive: true });
        await writeFile(full, content);
        return { path: file, written: true };
      },
    }),

    edit_file: tool({
      description:
        "Replace text in a file in the worktree. old_string must appear exactly once (include enough context), unless replace_all is set. The user is asked first.",
      inputSchema: z.object({
        path: z.string().describe("Relative to the worktree"),
        old_string: z.string().min(1),
        new_string: z.string(),
        replace_all: z.boolean().optional(),
      }),
      execute: async ({ path: file, old_string, new_string, replace_all }, { toolCallId }) => {
        const full = inside(ctx, file);
        const text = await readFile(full, "utf8");
        const count = text.split(old_string).length - 1;
        if (count === 0) throw new Error(`old_string isn't in ${file}.`);
        if (count > 1 && !replace_all) throw new Error(`old_string appears ${count} times in ${file}; include more context or set replace_all.`);
        await approve(ctx, toolCallId, "edit_file", `Edit ${file}`);
        // A function replacement, so "$" in new_string is taken literally.
        await writeFile(full, replace_all ? text.split(old_string).join(new_string) : text.replace(old_string, () => new_string));
        return { path: file, replacements: replace_all ? count : 1 };
      },
    }),

    glob: tool({
      description: "Find files in the worktree by glob pattern, e.g. src/**/*.ts. Skips node_modules and .git.",
      inputSchema: z.object({ pattern: z.string() }),
      execute: async ({ pattern }) => {
        const files = (await glob(pattern, { cwd: ctx.cwd, dot: true, ignore: ["**/node_modules/**", "**/.git/**"] })).sort();
        return { count: files.length, files: files.slice(0, 500), truncated: files.length > 500 };
      },
    }),

    grep: tool({
      description:
        "Search file contents in the worktree with a regular expression (git grep: tracked and untracked files, not ignored ones). Returns path:line:text matches.",
      inputSchema: z.object({
        pattern: z.string().describe("An extended regular expression"),
        path: z.string().optional().describe("A file, folder or glob to search in"),
        ignore_case: z.boolean().optional(),
      }),
      execute: async ({ pattern, path: where, ignore_case }) => {
        const args = ["grep", "-n", "-I", "--untracked", "-E", ...(ignore_case ? ["-i"] : []), "-e", pattern, "--", ...(where ? [where] : [])];
        try {
          const { stdout } = await exec("git", args, { cwd: ctx.cwd, maxBuffer: 32 * 1024 * 1024 });
          const lines = stdout.split("\n").filter(Boolean);
          return { count: lines.length, matches: clip(lines.slice(0, 300).join("\n")), truncated: lines.length > 300 };
        } catch (err) {
          if ((err as { code?: number }).code === 1) return { count: 0, matches: "", truncated: false };
          throw new Error((err as { stderr?: string }).stderr?.trim() || String(err));
        }
      },
    }),
  };
}
