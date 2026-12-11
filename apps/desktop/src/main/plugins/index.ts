import { app, BrowserWindow, ipcMain, shell } from "electron";
import os from "node:os";
import type { ImportableServer, PluginInfo, ToolPermission } from "../../shared/types";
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
export function registerPluginsIpc(dir: string): void {
  const store = new PluginStore(dir, mock ? fakeEncryptor : safeStorageEncryptor);
  const changed = () => {
    for (const win of BrowserWindow.getAllWindows()) win.webContents.send("plugins:changed");
  };
  const env = async () => (mock ? Object.fromEntries(Object.entries(process.env).filter((e): e is [string, string] => e[1] !== undefined)) : shellEnv());
  hub = new PluginHub(store, changed, (url) => shell.openExternal(url), env);
  const plugins = hub;
  app.on("will-quit", () => void plugins.closeAll());

  const find = async (id: unknown) => {
    const plugin = await store.get(String(id));
    if (!plugin) throw new Error("That plugin isn’t added.");
    return plugin;
  };
  /** As it is now, read again. */
  const info = async (id: string): Promise<PluginInfo> => plugins.info(await find(id));
  const values = (given: unknown): Record<string, string> =>
    given && typeof given === "object" ? Object.fromEntries(Object.entries(given).filter((e): e is [string, string] => typeof e[1] === "string")) : {};

  ipcMain.handle("plugins:registry", (_event, search: unknown, cursor: unknown) => registryPage(typeof search === "string" ? search : "", typeof cursor === "string" ? cursor : null));

  ipcMain.handle("plugins:icon", (_event, url: unknown) => (typeof url === "string" ? iconData(url) : null));

  // Listed, each one not tried yet is connected to, to show how it is and list its tools.
  ipcMain.handle("plugins:list", async () => {
    const all = await store.list();
    for (const plugin of all) if (!plugins.tried(plugin.id)) void plugins.connect(plugin);
    return all.map((plugin) => plugins.info(plugin));
  });

  ipcMain.handle("plugins:add", async (_event, name: unknown, given: unknown) => {
    const server = await serverNamed(String(name));
    const plan = planFor(server);
    if (!plan) throw new Error("This server can’t be added: it has no address, and no package that runs here.");
    const typed = values(given);
    const built = plan.build(typed);
    const plugin = await store.add(
      { name: server.name, title: titleOf(server), description: server.description?.trim() ?? "", icon: iconOf(server), kind: plan.kind, where: plan.where, transport: built.transport.kind, inputs: plan.inputs },
      built,
    );
    await store.secret(plugin.id, "values", JSON.stringify(typed));
    changed();
    // Connected (or found to need signing in) before it's shown added; a package's first run, which may download it a while,
    // goes on after.
    await Promise.race([plugins.connect(plugin), new Promise((resolve) => setTimeout(resolve, plan.kind === "remote" ? 30_000 : 15_000))]);
    return info(plugin.id);
  });

  ipcMain.handle("plugins:sign-in", async (_event, id: unknown) => {
    await plugins.signIn(await find(id));
    return info(String(id));
  });

  ipcMain.handle("plugins:cancel-sign-in", (_event, id: unknown) => plugins.cancelSignIn(String(id)));

  ipcMain.handle("plugins:keys", async (_event, id: unknown, given: unknown) => {
    const plugin = await find(id);
    const plan = planFor(await serverNamed(plugin.name, plugin.kind));
    if (!plan) throw new Error("This server can’t be added any more.");
    const merged = { ...(JSON.parse((await store.read(plugin.id, "values")) ?? "{}") as Record<string, string>), ...values(given) };
    await store.setConnection(plugin.id, plan.build(merged));
    await store.secret(plugin.id, "values", JSON.stringify(merged));
    await plugins.reconnect(plugin);
    return info(plugin.id);
  });

  ipcMain.handle("plugins:reconnect", async (_event, id: unknown) => {
    await plugins.reconnect(await find(id));
    return info(String(id));
  });

  ipcMain.handle("plugins:remove", async (_event, id: unknown) => {
    await plugins.forget(String(id));
    await store.remove(String(id));
    changed();
  });

  ipcMain.handle("plugins:permission", async (_event, id: unknown, tool: unknown, permission: unknown) => {
    if (permission !== "allow" && permission !== "ask") throw new Error("Unknown permission.");
    await plugins.setPermission((await find(id)).id, String(tool), permission as ToolPermission);
    return info(String(id));
  });

  ipcMain.handle("plugins:importable", async (): Promise<ImportableServer[]> =>
    (await foundServers()).map((server) => ({ key: server.key, name: server.name, app: server.app, alsoIn: server.alsoIn, where: whereOf(server) })),
  );

  ipcMain.handle("plugins:import", async (_event, keys: unknown, wait: unknown) => {
    const wanted = new Set(Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string") : []);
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
    // Each connected (or found to need signing in) before it's shown added, a while at most; unless it's not to be waited for.
    const connecting = imported.map((plugin) => Promise.race([plugins.connect(plugin), new Promise((resolve) => setTimeout(resolve, plugin.kind === "remote" ? 30_000 : 15_000))]));
    if (wait !== false) await Promise.all(connecting);
    return imported.map((plugin) => plugins.info(plugin));
  });
}
