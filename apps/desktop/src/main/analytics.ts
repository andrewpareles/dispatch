import { app, ipcMain } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PostHog } from "posthog-node";
import { userCall } from "../shared/spec";
import type { ConnectMethod, ModelOption, Pane } from "../shared/types";
import { readJson, writeJson } from "./store";

/** The PostHog project usage data goes to (US Cloud). Its token is public: it can only send events. */
const TOKEN = "phc_o3UHwx4BQsSnYWnQiKaoynfBZaGtgAo448XjwxpuGWXh";

/** What's sent in a message: a spec's item, an action on one or a reply to one; or anything else, a message. */
export type MessageKind = "item" | "reply" | "message" | "revoke" | "unrevoke" | "done" | "undone" | "keep_going";

/**
 * Each event the app sends, and all it says: kinds, counts, and the app's own names for things (a provider's ID, a listed
 * model's). Never what the user wrote, a name they gave, a path, or anything else of theirs.
 */
interface Events {
  app_opened: { first_open: boolean };
  welcome_completed: Record<string, never>;
  provider_connected: { provider: string; method: ConnectMethod };
  project_added: { how: "existing_folder" | "new_project" };
  chat_created: { mode: "spec" | "chat"; new_worktree: boolean; with_files: boolean };
  message_sent: { mode: "spec" | "chat"; kind: MessageKind; with_files: boolean };
  reply_finished: { provider: string; model?: string; outcome: "done" | "stopped" | "error"; steps: number; seconds: number };
  branch_started: Record<string, never>;
  pane_opened: { pane: Pane };
}

const PANES: readonly string[] = ["changes", "files", "terminal", "browser", "pull_request", "ci", "tests"] satisfies Pane[];

/** The runtimes that run models on this computer (providers/local.ts): their models are whatever the user has, so unnamed. */
const LOCAL = new Set(["ollama", "lmstudio", "vllm"]);

/** As PostHog names each system. */
const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = { darwin: "Mac OS X", win32: "Windows", linux: "Linux" };

/**
 * What analytics.json keeps: the install's ID (random, made the first time), whether Privacy mode's on, whether getting
 * started's usage-data step has been answered here, and the account the install was last tied to in PostHog.
 */
interface Saved {
  id: string;
  privacy: boolean;
  asked?: boolean;
  aliased?: string;
}

let saved: Saved = { id: "", privacy: false };
let file = "";
/** Whether the install's ID was made this run: a new install. */
let made = false;
/** Whether this run sends at all: see registerAnalytics. */
let sending = false;
let client: PostHog | null = null;
/** The account signed in (its Supabase ID), if any: its events once it's agreed to share usage data (see `identified`). */
let user: string | null = null;
const privacyListeners: ((on: boolean) => void)[] = [];

const save = () => writeJson(file, saved);

/** A model as usage data names it: its provider, and the model too if the app lists it (a custom provider's are the user's own). */
export function modelOf(option: Pick<ModelOption, "id" | "provider">): { provider: string; model?: string } {
  if (option.provider.startsWith("custom-")) return { provider: "custom" };
  if (LOCAL.has(option.provider)) return { provider: option.provider };
  return { provider: option.provider, model: option.id };
}

/** What a message sent to a spec is, by its text as saved (numbered): `items`, the spec's item numbers before it. */
export function messageKind(text: string, items: number[]): MessageKind {
  const call = userCall(text);
  if (call.name === "text") return items.includes(call.id) ? "reply" : "item";
  return call.name === "keep going" ? "keep_going" : call.name;
}

/** A provider as usage data names it: its ID, or "custom" for one the user named. */
export const providerOf = (id: string): string => (id === "custom" || id.startsWith("custom-") ? "custom" : id);

/** Whether this is a new install: its ID made as the app started. */
export const newInstall = (): boolean => made;

/** The install's random ID: what its usage data goes by until someone signs in, and its row in the account's devices. */
export const installId = (): string => saved.id;

export const privacyMode = (): boolean => saved.privacy;

