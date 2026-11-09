import { open, readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { Suggestion } from "../shared/types";
import { mainWorktreePath } from "./git";

/** A folder some coding agent was used in, and when (0 if unknown). */
interface Candidate {
  path: string;
  usedAt: number;
}

const MAX_SUGGESTIONS = 15;

/**
 * Git repositories the user has worked in with Claude Code, Codex or OpenCode, most
 * recently used first, skipping `exclude` (repos that are already projects).
 */
export async function suggestProjects(exclude: Iterable<string>): Promise<Suggestion[]> {
  const home = homedir();
  const sources = await Promise.all(
    [claudeCode(home), codex(home), openCode(home)].map((source) =>
      source.catch((err) => {
        // OpenCode's database is locked for a moment while it writes; it's read again next time.
        if (!/database is locked/.test(String(err))) console.error("project suggestions:", err);
        return [] as Candidate[];
      }),
    ),
  );

  const lastUsed = new Map<string, number>();
  for (const { path: dir, usedAt } of sources.flat()) {
    if (typeof dir === "string" && path.isAbsolute(dir)) lastUsed.set(dir, Math.max(lastUsed.get(dir) ?? 0, usedAt));
  }

  // Collapse subfolders and worktrees into their repository's main worktree.
  const skip = new Set(exclude);
  const repos = new Map<string, number>();
  await forEachLimit([...lastUsed], 8, async ([dir, usedAt]) => {
    if (!(await isDirectory(dir))) return;
    const root = await mainWorktreePath(dir).catch(() => null);
    if (root && !skip.has(root)) repos.set(root, Math.max(repos.get(root) ?? 0, usedAt));
  });

  const roots = [...repos]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_SUGGESTIONS)
    .map(([root]) => root);
  // Folder names, plus where they live when two share a name.
  return roots.map((root) => {
    const name = path.basename(root);
    const clash = roots.some((other) => other !== root && path.basename(other) === name);
    return { path: root, label: clash ? `${name} (${path.dirname(root).replace(home, "~")})` : name };
  });
}

/**
 * ~/.claude.json lists every folder Claude Code has opened. Each folder's sessions live in
 * ~/.claude/projects/<path with non-alphanumerics replaced by "-">, whose mtime is the last use.
 */
async function claudeCode(home: string): Promise<Candidate[]> {
  const config = await readJson<{ projects?: Record<string, unknown> }>(path.join(home, ".claude.json"));
  return Promise.all(
    Object.keys(config?.projects ?? {}).map(async (dir) => ({
      path: dir,
      usedAt: await mtime(path.join(home, ".claude", "projects", dir.replace(/[^a-zA-Z0-9]/g, "-"))),
    })),
  );
}

/**
 * Codex: trusted folders in ~/.codex/config.toml (`[projects."<path>"]`), and session logs in
 * ~/.codex/sessions/YYYY/MM/DD/*.jsonl, whose first line records the working directory.
 */
async function codex(home: string): Promise<Candidate[]> {
  const found: Candidate[] = [];
  const config = await readFile(path.join(home, ".codex", "config.toml"), "utf8").catch(() => "");
  for (const m of config.matchAll(/^\[projects\.(?:"((?:[^"\\]|\\.)*)"|'([^']*)')\]/gm)) {
    found.push({ path: m[1] !== undefined ? JSON.parse(`"${m[1]}"`) : m[2], usedAt: 0 });
  }

  const sessions = path.join(home, ".codex", "sessions");
  const files: string[] = [];
  for (const year of await list(sessions)) {
    for (const month of await list(path.join(sessions, year))) {
      for (const day of await list(path.join(sessions, year, month))) {
        for (const file of await list(path.join(sessions, year, month, day))) {
          if (file.endsWith(".jsonl")) files.push(path.join(sessions, year, month, day, file));
        }
      }
    }
  }
  // Newest sessions are enough to know which repos are in use.
  for (const file of files.sort().reverse().slice(0, 200)) {
    try {
      const cwd = JSON.parse(await firstLine(file))?.payload?.cwd;
      if (typeof cwd === "string") found.push({ path: cwd, usedAt: await mtime(file) });
    } catch {
      // not a session log we understand
    }
  }
  return found;
}

/** OpenCode keeps its projects in a SQLite database in the XDG data dir. */
async function openCode(home: string): Promise<Candidate[]> {
  const file = path.join(process.env.XDG_DATA_HOME ?? path.join(home, ".local", "share"), "opencode", "opencode.db");
  if (!(await isFile(file))) return [];
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const rows = db.prepare("SELECT worktree, time_updated FROM project").all() as {
      worktree: string;
      time_updated: number;
    }[];
    return rows.map((row) => ({ path: row.worktree, usedAt: Number(row.time_updated) || 0 }));
  } finally {
    db.close();
  }
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T;
  } catch {
    return null;
  }
}

/** The first line of a file, reading at most `limit` bytes (Codex's first line can be long). */
async function firstLine(file: string, limit = 512 * 1024): Promise<string> {
  const handle = await open(file, "r");
  try {
    const buffer = Buffer.alloc(limit);
    const { bytesRead } = await handle.read(buffer, 0, limit, 0);
    const text = buffer.subarray(0, bytesRead).toString("utf8");
    const end = text.indexOf("\n");
    return end < 0 ? text : text.slice(0, end);
  } finally {
    await handle.close();
  }
}

const list = (dir: string) => readdir(dir).catch(() => [] as string[]);
const mtime = (file: string) => stat(file).then((s) => s.mtimeMs, () => 0);
const isDirectory = (dir: string) => stat(dir).then((s) => s.isDirectory(), () => false);
const isFile = (file: string) => stat(file).then((s) => s.isFile(), () => false);

async function forEachLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
