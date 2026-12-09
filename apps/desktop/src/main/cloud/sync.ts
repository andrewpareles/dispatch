import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Files } from "../files";
import { git } from "../git";
import type { Store } from "../store";
import { whenLive } from "./cloud";
import type { Database } from "./database";
import { Local, type Owner } from "./local";
import { Mirror } from "./mirror";
import { Outbox } from "./outbox";
import { Presence } from "./presence";
import { ROWS, stateOf, TABLES, type Table } from "./rows";

/** How many rows come down at a time, catching up. */
const PAGE = 1000;

interface App {
  client: SupabaseClient<Database>;
  store: Store;
  files: Files;
}

/**
 * The person's orgs' shared work, kept in step between this Mac and the cloud: what's in the cloud comes down and goes
 * on coming down as it changes; what changes here goes up. Personal stays on this Mac.
 */
export class Sync {
  private readonly outbox: Outbox;
  private readonly mirror: Mirror;
  private readonly local: Local;
  private readonly takers: Record<Table, (raw: unknown) => Promise<void>>;
  private readonly remotes = new Map<string, Promise<string | null>>();
  private readonly presence: Presence;
  private channel: RealtimeChannel | null = null;
  /** The catching up under way, if any: the next waits for it. */
  private catching: Promise<void> = Promise.resolve();
  private orgs = new Set<string>();
  private me: string | null = null;

  constructor(private readonly app: App) {
    this.outbox = new Outbox(app.client);
    this.presence = new Presence({ client: app.client, chatsOf: (org, replying) => this.chatsOf(org, replying) });
    const here = { owner: (task: string) => this.owner(task), orgOf: (project: string) => this.orgOf(project), remoteOf: (repo: string) => this.remoteOf(repo) };
    this.local = new Local({ store: app.store, files: app.files, outbox: this.outbox, ...here });
    this.mirror = new Mirror({ store: app.store, folder: (id) => app.files.folder(id), mine: async (task) => (await this.owner(task))?.mine ?? false, located: (remote) => this.located(remote) });
    this.takers = {
      projects: this.taker(ROWS.projects, { key: (r) => `projects:${r.id}`, apply: (r) => this.mirror.project(r) }),
      settings: this.taker(ROWS.settings, { key: (r) => `settings:${r.project_id}`, apply: (r) => this.mirror.settings(r) }),
      tasks: this.taker(ROWS.tasks, { key: (r) => `tasks:${r.id}`, apply: (r) => this.mirror.task(r) }),
      chats: this.taker(ROWS.chats, { key: (r) => `chats:${r.id}`, apply: (r) => this.mirror.chat(r) }),
      messages: this.taker(ROWS.messages, { key: (r) => `messages:${r.id}`, apply: (r) => this.mirror.message(r) }),
      docs: this.taker(ROWS.docs, { key: (r) => `docs:${r.project_id}/${r.path}`, apply: (r) => this.mirror.doc(r) }),
    };
  }

  /** Keeps the person's orgs in step from now on (none, or no one: stops): what's in the cloud comes down, then what's here goes up. */
  async start(orgs: string[], person: { id: string; name: string } | null): Promise<void> {
    this.stop();
    this.orgs = new Set(orgs);
    this.me = person?.name ?? null;
    if (!orgs.length || !person) return;
    await this.listen();
    this.local.start();
    this.presence.start(orgs, person.id);
  }

  stop(): void {
    this.presence.stop();
    this.local.stop();
    this.outbox.clear();
    if (this.channel) void this.app.client.removeChannel(this.channel);
    this.channel = null;
  }

