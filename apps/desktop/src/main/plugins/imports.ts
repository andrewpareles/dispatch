import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse as parseJsonc, type ParseError } from "jsonc-parser";
import { parse as parseToml } from "smol-toml";

/** An MCP server set up in another app on this computer. */
export interface FoundServer {
  /** Unique and stable: the app's id and the server's name there, e.g. "claude-code:linear". */
  key: string;
  /** Its name in that app. */
  name: string;
  /** The app, as people call it: "Claude Code", "Claude Desktop", "Codex", "Cursor", "VS Code", "Windsurf", "Gemini CLI", "opencode". */
  app: string;
  transport: { kind: "http" | "sse"; url: string } | { kind: "stdio"; command: string; args: string[] };
  /** Its environment variables and HTTP headers, with their values as that app has them. */
  env: Record<string, string>;
  headers: Record<string, string>;
  /** A stdio server's working folder, if the app gives one. */
  cwd?: string;
  /** The other apps the same server is set up in (same URL, or same command and args), by name. */
  alsoIn: string[];
}

/** A server as an app has it, but for its name. */
type Server = Pick<FoundServer, "transport" | "env" | "headers" | "cwd">;

type Json = Record<string, unknown>;

/** An app that keeps MCP servers in a config file. */
interface App {
  id: string;
  name: string;
  /** Its config file: the first of these that's there and parses. */
  files: (home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv) => string[];
  /** Its tables of servers by name, in that file. */
  tables: (config: Json) => unknown[];
  /** A server from its entry in one; null for one that's turned off, or malformed. */
  server: (entry: unknown, env: NodeJS.ProcessEnv) => Server | null;
}

/** The apps, in the order their servers are listed. */
const APPS: App[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    files: (home) => [path.join(home, ".claude.json")],
    // Its user scope's, then each project's (its local scope's).
    tables: (config) => [config.mcpServers, ...Object.values(isObject(config.projects) ? config.projects : {}).map((project) => isObject(project) && project.mcpServers)],
    server: (entry) => common(entry),
  },
  {
    id: "claude-desktop",
    name: "Claude Desktop",
    files: (home, platform, env) => [path.join(appData(home, platform, env), "Claude", "claude_desktop_config.json")],
    tables: (config) => [config.mcpServers],
    server: (entry) => common(entry),
  },
  {
    id: "codex",
    name: "Codex",
    files: (home, _platform, env) => [path.join(env.CODEX_HOME || path.join(home, ".codex"), "config.toml")],
    tables: (config) => [config.mcp_servers],
    server: codex,
  },
  { id: "cursor", name: "Cursor", files: (home) => [path.join(home, ".cursor", "mcp.json")], tables: (config) => [config.mcpServers], server: (entry) => common(entry) },
  {
    id: "vscode",
    name: "VS Code",
    files: (home, platform, env) => [path.join(appData(home, platform, env), "Code", "User", "mcp.json")],
    tables: (config) => [config.servers],
    server: vscode,
  },
  {
    id: "windsurf",
    name: "Windsurf",
    files: (home) => [path.join(home, ".codeium", "windsurf", "mcp_config.json")],
    tables: (config) => [config.mcpServers],
    server: (entry) => common(entry, { serverUrl: "http", url: "http" }),
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    files: (home) => [path.join(home, ".gemini", "settings.json")],
    tables: (config) => [config.mcpServers],
    server: (entry) => common(entry, { httpUrl: "http", url: "sse" }),
  },
  {
    id: "opencode",
    name: "opencode",
    files: (home) => ["opencode.json", "opencode.jsonc"].map((name) => path.join(home, ".config", "opencode", name)),
    tables: (config) => [config.mcp],
    server: opencode,
  },
];

/** Every server found under `home` (the user's home folder), apps in the order above, the same server once (the first app's, the others in alsoIn); none from an app whose file is missing or can't be read or parsed. */
export async function findServers(home: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<FoundServer[]> {
  const configs = await Promise.all(APPS.map((app) => readConfig(app.files(home, platform, env))));
  const found = new Map<string, FoundServer>();
  const keys = new Set<string>();
  for (const [i, app] of APPS.entries()) {
    const config = configs[i];
    for (const table of config ? app.tables(config) : []) {
      for (const [name, entry] of Object.entries(isObject(table) ? table : {})) {
        const server = app.server(entry, env);
        const key = `${app.id}:${name}`;
        if (!server || keys.has(key)) continue;
        const id = identity(server.transport);
        const same = found.get(id);
        if (!same) {
          keys.add(key);
          found.set(id, { key, name, app: app.name, ...server, alsoIn: [] });
        } else if (same.app !== app.name && !same.alsoIn.includes(app.name)) same.alsoIn.push(app.name);
      }
    }
  }
  return [...found.values()];
}

/** What makes two servers the same: their URL (a trailing slash aside), or their command and args. */
function identity(transport: FoundServer["transport"]): string {
  return transport.kind === "stdio" ? [transport.command, ...transport.args].join("\0") : transport.url.replace(/\/$/, "");
}

/** The first of the files that's there and parses (as TOML, or as JSON with comments) to an object; null for none. */
async function readConfig(files: string[]): Promise<Json | null> {
  for (const file of files) {
    try {
      const text = (await readFile(file, "utf8")).replace(/^﻿/, "");
      const config = file.endsWith(".toml") ? parseToml(text) : jsonc(text);
      if (isObject(config)) return config;
    } catch {
      // Not there, or not readable or parsable: nothing from it.
    }
  }
  return null;
}

/** JSON with comments and trailing commas, as VS Code's own files are; it throws at a mistake, as JSON.parse does. */
function jsonc(text: string): unknown {
  const errors: ParseError[] = [];
  const parsed: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length > 0) throw new SyntaxError("Not JSON.");
  return parsed;
}

