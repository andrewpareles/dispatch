import { app, BrowserWindow, shell } from "electron";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { createClient, type SupabaseClient, type SupportedStorage } from "@supabase/supabase-js";
import { installId, onPrivacyChange, privacyMode } from "./analytics";
import { fakeEncryptor, safeStorageEncryptor, type Encryptor } from "./secrets";
import { readJson, writeJson } from "./store";

/**
 * Dispatch's accounts: the Supabase project "dispatch" (the README's "What Dispatch keeps about its users"). Its publishable key
 * is public: row level security keeps each person to their own rows.
 */
const SUPABASE_URL = "https://mehuvnuwnhrvuirpuipr.supabase.co";
const SUPABASE_KEY = "sb_publishable_iOU8OSq5qCafYZJcCgXBhA_89EBMZ-b";

/**
 * The page Google sign-in comes back to in the browser: served by the app itself, on this computer only, on a port of the
 * moment (the project's URL configuration allows http://127.0.0.1, any port, /auth/callback). A link of the app's own (dispatch://)
 * would reach only the packaged app: run from source, macOS never hands it over.
 */
const CALLBACK_PATH = "/auth/callback";
/** The page the browser comes back to, saying what's done. */
const backPage = (done: string) =>
  `<!doctype html><meta charset="utf-8"><title>Dispatch</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:#141416;color:#ececf0;font:15px/22px system-ui,sans-serif"><p>${done} You can close this tab and go back to Dispatch.</p>`;

/** A code emailed to confirm: a new account's email, or to choose a new password. */
export type CodeKind = "signup" | "recovery";

export interface Account {
  id: string;
  email: string | null;
}

/** What the profile keeps that the app writes (the rest is the database's: its GitHub account is only ever a verified one). */
interface ProfileChange {
  analytics_enabled?: boolean;
}

/** Sign-in and the account's rows: Supabase's, or for the checks (--mock-ai) a stand-in that keeps them in a file. */
interface Backend {
  current: () => Promise<Account | null>;
  /** Signed in; or, its email not confirmed yet, a code sent to confirm it ("unconfirmed"). */
  signIn: (email: string, password: string) => Promise<"signed in" | "unconfirmed">;
  /** A new account, waiting for the code emailed to confirm it. */
  signUp: (email: string, password: string) => Promise<void>;
  verify: (email: string, code: string, kind: CodeKind) => Promise<void>;
  resend: (email: string, kind: CodeKind) => Promise<void>;
  /** A code emailed to choose a new password with (verify, "recovery", then newPassword). */
  forgot: (email: string) => Promise<void>;
  newPassword: (password: string) => Promise<void>;
  /** Google's page to sign in on, which comes back to `redirect`; null, signed in already (the stand-in). */
  google: (redirect: string) => Promise<string | null>;
  /** Opens Google's page in the browser (the stand-in has none: what it gives back never comes back, but for Cancel). */
  openBrowser: (url: string) => void;
  /** GitHub's page to link a GitHub account to the account (Supabase Auth's GitHub identity), which comes back to `redirect`; null, linked already (the stand-in). */
  gitHub: (redirect: string) => Promise<string | null>;
  /** Signs in with the code Google's sign-in (or GitHub's, linking it) came back with. */
  exchange: (code: string) => Promise<void>;
  signOut: () => Promise<void>;
  saveProfile: (change: ProfileChange) => Promise<void>;
  /** The GitHub account linked to the account (its identity's), copied to its profile, where PR reviewers find it: its login, or null. */
  linkGitHub: () => Promise<string | null>;
  deviceSeen: () => Promise<void>;
  /** Supabase itself, signed in as the account, for what's shared with its teams (cloud.ts); the stand-in has none. */
  client: () => SupabaseClient | null;
}

/** Supabase's errors, as the app says them. */
function said(error: { message: string; code?: string }): Error {
  const known: Record<string, string> = {
    invalid_credentials: "Wrong email or password.",
    user_already_exists: "There’s already an account with that email. Log in instead.",
    otp_expired: "That code is wrong or has expired.",
    over_email_send_rate_limit: "Too many emails: wait a minute, then try again.",
    email_address_invalid: "That isn’t an email address.",
  };
  return new Error((error.code && known[error.code]) || error.message);
}

const device = () => ({ install: installId(), platform: process.platform, arch: process.arch, os_version: process.getSystemVersion(), app_version: app.getVersion() });

