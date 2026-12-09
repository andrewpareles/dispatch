import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";

/**
 * Every process the app starts leads a process group of its own, stopped whole when it's aborted,
 * runs out of time, or the app quits. (After a crash, the agents' servers end as their pipes close.)
 */
const groups = new Set<number>();

/** A command that failed: what it printed, and its exit code (null if it never ran, or was stopped). */
export class ExecError extends Error {
  constructor(
    message: string,
    readonly ran: { stdout: string; stderr: string; code: number | null },
  ) {
    super(message);
  }
}

/** Signals the process group `pid` leads, or, if it leads none, the process. */
export function signal(pid: number, sig: NodeJS.Signals): boolean {
  try {
    process.kill(-pid, sig);
    return true;
  } catch {
    return kill(pid, sig);
  }
}

function kill(pid: number, sig: NodeJS.Signals): boolean {
  try {
    process.kill(pid, sig);
    return true;
  } catch {
    return false;
  }
}

/** Stops every process group the app started, as it quits. */
export function stopChildren(): void {
  for (const pid of groups) signal(pid, "SIGTERM");
}

/** spawn, leading a process group of its own until it exits. */
export function spawnChild(file: string, options: SpawnOptions & { args: readonly string[] }): ChildProcess {
  const child = spawn(file, options.args, { ...options, detached: true });
  const pid = child.pid;
  if (pid !== undefined) {
    groups.add(pid);
    child.once("exit", () => groups.delete(pid));
  }
  return child;
}

export interface Run {
  file: string;
  args: readonly string[];
  cwd?: string | undefined;
  env?: NodeJS.ProcessEnv | undefined;
  /** What it reads on its stdin. */
  input?: string | undefined;
  timeout?: number | undefined;
  signal?: AbortSignal | undefined;
}

/** Runs a command to its end: what it printed; rejects with an ExecError if it fails, times out or is stopped. */
export function exec(run: Run): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawnChild(run.file, { args: run.args, cwd: run.cwd, env: run.env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (data: string) => (stdout += data));
    child.stderr?.setEncoding("utf8").on("data", (data: string) => (stderr += data));
    const stop = () => child.pid !== undefined && signal(child.pid, "SIGKILL");
    const timer = run.timeout ? setTimeout(stop, run.timeout) : undefined;
    run.signal?.addEventListener("abort", stop, { once: true });
    child.once("error", (error) => reject(new ExecError(error.message, { stdout, stderr, code: null })));
    child.once("close", (code: number | null, sig: NodeJS.Signals | null) => {
      clearTimeout(timer);
      run.signal?.removeEventListener("abort", stop);
      if (code === 0) return resolve({ stdout, stderr });
      reject(new ExecError(stderr.trim() || `${run.file} ${sig ? `was stopped (${sig})` : `exited with code ${String(code)}`}.`, { stdout, stderr, code }));
    });
    child.stdin?.on("error", () => undefined);
    child.stdin?.end(run.input ?? "");
  });
}
