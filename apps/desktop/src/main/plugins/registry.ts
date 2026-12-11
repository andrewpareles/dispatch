import type { PluginInput, RegistryPage, RegistryServer } from "../../shared/types";
import { curated, curatedNamed, type CuratedServer } from "./curated";

/**
 * The MCP registry the Plugins page searches, past the curated plugins: GitHub's, which serves the official MCP Registry's
 * API and its entries' server.json, sorted by its repositories' stars (or, for checks, the one given).
 */
const REGISTRY = (process.env.DISPATCH_MCP_REGISTRY || "https://api.mcp.github.com").replace(/\/$/, "");

/** An input in server.json: a header, an environment variable, an argument, or a variable in one of their values. */
interface Input {
  name?: string;
  description?: string;
  isRequired?: boolean;
  isSecret?: boolean;
  value?: string;
  default?: string;
  type?: "positional" | "named";
  valueHint?: string;
  variables?: Record<string, Input>;
}

interface Remote {
  type: string;
  url: string;
  headers?: Input[];
  variables?: Record<string, Input>;
}

interface Package {
  registryType: string;
  identifier: string;
  version?: string;
  transport?: { type?: string };
  environmentVariables?: Input[];
  packageArguments?: Input[];
  runtimeArguments?: Input[];
}

/** A registry entry's server.json, as far as the app reads it. */
export interface ServerJson {
  name: string;
  title?: string;
  description?: string;
  version?: string;
  icons?: { src?: string; mimeType?: string; theme?: string }[];
  remotes?: Remote[];
  packages?: Package[];
}

/** How a plugin's server is reached: at an address (OAuth, if it asks), or by running a command on this computer. */
export type Transport = { kind: "http" | "sse"; url: string } | { kind: "stdio"; command: string; args: string[]; cwd?: string };

/** What adding a server makes, given its inputs' values: how it's reached, and the headers or environment it's given. */
export interface Built {
  transport: Transport;
  headers: Record<string, string>;
  env: Record<string, string>;
}

/** How a registry entry is added: its kind, what it needs given, where it is (its address, or command), and what it makes of those. */
export interface AddPlan {
  kind: "remote" | "package";
  inputs: PluginInput[];
  where: string;
  build: (values: Record<string, string>) => Built;
}

/** Entries listed, by name, for adding one: what the page shows is what's added. */
const listed = new Map<string, ServerJson>();

async function get<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${REGISTRY}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new Error("Couldn’t reach the plugin registry.");
  }
  if (!response.ok) throw new Error(`The plugin registry answered ${response.status}.`);
  return (await response.json()) as T;
}

interface Listing {
  servers?: { server?: ServerJson; _meta?: Record<string, { status?: string }> }[];
  metadata?: { nextCursor?: string | null };
}

/**
 * A page of the registry's entries that can be added, searched, but for the curated ones (by name, or address); the next
 * page's cursor.
 */
export async function listServers(search: string, cursor: string | null): Promise<{ servers: ServerJson[]; next: string | null }> {
  const query = new URLSearchParams({ limit: "30" });
  if (search.trim()) query.set("search", search.trim());
  if (cursor) query.set("cursor", cursor);
  const page = await get<Listing>(`/v0.1/servers?${query}`);
  const picked = new Set(curated().flatMap((s) => (s.remotes ?? []).map((r) => r.url)));
  const servers: ServerJson[] = [];
  for (const { server, _meta } of page.servers ?? []) {
    if (!server?.name || _meta?.["io.modelcontextprotocol.registry/official"]?.status === "deleted") continue;
    if (curatedNamed(server.name) || server.remotes?.some((r) => picked.has(r.url))) continue;
    if (!planFor(server) || servers.some((s) => s.name === server.name)) continue;
    listed.set(server.name, server);
    servers.push(server);
  }
  return { servers, next: page.metadata?.nextCursor || null };
}

/**
 * A server by name: a curated one's (unless what was added of it is another `kind`: one added from the registry before it
 * was curated); else a registry entry, as it was listed, else as the registry has it now.
 */
export async function serverNamed(name: string, kind?: AddPlan["kind"]): Promise<ServerJson> {
  const picked = curatedNamed(name);
  if (picked && (!kind || planFor(picked)?.kind === kind)) return picked;
  const known = listed.get(name);
  if (known) return known;
  const { server } = await get<{ server?: ServerJson }>(`/v0.1/servers/${encodeURIComponent(name)}/versions/latest`);
  if (!server?.name) throw new Error(`The registry has no server named ${name}.`);
  return server;
}

/** What it's called: its title, else its name's last part. */
export const titleOf = (server: ServerJson) => server.title?.trim() || server.name.split("/").pop() || server.name;

/**
 * Its icon's address: a curated one's bundled logo ("logo:" and its Simple Icons slug, which the page draws), else an https
 * (or, for checks, local) one; one for any theme first.
 */
