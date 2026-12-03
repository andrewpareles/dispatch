// Packages the Mac app with electron-builder (see electron-builder.yml): signed with a Developer ID and notarized when CSC_LINK
// has the certificate and APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID the notarization credentials, as in CI; else
// signed ad hoc, with no hardened runtime (it's for notarizing, and ad hoc it'd keep node-pty from loading), which opens once macOS
// is told it may (Privacy & Security, Open Anyway).
import { execFileSync } from "node:child_process";

// Unset, not empty: CI passes each secret it has, empty if none, and electron-builder takes an empty CSC_LINK for a file.
const env = { ...process.env };
for (const name of ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID"]) if (!env[name]) delete env[name];
const signed = !!env.CSC_LINK;
const args = ["exec", "electron-builder", "--mac", "--publish", "never", ...(signed ? ["-c.mac.notarize=true"] : ["-c.mac.identity=-", "-c.mac.hardenedRuntime=false"])];
execFileSync("pnpm", args, { stdio: "inherit", env: { ...env, ...(!signed && { CSC_IDENTITY_AUTO_DISCOVERY: "false" }) } });
