import type { Tool } from "ai";
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { glob } from "tinyglobby";
import { z } from "zod";
import { clip } from "../tasks";
import { approve, inside, tool, type NativeTools, type WorktreeContext } from "./context";
import { isRepository } from "../git";

const exec = promisify(execFile);

/** Files the model reads as they are, not as text: images and PDFs, up to these sizes (what the providers take). */
const AS_FILE: Record<string, { mediaType: string; max: number }> = {
  ".png": { mediaType: "image/png", max: 5 * 1024 * 1024 },
  ".jpg": { mediaType: "image/jpeg", max: 5 * 1024 * 1024 },
  ".jpeg": { mediaType: "image/jpeg", max: 5 * 1024 * 1024 },
  ".gif": { mediaType: "image/gif", max: 5 * 1024 * 1024 },
  ".webp": { mediaType: "image/webp", max: 5 * 1024 * 1024 },
  ".pdf": { mediaType: "application/pdf", max: 20 * 1024 * 1024 },
};

/** What a tool's result is to the model (the AI SDK's ToolResultOutput). */
type ModelOutput = Awaited<ReturnType<NonNullable<Tool["toModelOutput"]>>>;

/** A file that goes to the model as itself: an image or a PDF, in base64, from the worktree (a path) or the web (a URL). */
export interface FileOutput {
  path?: string;
  url?: string;
  mediaType: string;
  data: string;
}

/** An image or PDF in the worktree, read as itself; null for any other file. */
async function readAsFile(full: string, file: string): Promise<FileOutput | null> {
  const kind = AS_FILE[path.extname(full).toLowerCase()];
  if (!kind) return null;
  const { size } = await stat(full);
  if (size > kind.max) throw new Error(`${file} is ${Math.round(size / 1024 / 1024)} MB, too big to read (at most ${kind.max / 1024 / 1024} MB).`);
  return { path: file, mediaType: kind.mediaType, data: (await readFile(full)).toString("base64") };
}

const isFile = (output: unknown): output is FileOutput =>
  !!output && typeof output === "object" && typeof (output as FileOutput).data === "string" && typeof (output as FileOutput).mediaType === "string";

/** What a tool's result is to the model: an image or a PDF as itself, anything else as text or JSON. */
export function asModelOutput({ output }: { output: unknown }): ModelOutput {
  if (isFile(output)) {
    return {
      type: "content",
      value: [
        { type: "text", text: `${output.path ?? output.url} (${output.mediaType})` },
        { type: "file", data: { type: "data", data: output.data }, mediaType: output.mediaType },
      ],
    };
  }
  return typeof output === "string" ? { type: "text", value: output } : { type: "json", value: (output ?? null) as never };
}

/** Lines `from` to `to` (from 1; -1 or none: to the end), numbered as `cat -n` does. */
function numbered(text: string, from = 1, to = -1): string {
  const lines = text.split("\n");
  const last = to === -1 ? lines.length : Math.min(to, lines.length);
  return clip(
    lines
      .slice(from - 1, last)
      .map((line, i) => `${String(from + i).padStart(6)}\t${line}`)
      .join("\n"),
    60_000,
  );
}

/** A folder's files and folders, two levels deep, without hidden ones or node_modules. */
async function listFolder(full: string, depth = 2, prefix = ""): Promise<string[]> {
  const entries = (await readdir(full, { withFileTypes: true }))
    .filter((e) => !e.name.startsWith(".") && e.name !== "node_modules")
    .sort((a, b) => a.name.localeCompare(b.name));
  const lines: string[] = [];
  for (const entry of entries.slice(0, 300)) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) {
      lines.push(`${name}/`);
      if (depth > 1) lines.push(...(await listFolder(path.join(full, entry.name), depth - 1, `${name}/`)));
    } else lines.push(name);
  }
  return lines;
}

/**
 * Reading, searching and changing files in the worktree. A Claude model reads and changes them with
 * Anthropic's text editor tool, which it's trained on; other models with read_file, write_file and
 * edit_file. Both read images and PDFs as they are.
 */
export function fileTools(ctx: WorktreeContext, native: NativeTools) {
  return { ...(native.textEditor ? textEditorTool(ctx, native.textEditor) : editTools(ctx)), ...searchTools(ctx) };
}

