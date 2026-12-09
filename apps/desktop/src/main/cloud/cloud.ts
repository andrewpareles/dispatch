import { createClient, REALTIME_SUBSCRIBE_STATES, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Member, Org, Person, Provider } from "../../shared/ipc";
import type { CloudConfig } from "./config";
import type { Database } from "./database";
import type { Session } from "./session";

const PROVIDERS: readonly Provider[] = ["github", "google"];
const AuthSettings = z.object({ external: z.object({ github: z.boolean().default(false), google: z.boolean().default(false) }) });

/** Throws the cloud's error, as the person should read it. */
function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/** What the cloud says on a channel about the channel itself; of its changes (postgres_changes), "ok" once they're arriving. */
const System = z.object({ extension: z.string(), status: z.string(), message: z.string().default("") });

/**
 * Calls `ready` each time a channel's changes start arriving, a moment after it's joined (and after each rejoin), or
 * `failed` with why they won't. Changes made before then never arrive, so catching up then misses none.
 */
export function whenLive(channel: RealtimeChannel, on: { ready: () => void; failed: (why: string) => void }): RealtimeChannel {
  return channel.on("system", {}, (said: unknown) => {
    const parsed = System.safeParse(said);
    if (!parsed.success || parsed.data.extension !== "postgres_changes") return;
    if (parsed.data.status === "ok") on.ready();
    else on.failed(parsed.data.message || parsed.data.status);
  });
}

/** Dispatch's cloud, as the person signed in on this Mac: their sign-in, their orgs and their orgs' members. */
export class Cloud {
  readonly client: SupabaseClient<Database>;
  private channel: RealtimeChannel | null = null;

  constructor(
    private readonly config: CloudConfig,
    storage: Session,
  ) {
    this.client = createClient<Database>(config.url, config.key, { auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, flowType: "pkce" } });
  }

  /** The person signed in; null for no one. */
  async person(): Promise<Person | null> {
    const user = (await this.client.auth.getSession()).data.session?.user;
    if (!user) return null;
    const { data, error } = await this.client.from("profiles").select("name").eq("id", user.id).maybeSingle();
    fail(error);
    return { id: user.id, email: user.email ?? "", name: data?.name ?? "" };
  }

  /** The other ways this cloud signs people in, as it has them set up: GitHub, Google. */
  async providers(): Promise<Provider[]> {
    const response = await fetch(`${this.config.url}/auth/v1/settings`, { headers: { apikey: this.config.key } });
    const { external } = AuthSettings.parse(await response.json());
    return PROVIDERS.filter((p) => external[p]);
  }

  async sendCode(email: string): Promise<void> {
    fail((await this.client.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })).error);
  }

  async signIn(email: string, code: string): Promise<void> {
    fail((await this.client.auth.verifyOtp({ email, token: code, type: "email" })).error);
  }

  /** Where to sign in with GitHub or Google, in the browser, which then comes back to `back` (an address on this Mac). */
  async signInAt(provider: Provider, back: string): Promise<string> {
    const { data, error } = await this.client.auth.signInWithOAuth({ provider, options: { redirectTo: back, skipBrowserRedirect: true } });
    fail(error);
    return data.url ?? "";
  }

  /** Signs in with what GitHub or Google sent back (by way of the cloud): the link the browser came back by. */
  async finish(link: string): Promise<void> {
    const sent = new URL(link).searchParams;
    const code = sent.get("code");
    if (!code) throw new Error(sent.get("error_description") ?? "Signing in didn't finish.");
    fail((await this.client.auth.exchangeCodeForSession(code)).error);
  }

  async signOut(): Promise<void> {
    fail((await this.client.auth.signOut()).error);
  }

  /** The orgs of the person signed in, by name. */
  async orgs(): Promise<Org[]> {
    const person = (await this.client.auth.getSession()).data.session?.user.id;
    if (!person) return [];
    const { data, error } = await this.client.from("members").select("role, orgs(id, name, invite)").eq("user_id", person);
    fail(error);
    const orgs = (data ?? []).map(({ role, orgs: org }) => ({ id: org.id, name: org.name, owner: role === "owner", link: `${this.config.join}/${org.invite}` }));
    return orgs.sort(byName);
  }

  /** A new org, the person signed in its owner: its id. */
  async createOrg(name: string): Promise<string> {
    const { data, error } = await this.client.rpc("create_org", { name });
    fail(error);
    if (!data) throw new Error("The org wasn't made.");
    return data.id;
  }

  async renameOrg(org: string, name: string): Promise<void> {
    fail((await this.client.from("orgs").update({ name }).eq("id", org)).error);
  }

  async resetInvite(org: string): Promise<void> {
    fail((await this.client.rpc("reset_invite", { org })).error);
  }

  /** An org's members: its owner, then the rest by name. */
  async members(org: string): Promise<Member[]> {
    const { data, error } = await this.client.from("members").select("user_id, role, profiles(name)").eq("org_id", org);
    fail(error);
    const members = (data ?? []).map((m) => ({ id: m.user_id, name: m.profiles.name, owner: m.role === "owner" }));
    return members.sort((a, b) => Number(b.owner) - Number(a.owner) || byName(a, b));
  }

  /** Calls `changed` whenever the person signs in or out, or their orgs or their orgs' members change. */
  watch(changed: () => void): void {
    this.client.auth.onAuthStateChange((event, session) => {
      // Not within the callback: the client waits on it.
      setTimeout(() => {
        this.listen(session ? changed : null);
        if (event !== "TOKEN_REFRESHED") changed();
      });
    });
  }

  /** Listens for changes to orgs and members the person can see, while they're signed in (`changed` null: not). */
  private listen(changed: (() => void) | null): void {
    if (!changed) {
      if (this.channel) void this.client.removeChannel(this.channel);
      this.channel = null;
      return;
    }
    if (this.channel) return;
    const failed = (why: unknown) => {
      console.error("Changes to orgs and members aren't arriving live.", { why });
    };
    const channel = this.client
      .channel("account")
      .on("postgres_changes", { event: "*", schema: "public", table: "members" }, changed)
      .on("postgres_changes", { event: "*", schema: "public", table: "orgs" }, changed);
    // Once they're arriving, what changed before is shown too.
    this.channel = whenLive(channel, { ready: changed, failed }).subscribe((status, error) => {
      if (status === REALTIME_SUBSCRIBE_STATES.CHANNEL_ERROR || status === REALTIME_SUBSCRIBE_STATES.TIMED_OUT) failed({ status, error: error?.message });
    });
  }
}
