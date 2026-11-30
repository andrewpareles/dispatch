import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { readJson } from "../store";

/** A model as the app keeps it from the catalog. */
export interface CatalogModel {
  name: string;
  /** When it came out, as "YYYY-MM-DD". */
  released?: string;
  /** The efforts it takes, as models.dev names them. */
  efforts?: string[];
  /** This model's own package or address, where it isn't its provider's. */
  npm?: string;
  api?: string;
  /** The most tokens it writes in a reply. */
  output?: number;
  /** The most tokens a request to it can be: its input limit, as far as its context limit (OpenCode's reading); unknown, none. */
  window?: number;
}

/** A provider as models.dev lists it (https://models.dev, MIT; the catalog OpenCode uses). */
export interface CatalogProvider {
  id: string;
  name: string;
  /** Environment variables it takes its key from, and any parts of its address. */
  env: string[];
  /** The AI SDK package that talks to it. */
  npm: string;
  /** Its API's address, for packages that take one; `${VAR}` parts come from what the user typed, or the environment. */
  api?: string;
  models: Record<string, CatalogModel>;
}

export type Catalog = Record<string, CatalogProvider>;

const SOURCE = "https://models.dev/api.json";
/** How long a fetched catalog is used before it's fetched again, in the background. */
const FRESH_MS = 60 * 60_000;
/** The shape it's kept in; one kept in another is fetched again, in the background. */
const VERSION = 3;
/** After a fetch fails, how long until the next try. */
const RETRY_MS = 5 * 60_000;

/** Providers that only sign in with an app of their maker's (GitHub's for Copilot): not offered. */
const UNOFFERED = new Set(["github-copilot"]);

interface RawModel {
  name?: unknown;
  release_date?: unknown;
  tool_call?: unknown;
  type?: unknown;
  status?: unknown;
  modalities?: { output?: unknown };
  limit?: { output?: unknown; context?: unknown; input?: unknown };
  reasoning_options?: unknown;
  provider?: { npm?: unknown; api?: unknown };
}

const text = (value: unknown) => (typeof value === "string" ? value : undefined);
const positive = (value: unknown) => (typeof value === "number" && value > 0 ? value : undefined);

/** A model's window: its input limit, capped at its context limit; with one of them, that one. */
function windowOf(limit: RawModel["limit"]): { window?: number } {
  const [input, context] = [positive(limit?.input), positive(limit?.context)];
  const window = input !== undefined && context !== undefined ? Math.min(input, context) : (input ?? context);
  return window === undefined ? {} : { window };
}

/** Only what the app uses: the providers it has a package for, with their chat models that call tools. */
export function trim(raw: unknown, packages: ReadonlySet<string>): Catalog {
  const catalog: Catalog = {};
  if (!raw || typeof raw !== "object") return catalog;
  for (const [id, entry] of Object.entries(raw as Record<string, Record<string, unknown>>)) {
    const name = text(entry?.name);
    const npm = text(entry?.npm);
    if (!name || !npm || !packages.has(npm) || UNOFFERED.has(id)) continue;
    const models: Record<string, CatalogModel> = {};
    for (const [modelId, m] of Object.entries((entry.models ?? {}) as Record<string, RawModel>)) {
      if (!m || m.tool_call !== true || (m.type !== undefined && m.type !== "chat") || m.status === "deprecated") continue;
      if (Array.isArray(m.modalities?.output) && !m.modalities.output.includes("text")) continue;
      const own = text(m.provider?.npm);
      if (own && !packages.has(own)) continue;
      const efforts = Array.isArray(m.reasoning_options)
        ? (m.reasoning_options as { type?: unknown; values?: unknown }[]).find((o) => o?.type === "effort" && Array.isArray(o.values))?.values
        : undefined;
      models[modelId] = {
        name: text(m.name) ?? modelId,
        ...(text(m.release_date) && { released: text(m.release_date) }),
        ...(Array.isArray(efforts) && { efforts: efforts.filter((e): e is string => typeof e === "string") }),
        ...(own && { npm: own }),
        ...(text(m.provider?.api) && { api: text(m.provider?.api) }),
        ...(typeof m.limit?.output === "number" && m.limit.output > 0 && { output: m.limit.output }),
        ...windowOf(m.limit),
      };
    }
    if (Object.keys(models).length === 0) continue;
    const env = Array.isArray(entry.env) ? entry.env.filter((e): e is string => typeof e === "string") : [];
    catalog[id] = { id, name, env, npm, ...(text(entry.api) && { api: text(entry.api) }), models };
  }
  return catalog;
}

interface Saved {
  fetchedAt: number;
  catalog: Catalog;
  version?: number;
}

/**
 * models.dev's catalog, kept in `file`: fetched when there's none, then again in the background
 * once it's an hour old. `fixture` (for checks) is read instead, and nothing is fetched; offline,
 * nothing is either.
 */
export class ModelCatalog {
  private current: Promise<Catalog> | null = null;
  private fetchedAt = 0;
  private fetching: Promise<Catalog | null> | null = null;

  constructor(
    private readonly file: string,
    private readonly packages: ReadonlySet<string>,
    private readonly source: { fixture?: string; offline: boolean },
  ) {}

  async get(): Promise<Catalog> {
    this.current ??= this.load();
    const catalog = await this.current;
    if (this.fetches() && Date.now() - this.fetchedAt > FRESH_MS) void this.fetch();
    return catalog;
  }

  private fetches(): boolean {
    return !this.source.fixture && !this.source.offline;
  }

  private async load(): Promise<Catalog> {
    if (this.source.fixture) return trim(JSON.parse(await readFile(this.source.fixture, "utf8")), this.packages);
    const saved = await readJson<Saved>(this.file).catch(() => null);
    if (saved?.catalog) {
      this.fetchedAt = saved.version === VERSION ? saved.fetchedAt : 0;
      return saved.catalog;
    }
    return this.fetches() ? ((await this.fetch()) ?? {}) : {};
  }

  /** Fetches it, keeps it, and uses it from then on; null if it couldn't be fetched. */
  private fetch(): Promise<Catalog | null> {
    this.fetching ??= (async () => {
      try {
        const response = await fetch(SOURCE, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error(`models.dev answered ${response.status}`);
        const catalog = trim(await response.json(), this.packages);
        this.fetchedAt = Date.now();
        this.current = Promise.resolve(catalog);
        await mkdir(path.dirname(this.file), { recursive: true });
        const tmp = `${this.file}.tmp`;
        await writeFile(tmp, JSON.stringify({ fetchedAt: this.fetchedAt, catalog, version: VERSION } satisfies Saved));
        await rename(tmp, this.file);
        return catalog;
      } catch (err) {
        console.error("Couldn't fetch the model catalog:", err instanceof Error ? err.message : err);
        this.fetchedAt = Date.now() - FRESH_MS + RETRY_MS;
        return null;
      } finally {
        this.fetching = null;
      }
    })();
    return this.fetching;
  }
}
