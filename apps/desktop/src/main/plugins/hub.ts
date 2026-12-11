import { createHash, randomUUID } from "node:crypto";
import type { MCPClient } from "@ai-sdk/mcp";
import type { Tool, ToolSet } from "ai";
import type { PluginInfo, PluginStatus, PluginTool, ToolPermission } from "../../shared/types";
import { listenForCallback, PluginOAuth, type SignInSession } from "./auth";
import type { Built } from "./registry";
import type { PluginStore, SavedPlugin } from "./store";

/** A tool as its server lists it, as far as the app reads it. */
interface ToolDefinition {
  name: string;
  title?: string;
  description?: string;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean };
}

/** A plugin's server, connected: its tools, and the replies using it. */
interface Live {
  client: MCPClient;
  definitions: ToolDefinition[];
  /** The AI SDK's tools made from them, by their names. */
  tools: ToolSet;
  users: number;
  /** With no reply using it, when it's closed. */
  idle: NodeJS.Timeout | null;
}

/** How long a server's kept connected with no reply using it. */
const IDLE = 5 * 60_000;
/** How long a reply waits for a plugin's server before it goes on without it (it keeps connecting, for the next). */
const READY_WAIT = 10_000;
/** How long connecting may take: a package's first run downloads it. */
const CONNECT_TIMEOUT = { remote: 30_000, package: 180_000 };
/** How long after failing a plugin's left out of replies before one tries it again. */
const RETRY_AFTER = 60_000;

/** Asks the user whether a plugin's tool call may run: no, yes, or from now on ("always"). */
export type Approver = (toolCallId: string, tool: string, summary: string) => Promise<boolean | "always">;

/** What one try at connecting came to. */
type Attempt = { client: MCPClient } | { signIn: true } | { turnedAway: true } | { error: string };

/** Unless the user's chosen, a tool runs without asking only if it says it only reads. */
const defaultPermission = (tool: ToolDefinition): ToolPermission => (tool.annotations?.readOnlyHint === true ? "allow" : "ask");

const titleOf = (tool: ToolDefinition) => tool.title || tool.annotations?.title || tool.name;

/** A tool's name for the model: its plugin's and its own, in what providers take (64 of letters, digits, _ and -). */
export function modelName(pluginId: string, tool: string): string {
  const name = `mcp__${pluginId}__${tool}`.replace(/[^A-Za-z0-9_-]/g, "_");
  if (name.length <= 64) return name;
  return `${name.slice(0, 57)}_${createHash("sha1").update(name).digest("hex").slice(0, 6)}`;
}

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.();
      reject(Object.assign(new Error("It took too long to answer."), { name: "TimeoutError" }));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Why connecting failed, in a line: what the error says, made plain where it's one of the usual ones. */
function reason(error: unknown, built: Built): string {
  const err = error as { code?: string; message?: string; cause?: unknown } | undefined;
  const cause = (err?.cause ?? null) as { code?: string; message?: string } | null;
  const code = err?.code ?? cause?.code;
  const message = String(err?.message ?? error);
  if (built.transport.kind === "stdio" && (code === "ENOENT" || /ENOENT/.test(message))) return `${built.transport.command} isn’t installed on this computer.`;
  if (built.transport.kind !== "stdio") {
    const host = new URL(built.transport.url).host;
    if (code === "ECONNREFUSED" || code === "ENOTFOUND" || /fetch failed|ECONNREFUSED|ENOTFOUND/.test(message)) return `Couldn’t reach ${host}.`;
  }
  if (/connection closed|closed before|not connected/i.test(message) && built.transport.kind === "stdio") return "Its command stopped before it was ready. Run it in a terminal to see why.";
  return message.replace(/^MCP(?:Client)?Error: /, "") || "It couldn’t be reached.";
}

/**
 * The plugins' servers: connecting to them (signing in, if they ask, in the browser), keeping each connected while replies
 * use it and a while after, and their tools for a reply, each asking the user first unless it's allowed.
 */
export class PluginHub {
  private readonly live = new Map<string, Live>();
  private readonly pending = new Map<string, Promise<Live | null>>();
  private readonly statuses = new Map<string, PluginStatus>();
  private readonly signIns = new Map<string, AbortController>();
  /** When each one last failed. */
  private readonly failedAt = new Map<string, number>();
  /** Packages' transports, whose processes stop as the app quits. */
  private readonly running = new Set<{ close: () => Promise<void> }>();

  constructor(
    private readonly store: PluginStore,
    /** Tells the windows a plugin changed. */
    private readonly changed: () => void,
    /** Opens a page in the user's browser. */
    private readonly openBrowser: (url: string) => Promise<void>,
    /** The environment a package's command runs with: the user's shell's. */
    private readonly env: () => Promise<Record<string, string>>,
  ) {}

