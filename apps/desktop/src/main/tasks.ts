import type { ChildProcess } from "node:child_process";
import { signal, spawnChild } from "./children";
import { commandLine, shellEnv } from "./shellEnv";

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
 * Runs `command` in the user's shell (on Windows, Git for Windows' bash, or PowerShell: see shellEnv's commandLine) in its own
 * process group, so stopping it stops its children too. `env` is added to the shell's environment.
 */
async function startProcess(command: string, cwd: string, env: Record<string, string>): Promise<Process> {
  const [file, args] = commandLine(command);
  const child = spawnChild(file, args, { cwd, env: { ...(await shellEnv()), ...env }, stdio: ["ignore", "pipe", "pipe"] });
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
  if (proc.exitCode === null) signal(proc.child.pid, true);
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

/**
 * What works on for a chat after the tool that started it returns, as Claude Code has it: a command
 * (a dev server, a long test run), or a subagent; each a task its agent follows with task_output
 * and stops with task_stop, alike. They end with their chat (deleted), and with the app.
 */
interface Task {
  id: string;
  threadId: string;
  kind: "command" | "subagent";
  /** The command; or what the subagent's doing, in a few words. */
  title: string;
  /** What it's printed; a subagent's report (or what it's said so far). */
  output: string;
  /** null while it works; a command's exit code; a subagent's 0 once it's done, or 1, failed or stopped. */
  exitCode: number | null;
  done: Promise<void>;
  stop: () => void;
}

const tasks = new Map<string, Task>();
let taskCount = 0;

/** Told when a subagent starts or stops working: the app's state has them. */
let changed = () => {};
export function onTasksChange(listener: () => void): void {
  changed = listener;
}

/** Starts a command that keeps running after the tool returns, e.g. a dev server or a long test run. */
export async function startTask(command: string, cwd: string, threadId: string, env: Record<string, string> = {}): Promise<string> {
  const id = `task-${++taskCount}`;
  const proc = await startProcess(command, cwd, env);
  // The same object, not a copy: its output and exit code keep updating.
  tasks.set(id, Object.assign(proc, { id, threadId, kind: "command" as const, title: command, stop: () => kill(proc) }));
  return id;
}

/**
 * Starts a subagent that keeps working after the tool returns: `work` gets the signal that stops it
 * and hears what it says as it goes, and gives its report.
 */
export function startSubagentTask(title: string, threadId: string, work: (signal: AbortSignal, said: (text: string) => void) => Promise<string>): string {
  const id = `task-${++taskCount}`;
  const controller = new AbortController();
  const task: Task = { id, threadId, kind: "subagent", title, output: "", exitCode: null, done: Promise.resolve(), stop: () => controller.abort() };
  task.done = work(controller.signal, (text) => (task.output = text)).then(
    (report) => {
      task.output = report;
      task.exitCode = 0;
    },
    (err: unknown) => {
      task.output = controller.signal.aborted ? `${task.output}\n[Stopped.]`.trim() : `${task.output}\n[Failed: ${err instanceof Error ? err.message : String(err)}]`.trim();
      task.exitCode = 1;
    },
  ).finally(() => changed());
  tasks.set(id, task);
  changed();
  return id;
}

export function taskStatus(task: Task) {
  const running = task.exitCode === null;
  return task.kind === "command"
    ? { id: task.id, command: task.title, running, exitCode: task.exitCode, output: clip(task.output) }
    : { id: task.id, subagent: task.title, running, ...(!running && task.exitCode !== 0 && { failed: true }), report: clip(task.output) };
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
  task.stop();
  return taskStatus(task);
}

/** A chat's tasks, stopped: it's gone. */
export function stopTasksOf(threadId: string): void {
  for (const task of tasks.values()) if (task.threadId === threadId && task.exitCode === null) task.stop();
}

export function stopAllTasks(): void {
  for (const task of tasks.values()) if (task.exitCode === null) task.stop();
}

/** Subagents working in the background, by chat. */
export function runningSubagents(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of tasks.values()) if (task.kind === "subagent" && task.exitCode === null) counts[task.threadId] = (counts[task.threadId] ?? 0) + 1;
  return counts;
}