/** Supabase, its session kept in account.json, encrypted (safeStorage), so it survives the app's restarts. */
function supabase(dir: string, encryptor: Encryptor): Backend {
  const file = path.join(dir, "account.json");
  let writes: Promise<unknown> = Promise.resolve();
  const read = async () => (await readJson<Record<string, string>>(file).catch(() => null)) ?? {};
  // One write after another, so none's lost (the session and PKCE's verifier are written close together).
  const write = (change: (all: Record<string, string>) => Promise<void>) =>
    (writes = writes.then(async () => {
      const all = await read();
      await change(all);
      await writeJson(file, all);
    }));
  const storage: SupportedStorage = {
    async getItem(key) {
      await writes;
      const value = (await read())[key];
      return value ? (await encryptor.decrypt(Buffer.from(value, "base64"))).result : null;
    },
    async setItem(key, value) {
      await write(async (all) => {
        all[key] = (await encryptor.encrypt(value)).toString("base64");
      });
    },
    async removeItem(key) {
      await write(async (all) => {
        delete all[key];
      });
    },
  };
  const client: SupabaseClient = createClient(process.env.DISPATCH_SUPABASE_URL || SUPABASE_URL, process.env.DISPATCH_SUPABASE_KEY || SUPABASE_KEY, {
    auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "pkce" },
  });
  const user = async () => (await client.auth.getSession()).data.session?.user ?? null;
  const ok = <R extends { data: unknown; error: { message: string; code?: string } | null }>(response: R): R["data"] => {
    if (response.error) throw said(response.error);
    return response.data;
  };
  return {
    async current() {
      const u = await user();
      return u ? { id: u.id, email: u.email ?? null } : null;
    },
    async signIn(email, password) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error?.code !== "email_not_confirmed") return ok({ data: "signed in" as const, error });
      ok(await client.auth.resend({ type: "signup", email }));
      return "unconfirmed";
    },
    async signUp(email, password) {
      const data = ok(await client.auth.signUp({ email, password }));
      // An email that has an account already gets an account that isn't one, and no email (Supabase doesn't say which).
      if (data.user && data.user.identities?.length === 0) throw said({ message: "", code: "user_already_exists" });
    },
    async verify(email, code, kind) {
      ok(await client.auth.verifyOtp({ email, token: code, type: kind === "signup" ? "email" : "recovery" }));
    },
    async resend(email, kind) {
      if (kind === "signup") ok(await client.auth.resend({ type: "signup", email }));
      else ok(await client.auth.resetPasswordForEmail(email));
    },
    async forgot(email) {
      ok(await client.auth.resetPasswordForEmail(email));
    },
    async newPassword(password) {
      ok(await client.auth.updateUser({ password }));
    },
    async google(redirect) {
      return ok(await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: redirect, skipBrowserRedirect: true } })).url;
    },
    async gitHub(redirect) {
      return ok(await client.auth.linkIdentity({ provider: "github", options: { redirectTo: redirect, skipBrowserRedirect: true } })).url;
    },
    openBrowser: (url) => void shell.openExternal(url),
    async exchange(code) {
      ok(await client.auth.exchangeCodeForSession(code));
    },
    async signOut() {
      ok({ data: null, error: (await client.auth.signOut()).error });
    },
    async saveProfile(change) {
      const u = await user();
      if (u) ok(await client.from("profiles").update(change).eq("id", u.id));
    },
    async linkGitHub() {
      return (await user()) ? (ok(await client.rpc("link_github")) as string | null) : null;
    },
    async deviceSeen() {
      if (await user()) ok(await client.rpc("device_seen", device()));
    },
    client: () => client,
  };
}

/**
 * For the checks (--mock-ai): no network. The account and its rows are kept in fake-account.json, for a check to read. Signed
 * in to start with where the app was set up before (as the checks' seeded data was), so they open on the app; signed out on
 * a first run. Any password but "wrong" signs in; the emailed code is 123456; Google signs in at once, or with
 * DISPATCH_FAKE_GOOGLE=wait never comes back (but for Cancel), or with =fail fails.
 */
