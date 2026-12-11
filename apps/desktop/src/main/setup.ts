import { nativeTheme } from "electron";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { SetupState } from "../shared/types";
import { account, currentAccount } from "./account";
import { track, usageAsked } from "./analytics";
import type { Handlers } from "./ipc";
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

const email = (value: string): string => {
  const typed = value.trim();
  if (!isEmail(typed)) throw new Error("That isn’t an email address.");
  return typed;
};
const password = (value: string): string => {
  if (!value) throw new Error("Type a password.");
  return value;
};

/**
 * Getting started (welcome/Welcome.tsx): until the app's signed in to a Dispatch account and getting started's been gone
 * through on this computer, the window shows it instead of the app (its GitHub step too, if need be), in the dark theme
 * whatever the one chosen, which comes back once it's done. Call it after the saved theme's applied (registerAppearance) and
 * the account's registered, before the window opens, so the window starts out dark.
 */
export async function registerSetup(dir: string) {
  const suggestedEmail = await emailGiven(dir);
  // Step 3, AI connections (plugins/ConnectStep.tsx, where the app has it), and getting started as a whole: each done once on
  // this computer. One that answered its old last step, usage data, has gone through it.
  const progress = path.join(dir, "getting-started.json");
  const kept = await readJson<{ connections?: unknown; done?: unknown }>(progress).catch(() => null);
  let connectionsDone = kept?.connections === true;
  let done = kept?.done === true || usageAsked();
  const save = () => writeJson(progress, { connections: connectionsDone, done });
  // The checks' seeded data (used before) counts as having gone through it too, so they open on the app, as they did.
  const checks = process.argv.includes("--mock-ai") && !process.env.DISPATCH_SUPABASE_URL && (await setUpBefore(dir));
  const theme = nativeTheme.themeSource;
  let dark = false;
  const state = async (): Promise<SetupState> => {
    const signedIn = await currentAccount();
    const needed = !signedIn || !(done || checks);
    if (needed !== dark) nativeTheme.themeSource = needed ? "dark" : theme;
    dark = needed;
    return { email: signedIn?.email ?? null, connectionsDone, needed, suggestedEmail };
  };
  await state();

  return {
    setup: state,
    signIn: async (address, typed) => {
      const result = await account.signIn(email(address), password(typed));
      return { confirm: result === "unconfirmed", state: await state() };
    },
    signUp: (address, typed) => account.signUp(email(address), password(typed)),
    verifyCode: async (address, code, kind) => {
      const digits = code.replace(/\s+/g, "");
      if (!/^\d{6,10}$/.test(digits)) throw new Error("That isn’t the code.");
      await account.verify(email(address), digits, kind);
      return state();
    },
    resendCode: (address, kind) => account.resend(email(address), kind),
    forgotPassword: (address) => account.forgot(email(address)),
    newPassword: async (typed) => {
      await account.newPassword(password(typed));
      return state();
    },
    // Signed in with Google: what's left of getting started; null, cancelled.
    signInWithGoogle: async () => ((await account.google()) ? state() : null),
    cancelGoogle: () => account.cancelBrowser(),
    // The GitHub account linked to the Dispatch account, which PR reviewers go by; linking one in the browser (null, cancelled).
    gitHubLinked: () => account.gitHub(),
    connectGitHub: () => account.connectGitHub(),
    cancelGitHub: () => account.cancelBrowser(),
    signOut: async () => {
      await account.signOut();
      return state();
    },
    finishConnections: async () => {
      connectionsDone = true;
      await save();
      return state();
    },
    // Its last step gone past: getting started's done, and the app opens.
    finishSetup: async () => {
      if (!done) {
        done = true;
        await save();
        track("welcome_completed");
      }
      return state();
    },
  } satisfies Partial<Handlers>;
}
