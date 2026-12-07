import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal as Screen } from "@xterm/headless";
import { BrowserWindow, ipcMain } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawn, type IPty } from "node-pty";
import { adopt, release } from "./children";
import { shellEnv, userShell } from "./shellEnv";

interface Session {
  pty: IPty;
  /** A headless copy of what the terminal shows, for reading it and for redrawing it in a new view. */
  screen: Screen;
  serializer: SerializeAddon;
  lastOutput: number;
  /** Counts output chunks, so a new view can tell which ones its snapshot already has. */
  seq: number;
  /** Resolves once the shell has shown its first prompt (output started, then paused). */
  ready: Promise<void>;
}

/** One shell per worktree, started on first use and kept running while the app is open. */
const sessions = new Map<string, Promise<Session>>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function broadcast(channel: string, ...args: unknown[]): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(channel, ...args);
}

/**
 * Runs a shell's callback from node-pty, where an exception isn't caught but aborts the app (its
 * callbacks come from a thread of its own): this one's is logged instead.
 */
const guarded =
  <A extends unknown[]>(callback: (...args: A) => void) =>
  (...args: A) => {
    try {
      callback(...args);
    } catch (err) {
      console.error(err);
    }
  };

function session(cwd: string): Promise<Session> {
  let started = sessions.get(cwd);
  if (!started) {
    started = (async () => {
      // a login shell, as a terminal app starts (PowerShell has no such thing)
      const shell = spawn(userShell, process.platform === "win32" ? [] : ["-l"], {
        name: "xterm-256color",
        cols: 100,
        rows: 30,
        cwd,
        env: { ...(await shellEnv()), TERM_PROGRAM: "EfficientWorktrees" },
      });
      const screen = new Screen({ cols: 100, rows: 30, scrollback: 5000, allowProposedApi: true });
      const serializer = new SerializeAddon();
      screen.loadAddon(serializer);
      const s: Session = { pty: shell, screen, serializer, lastOutput: Date.now(), seq: 0, ready: Promise.resolve() };
      s.ready = (async () => {
        const start = Date.now();
        while (Date.now() - start < 8000 && (s.seq === 0 || Date.now() - s.lastOutput < 500)) await sleep(100);
      })();
      shell.onData(
        guarded((data: string) => {
          s.lastOutput = Date.now();
          s.seq++;
          screen.write(data);
          broadcast("terminal:data", cwd, data, s.seq);
        }),
      );
      // A session's leader, its process group stopped with the app, as its terminal going would: by a hangup.
      adopt(shell.pid, true, "SIGHUP");
      shell.onExit(
        guarded(() => {
          release(shell.pid);
          sessions.delete(cwd);
          screen.dispose();
          broadcast("terminal:exit", cwd);
        }),
      );
      return s;
    })();
    sessions.set(cwd, started);
    started.catch(() => sessions.delete(cwd));
  }
  return started;
}

/** Everything written to the screen so far has been parsed. */
const flushed = (s: Session) => new Promise<void>((resolve) => s.screen.write("", resolve));

/**
 * What the terminal shows, with its scrollback, to draw in a newly opened view, and the last
 * output chunk that includes (later ones arrive as `terminal:data`).
 */
export async function openTerminal(cwd: string): Promise<{ screen: string; seq: number }> {
  const s = await session(cwd);
  let seq: number;
  do {
    seq = s.seq;
    await flushed(s);
  } while (seq !== s.seq);
  return { screen: s.serializer.serialize(), seq };
}

/** The last `lines` lines of the terminal, as plain text. */
export async function readTerminal(cwd: string, lines = 60): Promise<string> {
  const s = await session(cwd);
  await flushed(s);
  const buffer = s.screen.buffer.active;
  const last = buffer.baseY + buffer.cursorY;
  const out: string[] = [];
  for (let i = Math.max(0, last - lines + 1); i <= last; i++) out.push(buffer.getLine(i)?.translateToString(true) ?? "");
  return out.join("\n").trimEnd();
}

