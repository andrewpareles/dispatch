import { execFile } from "node:child_process";
import { readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { glob } from "tinyglobby";
import type { FileContents, FoundFile } from "../shared/types";

const exec = promisify(execFile);
/** The most files a worktree's explorer lists. */
const MAX_LISTED = 50_000;

/** The most of a file its tab shows. */
const MAX_SHOWN = 5 * 1024 * 1024;

/**
 * Which of the paths a reply mentions are files: relative to the worktree, absolute, or from the
 * home folder (~/). By each path as written, the file's absolute path and its path in the worktree.
 */
export async function findFiles(worktree: string, written: string[]): Promise<Record<string, FoundFile>> {
  const found: Record<string, FoundFile> = {};
  await Promise.all(
    written.slice(0, 200).map(async (file) => {
      const full = file.startsWith("~/") ? path.join(homedir(), file.slice(2)) : path.resolve(worktree, file);
      if (!(await stat(full).catch(() => null))?.isFile()) return;
      const relative = path.relative(worktree, full);
      found[file] = { path: full, relative: relative.startsWith("..") || path.isAbsolute(relative) ? full : relative };
    }),
  );
  return found;
}

/** A file's text for its tab, unless it's binary or too big to show. */
export async function fileContents(file: string): Promise<FileContents> {
  const { size } = await stat(file);
  if (size > MAX_SHOWN) return { kind: "too-big", size };
  const bytes = await readFile(file);
  // As git tells binary files: a zero byte early on.
  if (bytes.subarray(0, 8000).includes(0)) return { kind: "binary" };
  return { kind: "text", text: bytes.toString("utf8") };
}

/**
 * A worktree's files for its explorer, relative to it: what git has, and new ones it doesn't
 * ignore (so not node_modules or build output); not ones deleted since. A plain folder's, which
 * git doesn't know: all of them but node_modules'.
 */
export async function listFiles(worktree: string): Promise<string[]> {
  const git = async (...args: string[]) =>
    (await exec("git", ["ls-files", "-z", ...args], { cwd: worktree, maxBuffer: 256 * 1024 * 1024 })).stdout.split("\0").filter(Boolean);
  const listed = await Promise.all([git("--cached", "--others", "--exclude-standard"), git("--deleted")]).catch(() => null);
  if (!listed) return (await glob("**/*", { cwd: worktree, dot: true, ignore: ["**/node_modules/**", "**/.git/**"] })).sort().slice(0, MAX_LISTED);
  const [files, deleted] = listed;
  const gone = new Set(deleted);
  return [...new Set(files)].filter((f) => !gone.has(f)).slice(0, MAX_LISTED);
}

/** Saves a file edited in its tab; only one that's there, as a file. */
export async function saveFile(file: string, text: string): Promise<void> {
  if (!(await stat(file).catch(() => null))?.isFile()) throw new Error(`${file} isn't there any more.`);
  await writeFile(file, text);
}
