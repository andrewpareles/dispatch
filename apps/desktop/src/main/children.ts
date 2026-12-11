import { execFile, spawn, spawnSync, type ChildProcess, type ExecFileOptions, type SpawnOptions } from "node:child_process";
import path from "node:path";
import type { Writable } from "node:stream";

/**
 * Every process the app starts, so that none outlives it. A command and a terminal's shell each lead a process group of their
 * own, stopped with whatever they start; a short one (git, gh) is just itself. The app stops them all as it quits; killed
 * outright (SIGKILL, a crash), it can't, so the reaper (reaper.ts) does once its pipe from the app closes.
 * Windows has no process groups or signals: a process is stopped with its tree by taskkill, and nothing's started detached
 * (each would open a console window of its own).
 */
const windows = process.platform === "win32";
const children = new Map<number, { group: boolean; stop: NodeJS.Signals }>();
let reaper: Writable | null = null;

const tell = (line: string) => reaper?.writable && reaper.write(`${line}\n`);
const added = (pid: number, group: boolean, stop: NodeJS.Signals) => `+ ${pid} ${group ? "g" : "p"} ${stop}`;

/** Signals a process, and the group it leads (or just it, if that's gone); on Windows, stops it and its tree. */
export function signal(pid: number | undefined, group: boolean, sig: NodeJS.Signals = "SIGTERM"): void {
  if (pid === undefined) return;
  if (windows) {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
    return;
  }
  try {
    process.kill(group ? -pid : pid, sig);
  } catch {
    if (group) signal(pid, false, sig);
  }
}

/** First thing, before anything else is started. */
export function startReaper(): void {
  const child = spawn(process.execPath, [path.join(__dirname, "reaper.js")], {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.on("error", () => (reaper = null));
  child.stdin.on("error", () => {});
  child.unref();
  reaper = child.stdin;
  for (const [pid, { group, stop }] of children) tell(added(pid, group, stop));
}

/** A process the app's started, stopped with the app (by `stop`): the group it leads, if `group`. */
export function adopt(pid: number | undefined, group: boolean, stop: NodeJS.Signals = "SIGTERM"): void {
  if (pid === undefined) return;
  children.set(pid, { group, stop });
  tell(added(pid, group, stop));
}

export function release(pid: number | undefined): void {
  if (pid !== undefined && children.delete(pid)) tell(`- ${pid}`);
}

/** The reaper SIGKILLs any still there a moment after the app's gone. */
export function stopChildren(): void {
  for (const [pid, { group, stop }] of children) signal(pid, group, stop);
}

/** spawn, leading a process group of its own (on Windows, the tree it starts), adopted until it exits. */
export function spawnChild(file: string, args: readonly string[], options: SpawnOptions): ChildProcess {
  const child = spawn(file, args, { ...options, detached: !windows, windowsHide: true });
  adopt(child.pid, true);
  child.once("exit", () => release(child.pid));
  child.once("error", () => release(child.pid));
  return child;
}

/** A command that failed: its exit code (or the error's, as ENOENT), and what it printed. */
export class ExecError extends Error {
  constructor(
    message: string,
    readonly code: number | string | undefined,
    readonly stdout: string,
    readonly stderr: string,
  ) {
    super(message);
  }
}

/** execFile, promised, adopted until it exits. */
export function exec(file: string, args: readonly string[], options: ExecFileOptions = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, ...options, encoding: "utf8" }, (err, stdout, stderr) => {
      release(child.pid);
      if (err) reject(new ExecError(err.message, err.code ?? undefined, stdout, stderr));
      else resolve({ stdout, stderr });
    });
    adopt(child.pid, false);
  });
}
