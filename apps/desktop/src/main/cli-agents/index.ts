import path from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "../store";
import { ACP_AGENTS } from "./acp";
import { claudeCode } from "./claude-code";
import { codex } from "./codex";
import { within } from "./rpc";
import { AgentModel, Found, type Agent } from "./types";

export type { Agent, Found } from "./types";

/** Every agent the app runs as its own program: Claude Code, Codex, then the ACP registry's. */
export const AGENTS: Agent[] = [claudeCode, codex, ...ACP_AGENTS];

/** An agent found here, signed in, and what it offers. */
const Here = z.object({ found: Found, models: z.array(AgentModel) });
export type Here = z.infer<typeof Here>;
type All = Record<string, Here | null>;
const Saved = z.record(z.string(), Here.nullable());

const LOOK_MS = 30_000;
const KEEP_MS = 10 * 60_000;

/** Null when it isn't here (or didn't say in time). */
function lookFor(agent: Agent, env: Record<string, string>): Promise<Here | null> {
  const look = async () => {
    const found = await agent.find(env);
    return found && { found, models: await agent.models(found, env) };
  };
  return within(look(), LOOK_MS).catch(() => null);
}

/**
 * The agents on this computer, signed in, and their models: as last looked for (kept in `cli-agents.json`, so the app
 * starts with them), looked for again in the background every few minutes. For checks (`mock`), none: they're never run.
 */
export class CliAgents {
  private known: Promise<All> | null = null;
  private lookedAt = 0;
  private readonly file: string;

  constructor(
    dir: string,
    private readonly options: { mock: boolean; env: () => Promise<Record<string, string>>; changed: () => void },
  ) {
    this.file = path.join(dir, "cli-agents.json");
  }

  private async keep(all: All): Promise<All> {
    this.known = Promise.resolve(all);
    await writeJson(this.file, all).catch(() => {});
    return all;
  }

  private async lookAll(): Promise<All> {
    const env = await this.options.env();
    return this.keep(Object.fromEntries(await Promise.all(AGENTS.map(async (agent) => [agent.id, await lookFor(agent, env)] as const))));
  }

  async here(): Promise<All> {
    if (this.options.mock) return {};
    if (!this.known) {
      this.lookedAt = Date.now();
      this.known = readJson<unknown>(this.file)
        .then((saved) => Saved.parse(saved))
        .catch(() => this.lookAll());
    } else if (Date.now() - this.lookedAt > KEEP_MS) {
      this.lookedAt = Date.now();
      void this.lookAll().then(() => this.options.changed(), () => {});
    }
    return this.known;
  }

  /** Looks for one agent again now (connecting it in Settings). */
  async lookAgain(id: string): Promise<Here | null> {
    const agent = this.options.mock ? undefined : AGENTS.find((a) => a.id === id);
    if (!agent) return null;
    const here = await lookFor(agent, await this.options.env());
    await this.keep({ ...(await this.here()), [id]: here });
    return here;
  }
}
