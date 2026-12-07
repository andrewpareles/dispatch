/**
 * The reaper (see children.ts): run as node by the app as it starts, in a process group of its own,
 * and told on stdin, a line each, the processes the app starts ("+ <pid> g SIGTERM": one leading a
 * group, stopped with it, and the signal that stops it; "+ <pid> p SIGTERM", one alone) and those
 * that end ("- <pid>"). Once its stdin closes, as the app's gone however it went, it stops those
 * left: with their signal, and a moment later, SIGKILL.
 */
import { spawnSync } from "node:child_process";

const live = new Map<number, { group: boolean; stop: NodeJS.Signals }>();
let pending = "";

function kill(pid: number, group: boolean, sig: NodeJS.Signals): void {
  // Windows has no groups or signals: the process and its tree, stopped now
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
    } catch {
      // gone already
    }
    return;
  }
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

process.stdin.setEncoding("utf8");
process.stdin.on("data", (data: string) => {
  pending += data;
  for (let at = pending.indexOf("\n"); at >= 0; at = pending.indexOf("\n")) {
    const [op, pid, kind, stop] = pending.slice(0, at).split(" ");
    pending = pending.slice(at + 1);
    if (op === "+") live.set(Number(pid), { group: kind === "g", stop: (stop || "SIGTERM") as NodeJS.Signals });
    else if (op === "-") live.delete(Number(pid));
  }
});

let reaping = false;
function reap(): void {
  if (reaping) return;
  reaping = true;
  for (const [pid, { group, stop }] of live) kill(pid, group, stop);
  setTimeout(() => {
    for (const [pid, { group }] of live) kill(pid, group, "SIGKILL");
    process.exit(0);
  }, 1500);
}
process.stdin.on("end", reap);
process.stdin.on("close", reap);
process.stdin.on("error", reap);
// What ends the app may reach it too (its terminal's hangup, a Ctrl-C to its group): it waits for its stdin to close.
for (const sig of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(sig, () => {});
