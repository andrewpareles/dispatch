import { app } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PostHog } from "posthog-node";
import { userCall } from "../shared/spec";
import type { ConnectMethod, ModelOption, Pane } from "../shared/types";
import type { Handlers } from "./ipc";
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
const isPane = (value: string): value is Pane => PANES.includes(value);

/** The runtimes that run models on this computer (providers/local.ts): their models are whatever the user has, so unnamed. */
const LOCAL = new Set(["ollama", "lmstudio", "vllm"]);

/** As PostHog names each system. */
const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = { darwin: "Mac OS X", win32: "Windows", linux: "Linux" };

/**
 * What analytics.json keeps: the install's ID (random, made the first time), whether sharing's off (privacy, Settings' Share
 * anonymous analytics? turned off), and whether getting started's old last step, usage data, was answered here.
 */
interface Saved {
  id: string;
  privacy: boolean;
  asked?: boolean;
}

let saved: Saved = { id: "", privacy: false };
let file = "";
/** Whether the install's ID was made this run: a new install. */
let made = false;
/** Whether this run sends at all: see registerAnalytics. */
let sending = false;
let client: PostHog | null = null;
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

/** Whether sharing's off: Settings' Share anonymous analytics?, turned off. */
export const privacyMode = (): boolean => saved.privacy;

/** Calls `listener` as sharing's turned off (true) or on (the account keeps it as analytics_enabled). */
export function onPrivacyChange(listener: (on: boolean) => void): void {
  privacyListeners.push(listener);
}

/** Turns sharing off (true) or on. Off, what was captured before it goes, and nothing after. */
export async function setPrivacyMode(on: boolean): Promise<void> {
  saved.privacy = on;
  await save();
  if (on) await flushAnalytics();
  for (const listener of privacyListeners) listener(on);
}

/** Whether getting started's old last step, usage data, was answered on this install: it's gone through getting started. */
export const usageAsked = (): boolean => saved.asked === true;

function capture(): PostHog | null {
  if (!sending || saved.privacy || !saved.id) return null;
  client ??= new PostHog(TOKEN, { host: process.env.DISPATCH_ANALYTICS_HOST || "https://us.i.posthog.com", flushAt: 20, flushInterval: 10_000 });
  return client;
}

/**
 * Sends the event, unless sharing's off (or this run doesn't send): anonymous, the install's random ID its only name (never
 * the account's, nor a person in PostHog), with the app's version, the system, and the chip.
 */
export function track<E extends keyof Events>(event: E, ...[properties]: Events[E] extends Record<string, never> ? [] : [Events[E]]): void {
  const posthog = capture();
  if (!posthog) return;
  posthog.capture({
    distinctId: saved.id,
    event,
    properties: {
      ...properties,
      $app_version: app.getVersion(),
      $os: SYSTEMS[process.platform] ?? process.platform,
      $os_version: process.getSystemVersion(),
      arch: process.arch,
    },
    options: { process_person_profile: false },
  });
}

/** Sends what's waiting, as the app quits; a few seconds at most. */
export async function flushAnalytics(): Promise<void> {
  const sent = client;
  client = null;
  await sent?.shutdown(3000).catch(() => {});
}

/**
 * Usage data, and Settings' Share anonymous analytics?, which turns it off: kept in analytics.json with the install's ID. Only the packaged app
 * sends, and not for the smoke test or the checks that drive it (--hidden); DISPATCH_ANALYTICS=1 makes any run send, to
 * DISPATCH_ANALYTICS_HOST if it's given (a check's own server). Call it as the app starts, before anything's tracked.
 */
export async function registerAnalytics(dir: string) {
  file = path.join(dir, "analytics.json");
  const read = await readJson<Partial<Saved>>(file).catch(() => null);
  const id = typeof read?.id === "string" ? read.id : "";
  made = !id;
  saved = { ...read, id: id || randomUUID(), privacy: read?.privacy === true };
  if (made) await save();
  const checks = process.argv.includes("--smoke-test") || process.argv.includes("--hidden") || process.argv.includes("--mock-ai");
  sending = process.env.DISPATCH_ANALYTICS === "1" || (app.isPackaged && !checks && !process.env.DISPATCH_DATA_DIR);
  return {
    getPrivacyMode: () => saved.privacy,
    setPrivacyMode: async (on) => {
      await setPrivacyMode(on);
      return saved.privacy;
    },
    // Only a pane's name: never anything else the page sends (a path, say).
    trackPane: (pane) => {
      if (isPane(pane)) track("pane_opened", { pane });
    },
  } satisfies Partial<Handlers>;
}