/** Calls `listener` as Privacy mode's turned on or off (the account keeps it as analytics_enabled). */
export function onPrivacyChange(listener: (on: boolean) => void): void {
  privacyListeners.push(listener);
}

/** Turns Privacy mode on or off. On, what was captured before it goes, and nothing after. */
export async function setPrivacyMode(on: boolean): Promise<void> {
  saved.privacy = on;
  await save();
  if (on) await flushAnalytics();
  for (const listener of privacyListeners) listener(on);
}

/** Whether getting started's usage-data step has been answered on this install. */
export const usageAsked = (): boolean => saved.asked === true;

export async function setUsageAsked(): Promise<void> {
  saved.asked = true;
  await save();
}

/** The account signed in, its Supabase ID, or null once signed out. */
export function identify(userId: string | null): void {
  user = userId;
}

/**
 * Whose events these are: the account's, a person in PostHog by its ID alone (who it is stays in Supabase), once it's agreed
 * to share usage data in getting started's last step (and Privacy mode's off, or nothing's sent at all); else the install's,
 * with no person profile.
 */
const identified = (): string | null => (user && saved.asked ? user : null);

function capture(): PostHog | null {
  if (!sending || saved.privacy || !saved.id) return null;
  client ??= new PostHog(TOKEN, { host: process.env.DISPATCH_ANALYTICS_HOST || "https://us.i.posthog.com", flushAt: 20, flushInterval: 10_000 });
  // The install's earlier events tied to the account, once.
  const account = identified();
  if (account && saved.aliased !== account) {
    client.alias({ distinctId: account, alias: saved.id });
    saved.aliased = account;
    void save();
  }
  return client;
}

/** Sends the event, unless Privacy mode's on (or this run doesn't send): with the app's version, the system, and the chip. */
export function track<E extends keyof Events>(event: E, ...[properties]: Events[E] extends Record<string, never> ? [] : [Events[E]]): void {
  const posthog = capture();
  if (!posthog) return;
  const account = identified();
  posthog.capture({
    distinctId: account ?? saved.id,
    event,
    properties: {
      ...properties,
      $app_version: app.getVersion(),
      $os: SYSTEMS[process.platform] ?? process.platform,
      $os_version: process.getSystemVersion(),
      arch: process.arch,
    },
    // An install isn't a person: a profile's made only for an account.
    options: { process_person_profile: account !== null },
  });
}

/** Sends what's waiting, as the app quits; a few seconds at most. */
export async function flushAnalytics(): Promise<void> {
  const sent = client;
  client = null;
  await sent?.shutdown(3000).catch(() => {});
}

/**
 * Usage data, and Settings' Privacy mode, which turns it off: kept in analytics.json with the install's ID. Only the packaged app
 * sends, and not for the smoke test or the checks that drive it (--hidden); DISPATCH_ANALYTICS=1 makes any run send, to
 * DISPATCH_ANALYTICS_HOST if it's given (a check's own server). Call it as the app starts, before anything's tracked.
 */
export async function registerAnalytics(dir: string): Promise<void> {
  file = path.join(dir, "analytics.json");
  const read = await readJson<Partial<Saved>>(file).catch(() => null);
  made = typeof read?.id !== "string" || !read.id;
  saved = { ...read, id: made ? randomUUID() : read!.id!, privacy: read?.privacy === true };
  if (made) await save();
  const checks = process.argv.includes("--smoke-test") || process.argv.includes("--hidden") || process.argv.includes("--mock-ai");
  sending = process.env.DISPATCH_ANALYTICS === "1" || (app.isPackaged && !checks && !process.env.DISPATCH_DATA_DIR);

  ipcMain.handle("privacy:get", () => saved.privacy);
  ipcMain.handle("privacy:set", async (_event, on: unknown) => {
    if (typeof on !== "boolean") throw new Error("Privacy mode is on or off.");
    await setPrivacyMode(on);
    return saved.privacy;
  });
  ipcMain.on("analytics:pane", (_event, pane: unknown) => {
    if (typeof pane === "string" && PANES.includes(pane)) track("pane_opened", { pane: pane as Pane });
  });
}
