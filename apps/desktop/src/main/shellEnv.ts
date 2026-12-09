import { exec } from "./children";

const MARKER = "__DISPATCH_ENV__";
const TIMEOUT_MS = 10_000;

let cached: Promise<Record<string, string>> | null = null;

/**
 * The environment a terminal would have: an app opened from the Dock doesn't get the PATH and the
 * like the shell's profile sets up (Homebrew, nvm), so the login shell's asked, once.
 */
export function shellEnv(): Promise<Record<string, string>> {
  cached ??= load();
  return cached;
}

async function load(): Promise<Record<string, string>> {
  const base = Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined));
  const printed = await exec({ file: process.env.SHELL ?? "/bin/zsh", args: ["-ilc", `printf '${MARKER}'; env -0`], timeout: TIMEOUT_MS }).then(
    (done) => done.stdout,
    () => "",
  );
  const entries = printed
    .slice(printed.indexOf(MARKER) + MARKER.length)
    .split("\0")
    .map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)] as const)
    .filter(([name]) => name);
  return { ...base, ...Object.fromEntries(printed.includes(MARKER) ? entries : []) };
}
