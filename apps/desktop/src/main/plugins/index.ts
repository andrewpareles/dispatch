import { app, shell } from "electron";
import os from "node:os";
import type { PluginInfo } from "../../shared/types";
import { emit, type Handlers } from "../ipc";
import { fakeEncryptor, safeStorageEncryptor } from "../secrets";
import { shellEnv } from "../shellEnv";
import { PluginHub, type Approver } from "./hub";
import { findServers, type FoundServer } from "./imports";
import { commandLine, iconData, iconOf, planFor, registryPage, serverNamed, titleOf } from "./registry";
import { PluginStore, type SavedPlugin } from "./store";

// `--mock-ai` is for automated checks: secrets skip the system keychain (whose first use can prompt), and packages run with
// the environment the checks give, not the user's shell's.
const mock = process.argv.includes("--mock-ai");

let hub: PluginHub | null = null;

/** The plugins' tools for a reply (see PluginHub.forReply): none before the plugins are set up. */
export function pluginTools(approve: Approver, signal: AbortSignal): ReturnType<PluginHub["forReply"]> {
  return hub ? hub.forReply(approve, signal) : Promise.resolve({ tools: {}, release() {} });
}

/**
 * The MCP servers set up in the user's other apps, as their settings in the user's home have them. Checks never read the real
 * ones: only those in the home they give (DISPATCH_PLUGIN_HOME), Codex's there too whatever CODEX_HOME says; none without one.
 */
const foundServers = (): Promise<FoundServer[]> => {
  if (!mock) return findServers(os.homedir());
  const home = process.env.DISPATCH_PLUGIN_HOME;
  return home ? findServers(home, process.platform, { ...process.env, CODEX_HOME: undefined, APPDATA: undefined }) : Promise.resolve([]);
};

/** An imported server's address, or command line. */
const whereOf = (found: FoundServer) => (found.transport.kind === "stdio" ? commandLine([found.transport.command, ...found.transport.args]) : found.transport.url);

/** The plugins (plugins.json, plugin-secrets.json in `dir`), and what the windows ask of them. */
export function pluginHandlers(dir: string) {
  const store = new PluginStore(dir, mock ? fakeEncryptor : safeStorageEncryptor);
  const changed = () => emit("plugins:changed");
  const env = async () => (mock ? Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)) : shellEnv());
  hub = new PluginHub(store, changed, (url) => shell.openExternal(url), env);
  const plugins = hub;
  app.on("will-quit", () => void plugins.closeAll());

  const find = async (id: string) => {
    const plugin = await store.get(id);
    if (!plugin) throw new Error("That plugin isn’t added.");
    return plugin;
  };
  /** As it is now, read again. */
  const info = async (id: string): Promise<PluginInfo> => plugins.info(await find(id));
  /** Connected (or found to need signing in) before it's shown added, a while at most. */
  const connected = (plugin: SavedPlugin) => Promise.race([plugins.connect(plugin), new Promise((resolve) => setTimeout(resolve, plugin.kind === "remote" ? 30_000 : 15_000))]);

  return {
    pluginRegistry: registryPage,
    pluginIcon: iconData,
    // Listed, each one not tried yet is connected to, to show how it is and list its tools.
    plugins: async () => {
      const all = await store.list();
      for (const plugin of all) if (!plugins.tried(plugin.id)) void plugins.connect(plugin);
      return all.map((plugin) => plugins.info(plugin));
    },
    addPlugin: async (name, typed) => {
      const server = await serverNamed(name);
      const plan = planFor(server);
      if (!plan) throw new Error("This server can’t be added: it has no address, and no package that runs here.");
      const built = plan.build(typed);
      const plugin = await store.add(
        { name: server.name, title: titleOf(server), description: server.description?.trim() ?? "", icon: iconOf(server), kind: plan.kind, where: plan.where, transport: built.transport.kind, inputs: plan.inputs },
        built,
      );
      await store.secret(plugin.id, "values", JSON.stringify(typed));
      changed();
      // A package's first run, which may download it a while, goes on after.
      await connected(plugin);
      return info(plugin.id);
    },
    signInPlugin: async (id) => {
      await plugins.signIn(await find(id));
      return info(id);
    },
    cancelPluginSignIn: (id) => plugins.cancelSignIn(id),
    setPluginKeys: async (id, given) => {
      const plugin = await find(id);
      const plan = planFor(await serverNamed(plugin.name, plugin.kind));
      if (!plan) throw new Error("This server can’t be added any more.");
      const merged = { ...(JSON.parse((await store.read(plugin.id, "values")) ?? "{}") as Record<string, string>), ...given };
      await store.setConnection(plugin.id, plan.build(merged));
      await store.secret(plugin.id, "values", JSON.stringify(merged));
      await plugins.reconnect(plugin);
      return info(plugin.id);
    },
    reconnectPlugin: async (id) => {
      await plugins.reconnect(await find(id));
      return info(id);
    },
    removePlugin: async (id) => {
      await plugins.forget(id);
      await store.remove(id);
      changed();
    },
    setToolPermission: async (id, tool, permission) => {
      await plugins.setPermission((await find(id)).id, tool, permission);
      return info(id);
    },
    importableServers: async () =>
      (await foundServers()).map((server) => ({ key: server.key, name: server.name, app: server.app, alsoIn: server.alsoIn, where: whereOf(server) })),
    importServers: async (keys, wait) => {
      const wanted = new Set(keys);
      const added = await store.list();
      const imported: SavedPlugin[] = [];
      for (const server of await foundServers()) {
        if (!wanted.has(server.key) || added.some((p) => p.name === server.key || p.where === whereOf(server))) continue;
        const transport = server.transport.kind === "stdio" ? { ...server.transport, ...(server.cwd && { cwd: server.cwd }) } : server.transport;
        imported.push(
          await store.add(
            { name: server.key, title: server.name, description: "", icon: null, kind: transport.kind === "stdio" ? "package" : "remote", where: whereOf(server), transport: transport.kind, inputs: [] },
            { transport, headers: server.headers, env: server.env },
          ),
        );
      }
      changed();
      // Unless it's not to be waited for.
      const connecting = imported.map(connected);
      if (wait !== false) await Promise.all(connecting);
      return imported.map((plugin) => plugins.info(plugin));
    },
  } satisfies Partial<Handlers>;
}