  private setStatus(id: string, status: PluginStatus | null): void {
    if (status) this.statuses.set(id, status);
    else this.statuses.delete(id);
    if (status?.state === "failed") this.failedAt.set(id, Date.now());
    this.changed();
  }

  /**
   * Whether a reply tries it: not while it waits on the user (to sign in, or for keys), nor for a while after it failed, so
   * one that's broken doesn't hold every reply up.
   */
  private worthTrying(id: string): boolean {
    if (this.live.has(id)) return true;
    const state = this.statuses.get(id)?.state;
    if (state === "sign-in" || state === "signing-in" || state === "keys") return false;
    return state !== "failed" || Date.now() - (this.failedAt.get(id) ?? 0) > RETRY_AFTER;
  }

  /** As the Plugins page shows it. */
  info(plugin: SavedPlugin): PluginInfo {
    const live = this.live.get(plugin.id);
    const status: PluginStatus = live
      ? {
          state: "connected",
          tools: live.definitions.map((tool): PluginTool => ({ name: tool.name, title: titleOf(tool), description: tool.description ?? "", permission: plugin.tools[tool.name] ?? defaultPermission(tool) })),
        }
      : (this.statuses.get(plugin.id) ?? { state: "connecting" });
    return { id: plugin.id, name: plugin.name, title: plugin.title, description: plugin.description, icon: plugin.icon, kind: plugin.kind, where: plugin.where, status };
  }

  /** Whether it's been tried since the app started (or since it last changed). */
  tried(id: string): boolean {
    return this.live.has(id) || this.pending.has(id) || this.statuses.has(id);
  }

  /** Its server connected, from before or now; null if it can't be, its status saying why. */
  connect(plugin: SavedPlugin): Promise<Live | null> {
    const live = this.live.get(plugin.id);
    if (live) return Promise.resolve(live);
    // Being signed in to: that connects it.
    if (this.signIns.has(plugin.id)) return Promise.resolve(null);
    let pending = this.pending.get(plugin.id);
    if (!pending) {
      if (!this.signIns.has(plugin.id)) this.setStatus(plugin.id, { state: "connecting" });
      pending = this.attempt(plugin, null)
        .then((attempt) => this.settle(plugin, attempt))
        .finally(() => this.pending.delete(plugin.id));
      this.pending.set(plugin.id, pending);
    }
    return pending;
  }

  /** Closes it, if it's connected, and tries again. */
  async reconnect(plugin: SavedPlugin): Promise<Live | null> {
    await this.close(plugin.id);
    this.statuses.delete(plugin.id);
    return this.connect(plugin);
  }

  /**
   * A try at connecting, signing in (`session`) or not. An address that doesn't take streamable HTTP is tried with SSE
   * (`sse`), as other apps' settings don't always say which it takes; a server that refuses the protocol version asked for,
   * with a plain initialize and no version discovery first (`legacy`): some (Mastra's docs server) take discovery as a
   * switch to the newest version, then refuse the rest.
   */
  private async attempt(plugin: SavedPlugin, session: SignInSession | null, finish?: (transport: { finishAuth: (code: string) => Promise<void> }) => Promise<void>, sse = false, legacy = false): Promise<Attempt> {
    let built: Built;
    try {
      built = await this.store.connection(plugin.id);
    } catch (error) {
      return { error: (error as Error).message };
    }
    if (sse && built.transport.kind === "http") built = { ...built, transport: { kind: "sse", url: built.transport.url } };
    const oauth = built.transport.kind === "stdio" ? null : new PluginOAuth(plugin.id, this.store, session);
    let turnedAway = false;
    let transport: { close: () => Promise<void>; finishAuth?: (code: string) => Promise<void> } | undefined;
    try {
      if (built.transport.kind === "stdio") {
        const { StdioMCPTransport } = await import("@ai-sdk/mcp/mcp-stdio");
        const { command, args, cwd } = built.transport;
        const stdio = new StdioMCPTransport({ command, args, cwd, env: { ...(await this.env()), ...built.env }, stderr: "ignore" });
        const close = stdio.close.bind(stdio);
        stdio.close = () => (this.running.delete(stdio), close());
        this.running.add(stdio);
        transport = stdio;
      } else {
        const url = new URL(built.transport.url);
        // Its server's own 401s: it turned the app away (with no sign-in that works, its keys are wanted).
        const watched = async (to: string | URL, init?: RequestInit) => {
          const response = await fetch(to, init);
          if (response.status === 401 && new URL(String(to)).href === url.href) turnedAway = true;
          return response;
        };
        const options = { authProvider: oauth ?? undefined, requestInit: { headers: built.headers }, fetch: watched };
        if (built.transport.kind === "sse") {
          const { SSEClientTransport } = await import("@modelcontextprotocol/sdk/client/sse.js");
          transport = new SSEClientTransport(url, options);
        } else {
          const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
          transport = new StreamableHTTPClientTransport(url, options);
        }
      }
      const { createMCPClient } = await import("@ai-sdk/mcp");
      const client = await withTimeout(
        createMCPClient({ transport: transport as Parameters<typeof createMCPClient>[0]["transport"], clientName: "Dispatch", onUncaughtError: () => {}, protocolVersionDiscovery: !legacy }),
        CONNECT_TIMEOUT[plugin.kind],
        () => void transport?.close().catch(() => {}),
      );
      return { client };
    } catch (error) {
      const signing = transport?.finishAuth ? (transport as { finishAuth: (code: string) => Promise<void> }) : null;
      if (oauth?.needsSignIn && session && finish && signing) {
        // Sent to sign in: once the browser's back with its code, the code's exchanged for tokens, and the app connects with them.
        try {
          await finish(signing);
        } catch (failed) {
          if ((failed as Error).name === "AbortError") throw failed;
          return { error: reason(failed, built) };
        } finally {
          await transport?.close().catch(() => {});
        }
        return this.attempt(plugin, null);
      }
      if (oauth?.needsSignIn) return { signIn: true };
      if (turnedAway) return { turnedAway: true };
      const status = (error as { code?: unknown; cause?: { code?: unknown } }).code ?? (error as { cause?: { code?: unknown } }).cause?.code;
      if (!sse && built.transport.kind === "http" && (status === 404 || status === 405 || /HTTP (404|405)|Not Found|Method Not Allowed/.test(String((error as Error).message)))) return this.attempt(plugin, session, finish, true);
      if (!legacy && /protocol version/i.test(String((error as Error).message))) return this.attempt(plugin, session, finish, sse, true);
      return { error: reason(error, built) };
    }
  }

