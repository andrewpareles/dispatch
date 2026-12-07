import os from "node:os";
import path from "node:path";
import { signal, spawnChild } from "./children";
import { firstOf, onPath } from "./which";

const windows = process.platform === "win32";

/**
 * The user's shell, which the terminal runs: their login shell on the Mac and Linux (zsh on the Mac, bash on Linux, if none's
 * set); on Windows, PowerShell (7, if it's there, else Windows PowerShell).
 */
export const userShell = windows
  ? onPath("pwsh", process.env.PATH) ?? "powershell.exe"
  : process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : os.userInfo().shell || "/bin/bash");

/** Git for Windows' bash, where its installer puts it (or beside the git on PATH): null if it's not there. */
function gitBash(): string | null {
  const env = process.env;
  const git = onPath("git", env.PATH);
  return firstOf([
    git && path.join(path.dirname(git), "..", "bin", "bash.exe"),
    env.ProgramW6432 && path.join(env.ProgramW6432, "Git", "bin", "bash.exe"),
    env.ProgramFiles && path.join(env.ProgramFiles, "Git", "bin", "bash.exe"),
    env["ProgramFiles(x86)"] && path.join(env["ProgramFiles(x86)"], "Git", "bin", "bash.exe"),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe"),
  ]);
}

/**
 * What runs a command line, the agent's (it writes bash) and the tasks': the user's shell, with -c; on Windows, Git for
 * Windows' bash (git's there, and it's bash), else PowerShell.
 */
const commandShell: { file: string; args: (command: string) => string[]; name: string } = (() => {
  if (!windows) return { file: userShell, args: (command) => ["-c", command], name: path.basename(userShell) };
  const bash = gitBash();
  if (bash) return { file: bash, args: (command) => ["-c", command], name: "bash (Git for Windows)" };
  return { file: "powershell.exe", args: (command) => ["-NoProfile", "-NonInteractive", "-Command", command], name: "PowerShell" };
})();

/** The program and arguments that run `command`, by the command shell (above). */
export function commandLine(command: string): [string, string[]] {
  return [commandShell.file, commandShell.args(command)];
}

/** The command shell's name, for the agent: what its commands are run by. */
export const commandShellName = commandShell.name;

/** What `file` prints, run in a session of its own (spawnChild's): no terminal of the app's for it to take. */
function sessionOutput(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawnChild(file, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (data: string) => {
      if (out.length < 8 * 1024 * 1024) out += data;
    });
    const late = setTimeout(() => signal(child.pid, true), timeout);
    child.once("error", (err) => {
      clearTimeout(late);
      reject(err);
    });
    child.once("close", (code) => {
      clearTimeout(late);
      if (code === 0) resolve(out);
      else reject(new Error(`${path.basename(file)} exited with ${code}`));
    });
  });
}

let cached: Promise<Record<string, string>> | null = null;

/**
 * The environment a terminal would have. Apps opened from the Dock (or a desktop's launcher) don't get the PATH and other
 * variables the shell profile sets up (Homebrew, nvm, …), so ask the shell once: as a session of its own, without the
 * terminal the app may have been started from, which an interactive shell would otherwise take (and stop the app). On
 * Windows, apps get the user's whole environment as it is.
 */
export function shellEnv(): Promise<Record<string, string>> {
  cached ??= (async () => {
    const base = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
    if (windows) return base;
    try {
      const marker = "__DISPATCH_ENV__";
      const stdout = await sessionOutput(userShell, ["-ilc", `printf '${marker}'; env -0`], 10_000);
      const env: Record<string, string> = {};
      for (const entry of stdout.slice(stdout.indexOf(marker) + marker.length).split("\0")) {
        const eq = entry.indexOf("=");
        if (eq > 0) env[entry.slice(0, eq)] = entry.slice(eq + 1);
      }
      return { ...base, ...env };
    } catch {
      return base;
    }
  })();
  return cached;
}
