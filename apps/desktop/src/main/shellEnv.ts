import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** The user's login shell. */
export const userShell = process.env.SHELL || "/bin/zsh";

let cached: Promise<Record<string, string>> | null = null;

/**
 * The environment a terminal would have. Apps opened from the Dock don't get the PATH and
 * other variables the shell profile sets up (Homebrew, nvm, …), so ask the shell once.
 */
export function shellEnv(): Promise<Record<string, string>> {
  cached ??= (async () => {
    const base = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
    try {
      const marker = "__EFFICIENT_WORKTREES_ENV__";
      const { stdout } = await exec(userShell, ["-ilc", `printf '${marker}'; env -0`], {
        timeout: 10_000,
        maxBuffer: 8 * 1024 * 1024,
      });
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
