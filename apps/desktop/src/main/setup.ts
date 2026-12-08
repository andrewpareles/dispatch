import { ipcMain, nativeTheme } from "electron";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { SetupState } from "../shared/types";
import { account, currentAccount, type CodeKind } from "./account";
import { setPrivacyMode, setUsageAsked, track, usageAsked } from "./analytics";
import { readJson, writeJson } from "./store";

/** What the first run kept before there were accounts: the email given on the Welcome screen, and when. */
interface Setup {
  email: string;
  at: number;
}

/** An email, as far as it can be told without sending one: something, an @, a name with a dot in it. */
export const isEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

/** Whether the app was used before it asked for an email: projects added (projects.json is written for the first), or chats. */
export async function usedBefore(dir: string): Promise<boolean> {
  const projects = await stat(path.join(dir, "projects.json")).then(
    () => true,
    () => false,
  );
  if (projects) return true;
  const threads = await readdir(path.join(dir, "threads")).catch(() => [] as string[]);
  return threads.some((name) => name.endsWith(".json"));
}

/** The email given on the Welcome screen before there were accounts, if one was. */
async function emailGiven(dir: string): Promise<string | null> {
  const saved = await readJson<Partial<Setup>>(path.join(dir, "setup.json")).catch(() => null);
  return typeof saved?.email === "string" && isEmail(saved.email) ? saved.email : null;
}

/** Whether this is the first run: no email given on the Welcome screen yet, and the app not used before it asked for one. */
export async function firstRun(dir: string): Promise<boolean> {
  return (await emailGiven(dir)) === null && !(await usedBefore(dir));
}

/** Whether the app was set up before there were accounts: used, or its Welcome screen's email given. */
export const setUpBefore = async (dir: string): Promise<boolean> => !(await firstRun(dir));

const email = (value: unknown): string => {
  const typed = typeof value === "string" ? value.trim() : "";
  if (!isEmail(typed)) throw new Error("That isn’t an email address.");
  return typed;
};
const password = (value: unknown): string => {
  if (typeof value !== "string" || !value) throw new Error("Type a password.");
  return value;
};
const codeKind = (value: unknown): CodeKind => {
  if (value !== "signup" && value !== "recovery") throw new Error("No such code.");
  return value;
};

/**
 * Getting started (welcome/Welcome.tsx): until the app's signed in to a Dispatch account and its usage-data step is answered
 * on this computer, the window shows it instead of the app (its GitHub step too, if need be), in the dark theme whatever the
 * one chosen, which comes back once it's done. Call it after the saved theme's applied (registerAppearance) and the account's
 * registered, before the window opens, so the window starts out dark.
 */
export async function registerSetup(dir: string): Promise<void> {
  const suggestedEmail = await emailGiven(dir);
  // Step 3, AI connections (plugins/ConnectStep.tsx, where the app has it): done once on this computer.
  const progress = path.join(dir, "getting-started.json");
  let connectionsDone = (await readJson<{ connections?: unknown }>(progress).catch(() => null))?.connections === true;
  // The checks' seeded data (used before) counts as having answered it too, so they open on the app, as they did.
  const checks = process.argv.includes("--mock-ai") && !process.env.DISPATCH_SUPABASE_URL && (await setUpBefore(dir));
  const theme = nativeTheme.themeSource;
  let dark = false;
  const state = async (): Promise<SetupState> => {
    const signedIn = await currentAccount();
    const asked = usageAsked() || checks;
    const needed = !signedIn || !asked;
    if (needed !== dark) nativeTheme.themeSource = needed ? "dark" : theme;
    dark = needed;
    return { email: signedIn?.email ?? null, connectionsDone, usageAsked: asked, needed, suggestedEmail };
  };
  await state();

  ipcMain.handle("setup:get", () => state());
  ipcMain.handle("account:sign-in", async (_event, address: unknown, typed: unknown) => {
    const result = await account.signIn(email(address), password(typed));
    return { confirm: result === "unconfirmed", state: await state() };
  });
  ipcMain.handle("account:sign-up", (_event, address: unknown, typed: unknown) => account.signUp(email(address), password(typed)));
  ipcMain.handle("account:verify", async (_event, address: unknown, code: unknown, kind: unknown) => {
    const digits = typeof code === "string" ? code.replace(/\s+/g, "") : "";
    if (!/^\d{6,10}$/.test(digits)) throw new Error("That isn’t the code.");
    await account.verify(email(address), digits, codeKind(kind));
    return state();
  });
  ipcMain.handle("account:resend", (_event, address: unknown, kind: unknown) => account.resend(email(address), codeKind(kind)));
  ipcMain.handle("account:forgot", (_event, address: unknown) => account.forgot(email(address)));
  ipcMain.handle("account:new-password", async (_event, typed: unknown) => {
    await account.newPassword(password(typed));
    return state();
  });
  // Signed in with Google: what's left of getting started; null, cancelled.
  ipcMain.handle("account:google", async () => ((await account.google()) ? state() : null));
  ipcMain.handle("account:cancel-google", () => account.cancelGoogle());
  ipcMain.handle("account:sign-out", async () => {
    await account.signOut();
    return state();
  });
  ipcMain.handle("setup:connections", async () => {
    connectionsDone = true;
    await writeJson(progress, { connections: true });
    return state();
  });
  // The last step: whether to share usage data (Privacy mode off), the same as Settings' Privacy mode; getting started's done.
  ipcMain.handle("setup:usage", async (_event, share: unknown) => {
    if (typeof share !== "boolean") throw new Error("Share usage data, or not.");
    const first = !usageAsked();
    await setPrivacyMode(!share);
    await setUsageAsked();
    if (first) track("welcome_completed");
    return state();
  });
}