export function iconOf(server: ServerJson): string | null {
  const logo = (server as CuratedServer).logo;
  if (logo) return `logo:${logo}`;
  const icons = (server.icons ?? []).filter((icon) => typeof icon.src === "string" && /^https?:\/\//.test(icon.src));
  return (icons.find((icon) => !icon.theme) ?? icons[0])?.src ?? null;
}

/** An entry as the page lists it. */
export function shown(server: ServerJson): RegistryServer {
  const plan = planFor(server)!;
  return {
    name: server.name,
    title: titleOf(server),
    description: server.description?.trim() ?? "",
    icon: iconOf(server),
    add: plan.kind,
    inputs: plan.inputs,
    ...(plan.kind === "package" && { command: plan.where }),
  };
}

/** How it's added: connected to, if it's on the web (streamable HTTP first, then SSE); else its package run, if one runs here. */
export function planFor(server: ServerJson): AddPlan | null {
  const remote = server.remotes?.find((r) => r.type === "streamable-http") ?? server.remotes?.find((r) => r.type === "sse");
  if (remote?.url) return remotePlan(remote);
  for (const pkg of server.packages ?? []) {
    const plan = packagePlan(pkg);
    if (plan) return plan;
  }
  return null;
}

/** The {names} in a value. */
const placeholders = (value: string) => [...value.matchAll(/\{([^{}]+)\}/g)].map((m) => m[1]);

/** Collects what values ask for: their variables, as inputs, once each. */
class Inputs {
  readonly list: PluginInput[] = [];
  private defaults = new Map<string, string>();

  add(input: PluginInput, fallback?: string) {
    if (this.list.some((i) => i.id === input.id)) return;
    this.list.push(input);
    if (fallback !== undefined) this.defaults.set(input.id, fallback);
  }

  /** A value's {variables}, each an input: as declared, else as the value it's in says. */
  variablesOf(value: string, declared: Record<string, Input> | undefined, of: Input) {
    for (const name of placeholders(value)) {
      const v = declared?.[name] ?? {};
      this.add({ id: `var:${name}`, name, description: v.description ?? of.description ?? "", secret: v.isSecret ?? of.isSecret ?? false, required: v.isRequired ?? of.isRequired ?? true }, v.default);
    }
  }

  /** The value given for an input, or its default; "" for neither. */
  value(values: Record<string, string>, id: string): string {
    return values[id]?.trim() || this.defaults.get(id) || "";
  }

  /** Throws for a required one not given. */
  check(values: Record<string, string>) {
    const missing = this.list.find((i) => i.required && !this.value(values, i.id));
    if (missing) throw new Error(`${missing.name} is needed.`);
  }

  /** A value with its variables filled in; null if one of them isn't given. */
  fill(template: string, values: Record<string, string>): string | null {
    let empty = false;
    const filled = template.replace(/\{([^{}]+)\}/g, (_, name: string) => {
      const value = this.value(values, `var:${name}`);
      if (!value) empty = true;
      return value;
    });
    return empty ? null : filled;
  }
}

function remotePlan(remote: Remote): AddPlan {
  const inputs = new Inputs();
  inputs.variablesOf(remote.url, remote.variables, { isRequired: true });
  const templated: [string, string][] = [];
  for (const header of remote.headers ?? []) {
    if (!header.name) continue;
    if (header.value) {
      inputs.variablesOf(header.value, header.variables, header);
      templated.push([header.name, header.value]);
    } else {
      inputs.add({ id: `header:${header.name}`, name: header.name, description: header.description ?? "", secret: header.isSecret ?? false, required: header.isRequired ?? false }, header.default);
    }
  }
  return {
    kind: "remote",
    inputs: inputs.list,
    where: remote.url,
    build(values) {
      inputs.check(values);
      const url = inputs.fill(remote.url, values);
      if (!url || !/^https?:\/\//.test(url)) throw new Error("That address isn’t a web address.");
      const headers: Record<string, string> = {};
      for (const [name, template] of templated) {
        const value = inputs.fill(template, values);
        if (value) headers[name] = value;
      }
      for (const input of inputs.list) {
        const value = inputs.value(values, input.id);
        if (input.id.startsWith("header:") && value) headers[input.name] = value;
      }
      return { transport: { kind: remote.type === "sse" ? "sse" : "http", url }, headers, env: {} };
    },
  };
}

/** What runs a package of each kind. */
const RUNNERS: Record<string, string> = { npm: "npx", pypi: "uvx", oci: "docker" };

function packagePlan(pkg: Package): AddPlan | null {
  const runner = RUNNERS[pkg.registryType];
  if (!runner || !pkg.identifier || (pkg.transport?.type && pkg.transport.type !== "stdio")) return null;
  const inputs = new Inputs();
  const fixedEnv: [string, string][] = [];
  for (const variable of pkg.environmentVariables ?? []) {
    if (!variable.name) continue;
    if (variable.value) {
      inputs.variablesOf(variable.value, variable.variables, variable);
      fixedEnv.push([variable.name, variable.value]);
    } else {
      inputs.add({ id: `env:${variable.name}`, name: variable.name, description: variable.description ?? "", secret: variable.isSecret ?? false, required: variable.isRequired ?? false }, variable.default);
    }
  }
  // An argument: a named one's name, then its value (if it has one); a positional one's value. One whose value isn't
  // written, and has no default, is asked for if it's required, else left out.
  const argument = (arg: Input, i: number): string[] => {
    const value = arg.value ?? arg.default;
    if (value !== undefined) inputs.variablesOf(value, arg.variables, arg);
    if (arg.type === "named") return arg.name ? [arg.name, ...(value !== undefined ? [value] : [])] : [];
    if (value !== undefined) return [value];
    if (!arg.isRequired) return [];
    const name = arg.valueHint || arg.name || `argument ${i + 1}`;
    inputs.add({ id: `var:${name}`, name, description: arg.description ?? "", secret: arg.isSecret ?? false, required: true });
    return [`{${name}}`];
  };
  const runtime = (pkg.runtimeArguments ?? []).flatMap(argument);
  const after = (pkg.packageArguments ?? []).flatMap(argument);
  const version = pkg.version && pkg.version !== "latest" ? pkg.version : null;
  const envNames = [...fixedEnv.map(([name]) => name), ...inputs.list.filter((i) => i.id.startsWith("env:")).map((i) => i.name)];
  let argv: string[];
  if (pkg.registryType === "npm") argv = ["npx", "-y", ...runtime, version ? `${pkg.identifier}@${version}` : pkg.identifier, ...after];
  else if (pkg.registryType === "pypi") argv = ["uvx", ...runtime, version && !runtime.includes("--from") ? `${pkg.identifier}==${version}` : pkg.identifier, ...after];
  else {
    // An image named with its tag or digest already is run as it's named.
    const tagged = /[:@][^/]*$/.test(pkg.identifier);
    argv = ["docker", "run", "-i", "--rm", ...envNames.flatMap((name) => ["-e", name]), ...runtime, tagged || !version ? pkg.identifier : `${pkg.identifier}:${version}`, ...after];
  }
  return {
    kind: "package",
    inputs: inputs.list,
    where: commandLine(argv),
    build(values) {
      inputs.check(values);
      const filled = argv.map((arg) => inputs.fill(arg, values));
      if (filled.some((arg) => arg === null)) throw new Error("A value the command needs isn’t given.");
      const env: Record<string, string> = {};
      for (const [name, template] of fixedEnv) {
        const value = inputs.fill(template, values);
        if (value) env[name] = value;
      }
      for (const input of inputs.list) {
        const value = inputs.value(values, input.id);
        if (input.id.startsWith("env:") && value) env[input.name] = value;
      }
      const [command, ...args] = filled as string[];
      return { transport: { kind: "stdio", command, args }, headers: {}, env };
    },
  };
}

/** A command as a shell would take it: each argument with anything a shell reads in it quoted. */
export function commandLine(argv: string[]): string {
  return argv.map((arg) => (/^[\w@%+=:,./{}-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`)).join(" ");
}

/**
 * A page as the Plugins page lists it: first the curated plugins (searched, those that match); then, searched, the
 * registry's, a page at a time. Not searched, the curated ones are all (the registry isn't read).
 */
export async function registryPage(search: string, cursor: string | null): Promise<RegistryPage> {
  const words = search.trim().toLowerCase();
  const picked =
    cursor === null ? curated().filter((server) => !words || [server.name, server.title ?? "", server.description ?? ""].some((text) => text.toLowerCase().includes(words))) : [];
  if (!words) return { servers: picked.map((server) => shown(server)), next: null };
  const { servers, next } = await listServers(search, cursor);
  return { servers: [...picked, ...servers].map((server) => shown(server)), next };
}

/** Icons read, by address, as data: URLs (null: unreadable). */
const icons = new Map<string, Promise<string | null>>();

/** An icon as a data: URL, for the page (which loads no images from the web): a small image of a kind it shows, else null. */
export function iconData(url: string): Promise<string | null> {
  if (!/^https?:\/\//.test(url)) return Promise.resolve(null);
  let icon = icons.get(url);
  if (!icon) {
    icon = (async () => {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        const type = response.headers.get("content-type")?.split(";")[0].trim() ?? "";
        if (!response.ok || !/^image\/(png|svg\+xml|jpeg|webp|gif|x-icon|vnd\.microsoft\.icon)$/.test(type)) return null;
        const bytes = Buffer.from(await response.arrayBuffer());
        return bytes.length > 512 * 1024 ? null : `data:${type};base64,${bytes.toString("base64")}`;
      } catch {
        return null;
      }
    })();
    icons.set(url, icon);
  }
  return icon;
}
