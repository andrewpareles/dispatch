// Packages the app with electron-builder (see electron-builder.yml) for the platform this runs on: node scripts/dist.mjs.
// - The Mac: signed with a Developer ID and notarized when CSC_LINK has the certificate and APPLE_ID,
//   APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID the notarization credentials, as in CI; else signed ad hoc, with no hardened
//   runtime (it's for notarizing, and ad hoc it'd keep node-pty from loading), which opens once macOS is told it may (Privacy
//   & Security, Open Anyway).
// - Windows: unsigned, so SmartScreen asks once (More info, Run anyway). node-pty's own builds for both chips go in as they
//   are: rebuilding it would compile it, for the other chip too.
// - Linux: for the chip of the machine this runs on, node-pty compiled for it as it installed (it brings no Linux builds).
import { execFileSync } from "node:child_process";
// Each chip's Claude Code, where electron-builder.yml takes the app's own from.
import "./claude-code.mjs";

const platform = { darwin: "--mac", win32: "--win", linux: "--linux" }[process.platform];
if (!platform) throw new Error(`Void isn't built for ${process.platform}.`);

// Unset, not empty: CI passes each secret it has, empty if none, and electron-builder takes an empty CSC_LINK for a file.
const env = { ...process.env };
for (const name of ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"]) if (!env[name]) delete env[name];
const signed = !!env.CSC_LINK;
const own = {
  "--mac": signed ? ["-c.mac.notarize=true"] : ["-c.mac.identity=-", "-c.mac.hardenedRuntime=false"],
  "--win": ["-c.npmRebuild=false"],
  "--linux": [],
}[platform];
const args = ["exec", "electron-builder", platform, "--publish", "never", ...own];
execFileSync("pnpm", args, {
  stdio: "inherit",
  env: { ...env, ...(!signed && { CSC_IDENTITY_AUTO_DISCOVERY: "false" }) },
  // pnpm is pnpm.cmd on Windows, which only a shell runs
  shell: process.platform === "win32",
});