function standIn(dir: string, setUpBefore: boolean): Backend {
  const file = path.join(dir, "fake-account.json");
  interface Fake {
    user: Account | null;
    profile: ProfileChange;
    devices: ReturnType<typeof device>[];
    pending?: { email: string; kind: CodeKind };
    // The emails with an account: signed in to once.
    known?: string[];
    // The GitHub account linked to it: its login.
    github?: string | null;
  }
  const read = async (): Promise<Fake> =>
    (await readJson<Fake>(file).catch(() => null)) ?? { user: setUpBefore ? { id: randomUUID(), email: "someone@example.com" } : null, profile: {}, devices: [] };
  // One change after another, so none's lost (the device, the profile and GitHub are kept at once as it signs in).
  let changes: Promise<unknown> = Promise.resolve();
  const change = (edit: (fake: Fake) => void): Promise<void> => {
    const next = changes.then(async () => {
      const fake = await read();
      edit(fake);
      await writeJson(file, fake);
    });
    changes = next.catch(() => {});
    return next;
  };
  const signedIn = (email: string) => (fake: Fake) => {
    fake.user = { id: fake.user?.email === email ? fake.user.id : randomUUID(), email };
    fake.known = [...new Set([...(fake.known ?? []), email])];
    delete fake.pending;
  };
  return {
    current: async () => (await read()).user,
    async signIn(email, password) {
      if (password === "wrong") throw said({ message: "", code: "invalid_credentials" });
      if ((await read()).pending?.email === email) return "unconfirmed";
      await change(signedIn(email));
      return "signed in";
    },
    async signUp(email) {
      if ((await read()).known?.includes(email)) throw said({ message: "", code: "user_already_exists" });
      await change((fake) => void (fake.pending = { email, kind: "signup" }));
    },
    async verify(email, code, kind) {
      const fake = await read();
      if (code !== "123456" || fake.pending?.email !== email || fake.pending.kind !== kind) throw said({ message: "", code: "otp_expired" });
      await change(signedIn(email));
    },
    resend: async () => {},
    forgot: (email) => change((fake) => void (fake.pending = { email, kind: "recovery" })),
    newPassword: async () => {},
    async google() {
      if (process.env.DISPATCH_FAKE_GOOGLE === "fail") throw new Error("Google didn’t sign you in.");
      if (process.env.DISPATCH_FAKE_GOOGLE === "wait") return "https://accounts.google.com/";
      await change(signedIn("google-user@example.com"));
      return null;
    },
    async gitHub() {
      if (process.env.DISPATCH_FAKE_GITHUB === "fail") throw new Error("GitHub didn’t connect.");
      await change((fake) => void (fake.github = "dispatch-tester"));
      return null;
    },
    openBrowser: () => {},
    exchange: async () => {},
    signOut: () => change((fake) => void (fake.user = null)),
    saveProfile: (profile) => change((fake) => void (fake.profile = { ...fake.profile, ...profile })),
    linkGitHub: async () => (await read()).github ?? null,
    deviceSeen: () =>
      change((fake) => {
        const seen = device();
        fake.devices = [...fake.devices.filter((d) => d.install !== seen.install), seen];
      }),
    client: () => null,
  };
}

let backend: Backend;
/** A sign-in going in the browser (Google's, or GitHub's linking it): what ends it, as cancelled. */
let browserWaiting: { cancel: () => void } | null = null;

/** The account signed in, if any. Offline, the one kept from last time. */
export async function currentAccount(): Promise<Account | null> {
  return backend.current().catch(() => null);
}

/** Supabase, signed in as the account (null for the checks' stand-in): what's shared with its teams goes through it. */
export const cloudClient = (): SupabaseClient | null => backend.client();

const accountListeners = new Set<() => void>();
/** Called once an account's signed in, or out: the teams and what's shared with them follow it. */
export function onAccountChange(listener: () => void): () => void {
  accountListeners.add(listener);
  return () => accountListeners.delete(listener);
}

/**
 * What follows a sign-in, not waited for (offline, it's done next time): this computer, whether it shares anonymous
 * analytics, and the GitHub account are kept on the account.
 */
async function signedIn(): Promise<void> {
  const account = await currentAccount();
  if (!account) return;
  for (const listener of accountListeners) listener();
  void Promise.all([backend.deviceSeen(), backend.saveProfile({ analytics_enabled: !privacyMode() }), syncGitHub()]).catch((err) =>
    console.error("couldn't update the account:", err instanceof Error ? err.message : err),
  );
}

/**
 * The GitHub account the person signed in to GitHub as, through their account (its linked GitHub identity), copied to their
 * profile, where PR reviewers find whose pull requests are whose. Not the app's own GitHub sign-in (getting started's step 2):
 * nothing vouches for that to anyone else, so a profile saying it could say anyone's.
 */
export async function syncGitHub(): Promise<void> {
  if (!(await currentAccount())) return;
  await backend.linkGitHub();
}

