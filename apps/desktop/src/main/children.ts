import { execFile, spawn, spawnSync, type ChildProcess, type ExecFileOptions, type SpawnOptions } from "node:child_process";
import path from "node:path";

/**
 * Windows has no process groups or signals: a process is stopped with whatever it's started, by taskkill (/T, its tree; /F,
 * now), and nothing's started detached (that'd open each its own console window) or with a window at all.
 */
const windows = process.platform === "win32";

/** Stops a process and every one it's started, on Windows. */
export function killTree(pid: number): void {
  try {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
  } catch {
    // gone already
  }
}

/**
 * Every process the app starts, so that none outlives it. A command (a tool's, a task's) and a
 * terminal's shell each lead a process group of their own, stopped with whatever they start; a
 * short one (git, gh) is just itself. The app stops them all as it quits, or is told to (SIGTERM,
 * SIGINT, SIGHUP); killed outright (SIGKILL, a crash), it can't, so the reaper does: a process of
 * its own, started with the app and told of each one as it starts and ends, which stops those
 * left once the app's gone, as its pipe from the app closes, however the app went.
 */

interface Child {
  pid: number;
  /** It leads a process group of its own, stopped with it. */
  group: boolean;
  /** What stops it: SIGTERM; a terminal's shell, SIGHUP, as its terminal going does (it ignores SIGTERM, and passes SIGHUP to its jobs). */
  stop: NodeJS.Signals;
}

const children = new Map<number, Child>();
let reaper: ChildProcess | null = null;

function tell(line: string): void {
  if (reaper?.stdin?.writable) reaper.stdin.write(`${line}\n`);
}

/** Starts the reaper (see above): first thing, before anything else is started. */
export function startReaper(): void {
  if (reaper) return;
  reaper = spawn(process.execPath, [path.join(__dirname, "reaper.js")], {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  reaper.on("error", () => (reaper = null));
  reaper.stdin?.on("error", () => {});
  reaper.unref();
  for (const child of children.values()) tell(`+ ${child.pid} ${child.group ? "g" : "p"} ${child.stop}`);
}

/** A process the app's started, to stop with the app (with `stop`): the group it leads, if `group`. */
export function adopt(pid: number | undefined, group: boolean, stop: NodeJS.Signals = "SIGTERM"): void {
  if (pid === undefined) return;
  children.set(pid, { pid, group, stop });
  tell(`+ ${pid} ${group ? "g" : "p"} ${stop}`);
}

/** One that's ended. */
export function release(pid: number | undefined): void {
  if (pid === undefined || !children.delete(pid)) return;
  tell(`- ${pid}`);
}

/** Signals a process, and the group it leads (or just it, if that's gone); on Windows, stops it and its tree. */
export function signal(pid: number | undefined, group: boolean, sig: NodeJS.Signals = "SIGTERM"): void {
  if (pid === undefined) return;
  if (windows) return killTree(pid);
  try {
    process.kill(group ? -pid : pid, sig);
  } catch {
    try {
      process.kill(pid, sig);
    } catch {
      // gone already
    }
  }
}

/** Stops every process the app's started; the reaper SIGKILLs any still there a moment after the app's gone. */
export function stopChildren(): void {
  for (const child of children.values()) signal(child.pid, child.group, child.stop);
}

/** spawn, leading a process group of its own (on Windows, the tree it starts), adopted until it exits. */
export function spawnChild(file: string, args: readonly string[], options: SpawnOptions): ChildProcess {
  const child = spawn(file, args, { ...options, detached: !windows, windowsHide: true });
  adopt(child.pid, true);
  child.once("exit", () => release(child.pid));
  child.once("error", () => release(child.pid));
  return child;
}

/** execFile, promised as util.promisify has it (its error has stdout and stderr too), adopted until it exits. */
export function exec(file: string, args: readonly string[], options: ExecFileOptions = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { windowsHide: true, ...options, encoding: "utf8" }, (err, stdout, stderr) => {
      release(child.pid);
      if (err) reject(Object.assign(err, { stdout, stderr }));
      else resolve({ stdout, stderr });
    });
    adopt(child.pid, false);
  });
}
