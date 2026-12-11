import { app } from "electron";
import os from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { emit, type Handlers } from "../ipc";
import { fakeEncryptor, safeStorageEncryptor } from "../secrets";
import { PluginHub, type Approver } from "./hub";
import { findServers } from "./imports";
import { iconData, iconOf, planFor, registryPage, serverNamed, titleOf } from "./registry";
import { PluginStore, type SavedPlugin } from "./store";

// Checks (--mock-ai): secrets skip the keychain (whose first use can prompt), and other apps' servers are only those in the home
// they give (DISPATCH_PLUGIN_HOME), Codex's there too whatever CODEX_HOME says.
const mock = process.argv.includes("--mock-ai");

let hub: PluginHub | undefined;

export const pluginTools = (approve: Approver, signal: AbortSignal) => hub?.forReply(approve, signal) ?? Promise.resolve({ tools: {}, release: () => {} });

function foundServers() {
  const home = mock ? process.env.DISPATCH_PLUGIN_HOME : os.homedir();
  return home ? findServers(home, process.platform, mock ? { ...process.env, CODEX_HOME: undefined, APPDATA: undefined } : process.env) : Promise.resolve([]);
}

export function pluginHandlers(dir: string) {
  const store = new PluginStore(dir, mock ? fakeEncryptor : safeStorageEncryptor);
  const plugins = new PluginHub(store);
  hub = plugins;
  app.on("will-quit", () => void plugins.closeAll());
  const find = async (id: string) => {
    const plugin = await store.get(id);
    if (!plugin) throw new Error("That plugin isn’t added.");
    return plugin;
  };
  const info = async (id: string) => plugins.info(await find(id));
  // Connected (or found to need signing in) before it's shown added, a while at most: a package's first run may download it.
  const connected = (plugin: SavedPlugin) => Promise.race([plugins.connect(plugin), sleep(plugin.kind === "remote" ? 30_000 : 15_000)]);

  return {
    pluginRegistry: registryPage,
    pluginIcon: iconData,
    // Each one not tried yet is connected to, to show how it is and list its tools.
    plugins: async () => {
      const all = await store.list();
      for (const plugin of all) if (!plugins.tried(plugin.id)) void plugins.connect(plugin);
      return all.map((plugin) => plugins.info(plugin));
    },
    addPlugin: async (name, values) => {
      const server = await serverNamed(name);
      const plan = planFor(server);
      if (!plan) throw new Error("This server can’t be added: it has no address, and no package that runs here.");
      const { kind, where, inputs } = plan;
      const about = { name: server.name, title: titleOf(server), description: server.description?.trim() ?? "", icon: iconOf(server) };
      const plugin = await store.add({ ...about, kind, where, inputs }, plan.build(values), values);
      emit("plugins:changed");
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
      const values = { ...(await store.values(id)), ...given };
      await store.setJson(id, "connection", plan.build(values));
      await store.setJson(id, "values", values);
      await plugins.reconnect(plugin);
      return info(id);
    },
    reconnectPlugin: async (id) => {
      await plugins.reconnect(await find(id));
      return info(id);
    },
    removePlugin: async (id) => {
      await plugins.forget(id);
      await store.remove(id);
      emit("plugins:changed");
    },
    setToolPermission: async (id, tool, permission) => {
      await find(id);
      await plugins.setPermission(id, tool, permission);
      return info(id);
    },
    importableServers: async () => (await foundServers()).map(({ key, name, app, alsoIn, where }) => ({ key, name, app, alsoIn, where })),
    importServers: async (keys, wait) => {
      const added = await store.list();
      const imported: SavedPlugin[] = [];
      for (const { key, name, where, transport, headers, env } of await foundServers()) {
        if (!keys.includes(key) || added.some((p) => p.name === key || p.where === where)) continue;
        const kind = transport.kind === "stdio" ? "package" : "remote";
        imported.push(await store.add({ name: key, title: name, description: "", icon: null, kind, where, inputs: [] }, { transport, headers, env }));
      }
      emit("plugins:changed");
      const connecting = imported.map(connected);
      if (wait !== false) await Promise.all(connecting);
      return imported.map((plugin) => plugins.info(plugin));
    },
  } satisfies Partial<Handlers>;
}
