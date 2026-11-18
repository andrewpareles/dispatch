import { spawn, type ChildProcess } from "node:child_process";
import { shellEnv, userShell } from "./shellEnv";

/** Keeps the start and end of long output, which is where errors and summaries are. */
export function clip(text: string, max = 30_000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 3);
  return `${text.slice(0, head)}\n… ${text.length - max} characters cut …\n${text.slice(text.length - (max - head))}`;
}

interface Process {
  child: ChildProcess;
  output: string;
  exitCode: number | null;
  done: Promise<void>;
}

/**
 * Runs `command` in the user's shell in its own process group, so stopping it stops its children
 * too. `env` is added to the shell's environment.
 */
async function startProcess(command: string, cwd: string, env: Record<string, string>): Promise<Process> {
  const child = spawn(userShell, ["-c", command], { cwd, env: { ...(await shellEnv()), ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const proc: Process = { child, output: "", exitCode: null, done: Promise.resolve() };
  const append = (data: Buffer) => {
    proc.output = (proc.output + data.toString()).slice(-500_000);
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  proc.done = new Promise((resolve) => {
    child.on("error", (err) => {
      proc.output += `${err.message}\n`;
      proc.exitCode ??= 127;
      resolve();
    });
    child.on("close", (code, signal) => {
      proc.exitCode = code ?? (signal ? 128 : 1);
      resolve();
    });
  });
  return proc;
}

function kill(proc: Process): void {
  if (proc.exitCode !== null || proc.child.pid === undefined) return;
  try {
    process.kill(-proc.child.pid, "SIGTERM");
  } catch {
    proc.child.kill("SIGTERM");
  }
}

/** Runs a command to completion (or until it times out or is aborted). */
export async function run(
  command: string,
  cwd: string,
  timeoutMs: number,
  signal: AbortSignal,
  env: Record<string, string> = {},
): Promise<{ exitCode: number | null; output: string; timedOut: boolean }> {
  const proc = await startProcess(command, cwd, env);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    kill(proc);
  }, timeoutMs);
  const abort = () => kill(proc);
  signal.addEventListener("abort", abort, { once: true });
  await proc.done;
  clearTimeout(timer);
  signal.removeEventListener("abort", abort);
  return { exitCode: proc.exitCode, output: clip(proc.output), timedOut };
}

interface Task extends Process {
  id: string;
  threadId: string;
  command: string;
}

const tasks = new Map<string, Task>();
let taskCount = 0;

/** Starts a command that keeps running after the tool returns, e.g. a dev server or a long test run. */
export async function startTask(command: string, cwd: string, threadId: string, env: Record<string, string> = {}): Promise<string> {
  const id = `task-${++taskCount}`;
  // The same object, not a copy: its output and exit code keep updating.
  tasks.set(id, Object.assign(await startProcess(command, cwd, env), { id, threadId, command }));
  return id;
}

export function taskStatus(task: Task) {
  return { id: task.id, command: task.command, running: task.exitCode === null, exitCode: task.exitCode, output: clip(task.output) };
}

/** The task's output so far; waits up to `waitMs` for it to finish first. */
export async function taskOutput(id: string, threadId: string, waitMs: number) {
  const task = tasks.get(id);
  if (!task || task.threadId !== threadId) throw new Error(`There's no task ${id} in this chat.`);
  if (waitMs > 0) await Promise.race([task.done, new Promise((resolve) => setTimeout(resolve, waitMs))]);
  return taskStatus(task);
}

export function stopTask(id: string, threadId: string) {
  const task = tasks.get(id);
  if (!task || task.threadId !== threadId) throw new Error(`There's no task ${id} in this chat.`);
  kill(task);
  return taskStatus(task);
}

export function stopAllTasks(): void {
  for (const task of tasks.values()) kill(task);
}