  /** What an attempt comes to: connected, with its tools listed; or its status saying why not. */
  private async settle(plugin: SavedPlugin, attempt: Attempt): Promise<Live | null> {
    if ("client" in attempt) {
      try {
        return await this.adopt(plugin, attempt.client);
      } catch (error) {
        await attempt.client.close().catch(() => {});
        this.setStatus(plugin.id, { state: "failed", error: `It connected, but its tools couldn’t be listed: ${(error as Error).message}` });
        return null;
      }
    }
    if ("signIn" in attempt) this.setStatus(plugin.id, { state: "sign-in" });
    else if ("turnedAway" in attempt) {
      // No sign-in it offers works for the app: keys it takes, if it says it takes any; else it only signs in apps registered
      // with it, which Dispatch isn't.
      const keys = plugin.inputs.filter((input) => input.secret && !input.id.startsWith("env:"));
      const given = JSON.parse((await this.store.read(plugin.id, "values")) ?? "{}") as Record<string, string>;
      this.setStatus(
        plugin.id,
        keys.length > 0
          ? { state: "keys", inputs: keys, ...(keys.some((key) => given[key.id]) && { error: "Its server didn’t take the key given." }) }
          : { state: "failed", error: "Its server turned Dispatch away: its sign-in only takes apps registered with it." },
      );
    } else this.setStatus(plugin.id, { state: "failed", error: attempt.error });
    return null;
  }

  private async adopt(plugin: SavedPlugin, client: MCPClient): Promise<Live> {
    const definitions: ToolDefinition[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools(cursor ? { params: { cursor } } : undefined);
      definitions.push(...(page.tools as ToolDefinition[]));
      cursor = page.nextCursor;
    } while (cursor && definitions.length < 1000);
    const tools = client.toolsFromDefinitions({ tools: definitions } as Parameters<MCPClient["toolsFromDefinitions"]>[0]) as ToolSet;
    await this.close(plugin.id);
    const live: Live = { client, definitions, tools, users: 0, idle: null };
    this.live.set(plugin.id, live);
    this.release(plugin.id, live, 0);
    this.setStatus(plugin.id, null);
    return live;
  }

  /** One use of it fewer: with none left, it's closed once it's gone unused a while. */
  private release(id: string, live: Live, uses = 1): void {
    live.users -= uses;
    if (live.users > 0) return;
    if (live.idle) clearTimeout(live.idle);
    live.idle = setTimeout(() => {
      if (this.live.get(id) === live && live.users <= 0) void this.close(id);
    }, IDLE);
    live.idle.unref?.();
  }

  /** Closes its connection (and, a package, stops it). */
  async close(id: string): Promise<void> {
    const live = this.live.get(id);
    if (!live) return;
    this.live.delete(id);
    if (live.idle) clearTimeout(live.idle);
    await live.client.close().catch(() => {});
  }