/** Anthropic's text editor: view (a file, with numbered lines, or a folder), create, str_replace and insert. */
function textEditorTool(ctx: WorktreeContext, define: NonNullable<NativeTools["textEditor"]>) {
  return {
    str_replace_based_edit_tool: define({
      maxCharacters: 60_000,
      toModelOutput: asModelOutput,
      execute: async (input, { toolCallId }) => {
        const file = input.path;
        const full = inside(ctx, file);
        switch (input.command) {
          case "view": {
            if ((await stat(full)).isDirectory()) return (await listFolder(full)).join("\n") || "(empty)";
            const asFile = await readAsFile(full, file);
            if (asFile) return asFile;
            const [from = 1, to = -1] = input.view_range ?? [];
            return numbered(await readFile(full, "utf8"), from, to);
          }
          case "create": {
            const text = input.file_text ?? "";
            await approve(ctx, toolCallId, "str_replace_based_edit_tool", `Write ${file} (${text.split("\n").length} lines)`);
            await mkdir(path.dirname(full), { recursive: true });
            await writeFile(full, text);
            return `File created successfully at: ${file}`;
          }
          case "str_replace": {
            const old = input.old_str ?? "";
            const text = await readFile(full, "utf8");
            const count = old ? text.split(old).length - 1 : 0;
            if (count === 0) throw new Error(`No match found for replacement in ${file}. Check the text, whitespace included, and try again.`);
            if (count > 1) throw new Error(`Found ${count} matches for replacement text in ${file}. Give more context to make a unique match.`);
            await approve(ctx, toolCallId, "str_replace_based_edit_tool", `Edit ${file}`);
            // A function replacement, so "$" in new_str is taken literally.
            await writeFile(full, text.replace(old, () => input.new_str ?? ""));
            return "Successfully replaced text at exactly one location.";
          }
          case "insert": {
            const lines = (await readFile(full, "utf8")).split("\n");
            const at = input.insert_line ?? 0;
            if (at < 0 || at > lines.length) throw new Error(`Line ${at} is outside ${file} (0 to ${lines.length}).`);
            const added = input.insert_text ?? input.new_str ?? "";
            await approve(ctx, toolCallId, "str_replace_based_edit_tool", `Edit ${file}`);
            lines.splice(at, 0, ...added.split("\n"));
            await writeFile(full, lines.join("\n"));
            return `Text inserted at line ${at}.`;
          }
        }
      },
    }),
  };
}

/** read_file, write_file and edit_file, for models without Anthropic's text editor. */
function editTools(ctx: WorktreeContext) {
  return {
    read_file: tool({
      description:
        "Read a file in the worktree: a text file as numbered lines (use offset and limit for long files); an image (PNG, JPEG, GIF, WebP) or a PDF as itself, so you can see it.",
      inputSchema: z.object({
        path: z.string().describe("Relative to the worktree"),
        offset: z.number().int().min(1).optional().describe("First line to read, from 1"),
        limit: z.number().int().min(1).max(2000).optional().describe("How many lines (default 1000)"),
      }),
      execute: async ({ path: file, offset = 1, limit = 1000 }): Promise<FileOutput | { path: string; totalLines: number; content: string }> => {
        const full = inside(ctx, file);
        const asFile = await readAsFile(full, file);
        if (asFile) return asFile;
        const text = await readFile(full, "utf8");
        return { path: file, totalLines: text.split("\n").length, content: numbered(text, offset, offset + limit - 1) };
      },
      toModelOutput: asModelOutput,
    }),

    write_file: tool({
      description: "Create a file in the worktree, or replace all of one's contents (to change part of one, use edit_file). The user is asked first.",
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

  };
}

/** Finding files and searching their contents. */
function searchTools(ctx: WorktreeContext) {
  return {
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
        "Search file contents in the worktree with a regular expression (git grep: tracked and untracked files, not ignored ones; in a folder that isn't a repository, all but node_modules). Returns path:line:text matches.",
      inputSchema: z.object({
        pattern: z.string().describe("An extended regular expression"),
        path: z.string().optional().describe("A file, folder or glob to search in"),
        ignore_case: z.boolean().optional(),
      }),
      execute: async ({ pattern, path: where, ignore_case }) => {
        // In a plain folder, which git doesn't know, its files as they are, but node_modules.
        const plain = !(await isRepository(ctx.cwd));
        const scope = plain ? ["--no-index"] : ["--untracked"];
        const args = ["grep", "-n", "-I", ...scope, "-E", ...(ignore_case ? ["-i"] : []), "-e", pattern, "--", ...(where ? [where] : plain ? ["."] : []), ...(plain ? [":(exclude,glob)**/node_modules/**"] : [])];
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