/** Where desktop apps keep their settings: Application Support on a Mac, %APPDATA% on Windows, ~/.config elsewhere. */
function appData(home: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string {
  if (platform === "darwin") return path.join(home, "Library", "Application Support");
  if (platform === "win32") return env.APPDATA || path.join(home, "AppData", "Roaming");
  return path.join(home, ".config");
}

/**
 * A server as most apps write one: a command, its args, env and working folder, or a URL and its headers. Its `type` says
 * which (Claude Code's "streamable-http" is http); with none, a command means stdio, and a URL the kind `urls` gives the key
 * it's under. Null for one that's turned off, or malformed.
 */
function common(entry: unknown, urls: Record<string, "http" | "sse"> = { url: "http" }): Server | null {
  if (!isObject(entry) || entry.enabled === false || entry.disabled === true) return null;
  const key = Object.keys(urls).find((name) => entry[name] !== undefined) ?? "url";
  const type = entry.type ?? (entry.command !== undefined ? "stdio" : urls[key]);
  const found = transport(type === "streamable-http" ? "http" : type, entry.command, entry.args, entry[key]);
  if (!found) return null;
  const cwd = found.kind === "stdio" && typeof entry.cwd === "string" ? { cwd: entry.cwd } : {};
  return { transport: found, env: strings(entry.env), headers: strings(entry.headers), ...cwd };
}

/** The transport of a kind, from a command and its args or a URL as an app wrote them; null when they aren't all strings. */
function transport(kind: unknown, command: unknown, args: unknown = [], url: unknown): FoundServer["transport"] | null {
  if (kind === "stdio") return typeof command === "string" && command !== "" && Array.isArray(args) && args.every((arg) => typeof arg === "string") ? { kind, command, args } : null;
  return (kind === "http" || kind === "sse") && typeof url === "string" && url !== "" ? { kind, url } : null;
}

/** Codex's: its headers in `http_headers`, with those it takes from environment variables (a bearer token's among them) that are set. */
function codex(entry: unknown, env: NodeJS.ProcessEnv): Server | null {
  if (!isObject(entry)) return null;
  const found = common({ ...entry, headers: entry.http_headers });
  if (!found || found.transport.kind === "stdio") return found;
  const fromEnv = Object.entries(strings(entry.env_http_headers)).map(([header, name]) => [header, env[name]]);
  const token = typeof entry.bearer_token_env_var === "string" ? env[entry.bearer_token_env_var] : undefined;
  if (token) fromEnv.push(["Authorization", `Bearer ${token}`]);
  return { ...found, headers: { ...found.headers, ...strings(Object.fromEntries(fromEnv)) } };
}

/** VS Code's, but for any whose command or URL has a value it fills in itself ("${input:…}", "${env:…}"), and such env, headers and folders. */
function vscode(entry: unknown): Server | null {
  if (!isObject(entry) || [entry.command, entry.url].some((value) => typeof value === "string" && value.includes("${"))) return null;
  const filled = (values: unknown) => Object.fromEntries(Object.entries(strings(values)).filter(([, value]) => !value.includes("${")));
  return common({ ...entry, env: filled(entry.env), headers: filled(entry.headers), cwd: typeof entry.cwd === "string" && entry.cwd.includes("${") ? undefined : entry.cwd });
}

/** opencode's: a local one's command a list (the command, then its args), its env `environment`; a remote one's a URL. */
function opencode(entry: unknown): Server | null {
  if (!isObject(entry) || (entry.type !== "local" && entry.type !== "remote")) return null;
  const [command, ...args] = Array.isArray(entry.command) ? entry.command : [];
  return common({ ...entry, type: entry.type === "local" ? "stdio" : "http", command, args, env: entry.environment });
}

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The values that are strings, by name. */
function strings(values: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(isObject(values) ? values : {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}
