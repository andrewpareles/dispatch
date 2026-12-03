// Packages the Mac app with electron-builder (see electron-builder.yml): signed with a Developer ID and notarized when CSC_LINK
// has the certificate and APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID the notarization credentials, as in CI; else
// signed ad hoc, with no hardened runtime (it's for notarizing, and ad hoc it'd keep node-pty from loading), which opens once macOS
// is told it may (Privacy & Security, Open Anyway).
import { execFileSync } from "node:child_process";

const signed = !!process.env.CSC_LINK;
const args = ["exec", "electron-builder", "--mac", "--publish", "never", ...(signed ? ["-c.mac.notarize=true"] : ["-c.mac.identity=-", "-c.mac.hardenedRuntime=false"])];
execFileSync("pnpm", args, { stdio: "inherit", env: { ...process.env, ...(!signed && { CSC_IDENTITY_AUTO_DISCOVERY: "false" }) } });