/**
 * A sign-in in the browser, at the page `start` gives for coming back to the page the app serves for it (none: done at once,
 * the stand-in's): true once it's back, its code exchanged for the session; false once it's cancelled (Cancel, or another
 * begun in its place); it rejects if it fails, saying `failed` if the page doesn't say why. The app's window comes forward as
 * it comes back.
 */
async function inBrowser(start: (redirect: string) => Promise<string | null>, done: string, failed: string): Promise<boolean> {
  browserWaiting?.cancel();
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const redirect = `http://127.0.0.1:${(server.address() as AddressInfo).port}${CALLBACK_PATH}`;
  // Cancelled at any point, even before the page is open: it ends then, as cancelled.
  let cancelled = false;
  let settle: ((back: URL | null) => void) | null = null;
  const waiting = {
    cancel() {
      cancelled = true;
      settle?.(null);
    },
  };
  browserWaiting = waiting;
  try {
    const url = await start(redirect);
    if (cancelled) return false;
    if (url) {
      const back = await new Promise<URL | null>((resolve) => {
        settle = resolve;
        server.on("request", (request, response) => {
          const at = new URL(request.url ?? "/", redirect);
          if (at.pathname !== CALLBACK_PATH) return void response.writeHead(404).end();
          response.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(backPage(done));
          resolve(at);
        });
        backend.openBrowser(url);
      });
      if (!back) return false;
      const win = BrowserWindow.getAllWindows()[0];
      if (win) {
        if (win.isMinimized()) win.restore();
        win.show();
        app.focus({ steal: true });
      }
      const error = back.searchParams.get("error_description") ?? back.searchParams.get("error");
      const code = back.searchParams.get("code");
      if (error || !code) throw new Error(error ?? failed);
      await backend.exchange(code);
    }
  } finally {
    if (browserWaiting === waiting) browserWaiting = null;
    server.close();
  }
  return true;
}

export const account = {
  async signIn(email: string, password: string): Promise<"signed in" | "unconfirmed"> {
    const result = await backend.signIn(email, password);
    if (result === "signed in") await signedIn();
    return result;
  },
  signUp: (email: string, password: string) => backend.signUp(email, password),
  async verify(email: string, code: string, kind: CodeKind): Promise<void> {
    await backend.verify(email, code, kind);
    await signedIn();
  },
  resend: (email: string, kind: CodeKind) => backend.resend(email, kind),
  forgot: (email: string) => backend.forgot(email),
  newPassword: (password: string) => backend.newPassword(password),
  /** Google's sign-in, in the browser: true once it's come back signed in; false, cancelled. */
  async google(): Promise<boolean> {
    if (!(await inBrowser((redirect) => backend.google(redirect), "Signed in.", "Google didn’t sign you in."))) return false;
    await signedIn();
    return true;
  },
  /** Ends the sign-in going in the browser, Google's or GitHub's, as cancelled. */
  cancelBrowser(): void {
    browserWaiting?.cancel();
  },
  /** The GitHub account linked to the account, which PR reviewers go by (its pull requests' author): its login; null, none. */
  gitHub: async (): Promise<string | null> => ((await currentAccount()) ? backend.linkGitHub() : null),
  /** GitHub's sign-in, in the browser, linking the GitHub account signed in to the account: its login once it's back; null, cancelled. */
  async connectGitHub(): Promise<string | null> {
    if (!(await currentAccount())) throw new Error("Sign in to Dispatch first.");
    if (!(await inBrowser((redirect) => backend.gitHub(redirect), "GitHub connected.", "GitHub didn’t connect."))) return null;
    const login = await backend.linkGitHub();
    if (!login) throw new Error("GitHub didn’t connect.");
    return login;
  },
  async signOut(): Promise<void> {
    await backend.signOut();
    for (const listener of accountListeners) listener();
  },
};

/**
 * Dispatch's account (Supabase): signed in from the session kept last time, if there is one, and this computer seen again. Call it once analytics is registered, before the window opens. `setUpBefore`: the app was set up
 * before there were accounts (the checks' stand-in starts signed in then).
 */
export async function registerAccount(dir: string, setUpBefore: boolean): Promise<void> {
  const checks = process.argv.includes("--mock-ai");
  backend = checks && !process.env.DISPATCH_SUPABASE_URL ? standIn(dir, setUpBefore) : supabase(dir, checks ? fakeEncryptor : safeStorageEncryptor);
  onPrivacyChange((on) => void backend.saveProfile({ analytics_enabled: !on }).catch(() => {}));
  // The app doesn't wait long for it (a session to refresh, offline).
  await Promise.race([signedIn(), new Promise((wait) => setTimeout(wait, 1500))]);
}
