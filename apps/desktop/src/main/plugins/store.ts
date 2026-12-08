import path from "node:path";
import type { PluginInput, ToolPermission } from "../../shared/types";
import { Secrets, type Encryptor } from "../secrets";
import { readJson, writeJson } from "../store";
import type { Built, Transport } from "./registry";

/** A plugin as it's kept (plugins.json); what it's given that may be secret is kept apart, encrypted (see PluginStore). */
export interface SavedPlugin {
  id: string;
  /** Its server's name in the registry; or, brought over from another app, the key it had there ("claude-code:linear"). */
  name: string;
  title: string;
  description: string;
  icon: string | null;
  kind: "remote" | "package";
  /** What it's shown as: its address, or its command, as the registry wrote it (any values given for it not filled in). */
  where: string;
  /** Its transport's kind: the transport itself, with the values given, is kept with its secrets. */
  transport: Transport["kind"];
  /** What its server can be given (the registry's inputs), if it turns the app away without them. */
  inputs: PluginInput[];
  /** The user's choices for its tools, by name: those not here go by what each says of itself. */
  tools: Record<string, ToolPermission>;
  addedAt: number;
}

/**
 * The plugins added, in plugins.json, and their secrets in plugin-secrets.json (Electron's safeStorage: the Keychain on the
 * Mac), by "<id>:<what>": each one's connection (how it's reached, and its headers' and environment variables' values), and
 * its OAuth client, tokens and code verifier. Changes to either file are made one at a time.
 */
export class PluginStore {
  private readonly file: string;
  private readonly secrets: Secrets;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dir: string, encryptor: Encryptor) {
    this.file = path.join(dir, "plugins.json");
    this.secrets = new Secrets(path.join(dir, "plugin-secrets.json"), encryptor);
  }

  private serially<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => {});
    return run;
  }

  async list(): Promise<SavedPlugin[]> {
    const saved = await readJson<SavedPlugin[]>(this.file).catch(() => null);
    return Array.isArray(saved) ? saved : [];
  }

  async get(id: string): Promise<SavedPlugin | undefined> {
    return (await this.list()).find((p) => p.id === id);
  }

  /** Adds a plugin, its id made from its title (unique), with what it's given. */
  add(plugin: Omit<SavedPlugin, "id" | "tools" | "addedAt">, connection: Built): Promise<SavedPlugin> {
    return this.serially(async () => {
      const plugins = await this.list();
      const base = plugin.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "plugin";
      let id = base;
      for (let n = 2; plugins.some((p) => p.id === id); n++) id = `${base}-${n}`;
      const saved: SavedPlugin = { ...plugin, id, tools: {}, addedAt: Date.now() };
      // Anything left of one taken out with this id before goes first.
      await this.secrets.clear(id, [`${id}:`]);
      await this.secrets.save(`${id}:connection`, JSON.stringify(connection));
      await writeJson(this.file, [...plugins, saved]);
      return saved;
    });
  }

  update(id: string, edit: (plugin: SavedPlugin) => void): Promise<SavedPlugin | undefined> {
    return this.serially(async () => {
      const plugins = await this.list();
      const plugin = plugins.find((p) => p.id === id);
      if (!plugin) return undefined;
      edit(plugin);
      await writeJson(this.file, plugins);
      return plugin;
    });
  }

  /** Takes it out, and forgets its secrets: its keys, its sign-in. */
  remove(id: string): Promise<void> {
    return this.serially(async () => {
      await writeJson(this.file, (await this.list()).filter((p) => p.id !== id));
      await this.secrets.clear(id, [`${id}:`]);
    });
  }

  /** How it's reached and what it's given, as saved. */
  async connection(id: string): Promise<Built> {
    const saved = await this.secrets.get(`${id}:connection`);
    if (!saved) throw new Error("This plugin’s settings are gone: remove it and add it again.");
    return JSON.parse(saved) as Built;
  }

  setConnection(id: string, connection: Built): Promise<void> {
    return this.secret(id, "connection", JSON.stringify(connection));
  }

  /** One of its secrets ("<id>:<what>"), as saved; null if there's none. */
  read(id: string, what: string): Promise<string | null> {
    return this.secrets.get(`${id}:${what}`);
  }

  /** Saves (or, null, forgets) one of its secrets. */
  secret(id: string, what: string, value: string | null): Promise<void> {
    return this.serially(() => (value === null ? this.secrets.clear(`${id}:${what}`) : this.secrets.save(`${id}:${what}`, value)));
  }
}
