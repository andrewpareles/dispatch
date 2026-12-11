import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";
import { exec, signal, spawnChild } from "../children";
import { parseAs } from "../json";

/**
 * An agent's server (Codex's app-server, Antigravity's ACP server): its own process group, spoken
 * to in JSON-RPC on its stdin and stdout, a message a line. One per turn, stopped once it's done,
 * with all it started.
 */

const Incoming = z.object({
  id: z.union([z.number(), z.string()]).nullish(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});
type Incoming = z.infer<typeof Incoming>;

/** A JSON value: what's sent. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** A message of the server's: a notification, or a request to answer. */
export interface Said {
  method: string;
  params: unknown;
}

/** An error a request of the server's is answered with. */
export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

const NOT_HANDLED = -32601;
const KILL_AFTER_MS = 2000;
const STDERR_KEPT = 4000;
const STDERR_LINES = 3;
const PS_TIMEOUT_MS = 5000;

export class RpcProcess {
  private readonly child: ChildProcess;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();
  private stderr = "";
  private stopping: Promise<void> | null = null;
  readonly exited: Promise<void>;
  /** Why it stopped, once it has. */
  failure: Error | null = null;
  onNotification: (said: Said) => void = () => undefined;
  /** Answers its requests: what's returned is the result; an RpcError thrown, the error. */
  onRequest: (said: Said) => Promise<Json> = (said) => Promise.reject(new RpcError(`Dispatch doesn't handle ${said.method}.`, NOT_HANDLED));

  constructor(readonly start: { name: string; file: string; args: string[]; cwd: string; env: Record<string, string> }) {
    this.child = spawnChild(start.file, start.args, { cwd: start.cwd, env: start.env, stdio: ["pipe", "pipe", "pipe"] });
    this.exited = new Promise((resolve) => {
      this.child.once("error", (error) => {
        this.fail(new Error(`Couldn't start ${start.name} (${start.file}): ${error.message}`));
        resolve();
      });
      this.child.once("exit", (code, sig) => {
        const said = this.stderr.trim().split("\n").slice(-STDERR_LINES).join("\n").replace(/\x1b\[[0-9;]*m/g, "");
        this.fail(new Error(`${start.name} stopped unexpectedly (${sig ?? `exit code ${String(code)}`})${said ? `: ${said}` : "."}`));
        resolve();
      });
    });
    this.child.stdin?.on("error", () => undefined);
    this.child.stderr?.setEncoding("utf8");
    this.child.stderr?.on("data", (data: string) => (this.stderr = (this.stderr + data).slice(-STDERR_KEPT)));
    if (this.child.stdout) createInterface({ input: this.child.stdout }).on("line", (line) => void this.receive(line));
  }

  private fail(error: Error): void {
    this.failure ??= error;
    for (const waiting of this.pending.values()) waiting.reject(this.failure);
    this.pending.clear();
  }

  private send(message: Record<string, Json | undefined>): void {
    if (this.child.stdin?.writable) this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private async receive(line: string): Promise<void> {
    const message = parseAs(line, Incoming);
    if (message?.method === undefined) {
      if (message) this.settle(message);
      return;
    }
    const said = { method: message.method, params: message.params };
    const id = message.id;
    if (id === undefined || id === null) {
      this.onNotification(said);
      return;
    }
    try {
      this.send({ id, result: await this.onRequest(said) });
    } catch (error) {
      this.send({ id, error: { code: error instanceof RpcError ? error.code : NOT_HANDLED, message: error instanceof Error ? error.message : String(error) } });
    }
  }

  /** A response to one of ours. */
  private settle(message: Incoming): void {
    const waiting = typeof message.id === "number" ? this.pending.get(message.id) : undefined;
    if (!waiting || typeof message.id !== "number") return;
    this.pending.delete(message.id);
    if (message.error) waiting.reject(new RpcError(message.error.message, message.error.code));
    else waiting.resolve(message.result);
  }

  /** Asks the server: its answer, as `schema` has it. */
  async request<T>(call: { method: string; params: Json; schema: z.ZodType<T> }): Promise<T> {
    if (this.failure) throw this.failure;
    const id = this.nextId++;
    const answer = await new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ id, method: call.method, params: call.params });
    });
    return call.schema.parse(answer);
  }

  notify(said: { method: string; params: Json }): void {
    this.send(said);
  }

  /** Stops it and what it started, its commands too (each in a session of its own): SIGTERM, then SIGKILL to what's left. */
  stop(): Promise<void> {
    this.stopping ??= this.kill();
    return this.stopping;
  }

  private async kill(): Promise<void> {
    const pid = this.child.pid;
    if (pid === undefined) return;
    const all = [pid, ...(await descendants(pid))];
    this.child.stdin?.end();
    for (const each of all) signal(each, false, "SIGTERM");
    setTimeout(() => {
      for (const each of all) signal(each, false, "SIGKILL");
    }, KILL_AFTER_MS).unref();
    await this.exited;
  }
}

/** The processes a process started, and theirs. */
async function descendants(pid: number): Promise<number[]> {
  const table = await exec("ps", ["-A", "-o", "pid=,ppid="], { timeout: PS_TIMEOUT_MS }).then(
    (done) => done.stdout,
    () => "",
  );
  const children = new Map<number, number[]>();
  for (const [child = 0, parent = 0] of table.split("\n").map((line) => line.trim().split(/\s+/).map(Number))) {
    if (child && parent) children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const found: number[] = [];
  const queue = [pid];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const below = children.get(next) ?? [];
    found.push(...below);
    queue.push(...below);
  }
  return found;
}

/** The first of `files` that's a program. */
export function findProgram(files: string[]): string | null {
  return files.find((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true && isExecutable(file)) ?? null;
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The folders in `dir` (versions), newest first; none if it isn't there. */
export function newestFirst(dir: string): string[] {
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  return names.sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((name) => path.join(dir, name));
}

/** `promise`, or a rejection after `ms`. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Timed out.")), ms).unref())]);
}