  /**
   * Listens for every change to the orgs' rows. On (re)connecting it catches up on what changed meanwhile, and again
   * once changes are arriving (a moment later), for what changed in between.
   */
  private listen(): Promise<void> {
    return new Promise((resolve) => {
      let channel = this.app.client.channel("shared");
      for (const table of TABLES) {
        channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, (payload) => {
          if (payload.eventType !== "DELETE") this.take(table, payload.new);
        });
      }
      const failed = (why: unknown) => {
        console.error("The orgs' changes aren't arriving live.", { why });
        resolve();
      };
      const ready = () => {
        void this.catchUp();
      };
      this.channel = whenLive(channel, { ready, failed }).subscribe((status, error) => {
        if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) void this.catchUp().finally(resolve);
        if (status === REALTIME_SUBSCRIBE_STATES.CHANNEL_ERROR || status === REALTIME_SUBSCRIBE_STATES.TIMED_OUT) failed({ status, error: error?.message });
      });
    });
  }

  /** Takes every row of the orgs' now, after any catching up already under way (each row once, in order). */
  private catchUp(): Promise<void> {
    this.catching = this.catching.then(() => this.readAll());
    return this.catching;
  }

  private async readAll(): Promise<void> {
    // Untyped: which table's read is known only as it runs; each row's checked as it's taken.
    const client: SupabaseClient = this.app.client;
    for (const table of TABLES) {
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await client.from(table).select("*").in("org_id", [...this.orgs]).range(from, from + PAGE - 1);
        if (error) {
          console.error("Couldn't catch up with the cloud.", { table, error: error.message });
          return;
        }
        const rows = z.array(z.unknown()).parse(data);
        for (const row of rows) await this.takers[table](row);
        if (rows.length < PAGE) break;
      }
    }
  }

  private take(table: Table, raw: unknown): void {
    this.takers[table](raw).catch((error: unknown) => {
      console.error("A change from the cloud wasn't kept here.", { table, error });
    });
  }

  /** What takes a table's rows: each kept here unless it's as this Mac last sent or received it; one not kept yet (false), taken again when it comes again. */
  private taker<R>(schema: z.ZodType<R>, how: { key: (row: R) => string; apply: (row: R) => Promise<unknown> }): (raw: unknown) => Promise<void> {
    return async (raw) => {
      const row = schema.parse(raw);
      const key = how.key(row);
      const state = stateOf(row);
      if (this.outbox.known.get(key) === state) return;
      this.outbox.known.set(key, state);
      if ((await how.apply(row)) === false) this.outbox.known.delete(key);
    };
  }

  /** Of chats replying here, those of an org's tasks. */
  private async chatsOf(org: string, replying: string[]): Promise<string[]> {
    const found = await Promise.all(replying.map(async (id) => ((await this.app.store.chat(id).get()) ?? null)));
    const ofOrg = await Promise.all(found.map(async (chat) => (chat && (await this.owner(chat.taskId))?.org === org ? [chat.id] : [])));
    return ofOrg.flat();
  }

  /** Whose a task is: its project's org's (if it's one of the person's), and whether it's theirs. */
  private async owner(taskId: string): Promise<Owner | null> {
    const task = (await this.app.store.tasks.get()).tasks.find((t) => t.id === taskId);
    const org = task ? await this.orgOf(task.projectId) : null;
    return task && org ? { org, mine: this.me !== null && task.person === this.me } : null;
  }

  private async orgOf(projectId: string): Promise<string | null> {
    const org = (await this.app.store.projects.get()).find((p) => p.id === projectId)?.orgId ?? null;
    return org && this.orgs.has(org) ? org : null;
  }

  /** Where a repository's clones come from: its origin; null if it has none. */
  private remoteOf(repo: string): Promise<string | null> {
    const known = this.remotes.get(repo) ?? git(repo, "remote", "get-url", "origin").then((url) => url.trim() || null, () => null);
    this.remotes.set(repo, known);
    return known;
  }

  /** Where a repository from `remote` is on this Mac: a project's of the person's with the same origin; "" if none. */
  private async located(remote: string | null): Promise<string> {
    if (!remote) return "";
    for (const project of await this.app.store.projects.get()) if (project.path && (await this.remoteOf(project.path)) === remote) return project.path;
    return "";
  }
}