/** Types `command` and Return, as if the user had, once the shell is ready for it. */
async function type(cwd: string, command: string): Promise<Session> {
  const s = await session(cwd);
  await s.ready;
  s.pty.write(`${command}\r`);
  return s;
}

/**
 * Runs `command` in the terminal; returns the screen once its output pauses for a second
 * (up to 10 s), which is when most commands are done. Slower ones can be checked with readTerminal.
 */
export async function runInTerminal(cwd: string, command: string): Promise<string> {
  const before = (await session(cwd)).seq;
  const s = await type(cwd, command);
  const start = Date.now();
  while (Date.now() - start < 10_000 && (s.seq === before || Date.now() - s.lastOutput < 1000)) await sleep(100);
  return readTerminal(cwd, 40);
}

/**
 * Ends every terminal's shell, by a hangup, and waits for each to be gone (a second at most): node-pty's last call, its
 * shell's exit, comes while the app can take it. Come as the app closes, it would abort it.
 */
export async function closeTerminals(): Promise<void> {
  const shells = await Promise.all([...sessions.values()].map((s) => s.catch(() => null)));
  await Promise.all(
    shells.map(
      (s) =>
        s &&
        new Promise<void>((resolve) => {
          const late = setTimeout(resolve, 1000);
          s.pty.onExit(() => {
            clearTimeout(late);
            resolve();
          });
          hangUp(s.pty);
        }),
    ),
  );
}

/** For the smoke test (main.ts): the user's shell starts in a terminal of its own (node-pty, native) and says something. */
export async function smokeShell(cwd: string): Promise<void> {
  const pty = spawn(userShell, process.platform === "win32" ? [] : ["-l"], { name: "xterm-256color", cols: 80, rows: 24, cwd, env: await shellEnv() });
  const said = await new Promise<boolean>((resolve) => {
    const late = setTimeout(() => resolve(false), 20_000);
    pty.onData(() => {
      clearTimeout(late);
      resolve(true);
    });
    pty.onExit(() => {
      clearTimeout(late);
      resolve(false);
    });
  });
  hangUp(pty);
  if (!said) throw new Error(`the terminal's shell (${userShell}) said nothing`);
}

/** Ends a shell as its terminal going would: a hangup (on Windows, which has no signals, it's just ended). */
function hangUp(pty: Session["pty"]): void {
  if (process.platform === "win32") pty.kill();
  else pty.kill("SIGHUP");
}

/** Ends a worktree's shell, by a hangup, as its folder goes: archived (moved away) or deleted. */
export function closeTerminal(cwd: string): void {
  void sessions.get(cwd)?.then(
    (s) => hangUp(s.pty),
    () => undefined,
  );
}

function folder(value: unknown): string {
  if (typeof value !== "string" || !path.isAbsolute(value) || !existsSync(value)) throw new Error("No such folder.");
  return value;
}

export function registerTerminalIpc(): void {
  ipcMain.handle("terminal:open", (_event, cwd: unknown) => openTerminal(folder(cwd)));
  ipcMain.handle("terminal:run", async (_event, cwd: unknown, command: unknown) => {
    if (typeof command !== "string" || !command.trim()) throw new Error("No command.");
    await type(folder(cwd), command);
  });
  ipcMain.on("terminal:input", (_event, cwd: unknown, data: unknown) => {
    if (typeof data === "string") void session(folder(cwd)).then((s) => s.pty.write(data));
  });
  ipcMain.on("terminal:resize", (_event, cwd: unknown, cols: unknown, rows: unknown) => {
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || (cols as number) < 2 || (rows as number) < 2) return;
    void sessions.get(String(cwd))?.then((s) => {
      s.pty.resize(cols as number, rows as number);
      s.screen.resize(cols as number, rows as number);
    });
  });
}