  /** As the app quits: sign-ins stopped, and packages' processes, at once; then the connections closed. */
  async closeAll(): Promise<void> {
    for (const controller of this.signIns.values()) controller.abort();
    for (const transport of [...this.running]) void transport.close().catch(() => {});
    await Promise.all([...this.live.keys()].map((id) => this.close(id)));
  }

  /** It's been taken out: closed, and forgotten. */
  async forget(id: string): Promise<void> {
    this.signIns.get(id)?.abort();
    await this.close(id);
    this.statuses.delete(id);
  }

  /**
   * Signs in to its server: its authorization server's page opens in the browser, which comes back to the app with a code
   * that's exchanged for tokens (kept, and refreshed as they run out). Resolves once it's connected; rejects with an
   * AbortError if it's cancelled.
   */
  async signIn(plugin: SavedPlugin): Promise<void> {
    this.signIns.get(plugin.id)?.abort();
    const controller = new AbortController();
    this.signIns.set(plugin.id, controller);
    await this.close(plugin.id);
    this.setStatus(plugin.id, { state: "signing-in" });
    let callback: Awaited<ReturnType<typeof listenForCallback>> | null = null;
    try {
      callback = await listenForCallback();
      const session: SignInSession = { redirectUrl: callback.redirectUrl, state: randomUUID(), open: (url) => this.openBrowser(url.href) };
      const back = callback;
      const attempt = await this.attempt(plugin, session, async (transport) => transport.finishAuth(await back.code(session.state, controller.signal)));
      if (controller.signal.aborted) throw Object.assign(new Error("Signing in was cancelled."), { name: "AbortError" });
      const live = await this.settle(plugin, attempt);
      if (!live) throw new Error(this.statuses.get(plugin.id)?.state === "failed" ? (this.statuses.get(plugin.id) as { error: string }).error : "Couldn’t sign in.");
    } catch (error) {
      if ((error as Error).name === "AbortError") this.setStatus(plugin.id, { state: "sign-in" });
      else if (this.statuses.get(plugin.id)?.state === "signing-in") this.setStatus(plugin.id, { state: "failed", error: (error as Error).message });
      throw error;
    } finally {
      callback?.close();
      if (this.signIns.get(plugin.id) === controller) this.signIns.delete(plugin.id);
    }
  }

  cancelSignIn(id: string): void {
    this.signIns.get(id)?.abort();
  }

  /**
   * The plugins' tools for a reply, each named for its plugin, asking first (`approve`) unless the user allowed it, or it
   * only reads and they haven't said otherwise. A plugin whose server isn't ready soon is left out of this reply. `release`
   * once the reply's done with them.
   */
  async forReply(approve: Approver, signal: AbortSignal): Promise<{ tools: ToolSet; release: () => void }> {
    const plugins = (await this.store.list()).filter((plugin) => this.worthTrying(plugin.id));
    const used: [string, Live][] = [];
    const tools: ToolSet = {};
    await Promise.all(
      plugins.map(async (plugin) => {
        const live = await withTimeout(this.connect(plugin), READY_WAIT).catch(() => null);
        if (!live || signal.aborted) return;
        live.users++;
        if (live.idle) clearTimeout(live.idle);
        used.push([plugin.id, live]);
        for (const definition of live.definitions) {
          const original = live.tools[definition.name] as Tool<unknown, unknown> | undefined;
          if (!original?.execute) continue;
          const run = original.execute;
          const title = `${plugin.title}: ${titleOf(definition)}`;
          const name = modelName(plugin.id, definition.name);
          tools[name] = {
            ...original,
            title,
            execute: async (input, options) => {
              const now = await this.store.get(plugin.id);
              if (!now) throw new Error(`The ${plugin.title} plugin was taken out.`);
              if ((now.tools[definition.name] ?? defaultPermission(definition)) === "ask") {
                const answer = await approve(options.toolCallId, name, `${title} ${JSON.stringify(input ?? {}).slice(0, 300)}`);
                if (!answer) throw new Error("The user declined this.");
                if (answer === "always") await this.setPermission(plugin.id, definition.name, "allow");
              }
              try {
                return await run(input, options);
              } catch (error) {
                // The connection broke (a tool's own failure comes back as its result): the next reply connects again.
                if (this.live.get(plugin.id) === live && (error as Error).name !== "AbortError") void this.close(plugin.id).then(() => this.setStatus(plugin.id, null));
                throw error;
              }
            },
          } as Tool;
        }
      }),
    );
    return { tools, release: () => used.forEach(([id, live]) => this.release(id, live)) };
  }

  async setPermission(id: string, tool: string, permission: ToolPermission): Promise<void> {
    await this.store.update(id, (plugin) => {
      plugin.tools[tool] = permission;
    });
    this.changed();
  }
}
