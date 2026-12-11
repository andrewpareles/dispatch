import path from "node:path";
import { z } from "zod";
import { readJson, writeJson } from "../store";
import { ACP_AGENTS, acpAgent } from "./acp";
import { claudeCode } from "./claude-code";
import { codex } from "./codex";
import { within } from "./rpc";
import type { Agent, AgentModel, Found } from "./types";

export type { Agent, AgentModel, Found } from "./types";

/** Every agent the app runs as its own program: Claude Code, Codex, then the ACP registry's. */
export const AGENTS: Agent[] = [claudeCode, codex, ...ACP_AGENTS.map(acpAgent)];

/** An agent found here, signed in, and what it offers. */
export interface Here {
  found: Found;
  models: AgentModel[];
}

const Saved = z.record(
  z.string(),
  z
    .object({
      found: z.object({ path: z.string(), how: z.string(), args: z.array(z.string()).optional() }),
      models: z.array(z.object({ id: z.string(), label: z.string(), efforts: z.array(z.string()).optional(), defaultEffort: z.string().optional() })),
    })
    .nullable(),
);

/** How long one agent may take to say whether it's here and what it offers. */
const LOOK_MS = 30_000;
/** How long what's known of the agents is kept before they're looked for again (in the background). */
const KEEP_MS = 10 * 60_000;

/** Whether the agent is here, signed in, and what it offers; null when it isn't (or didn't say in time). */
async function lookFor(agent: Agent, env: Record<string, string>): Promise<Here | null> {
  const found = await agent.find(env);
  if (!found) return null;
  return { found, models: await agent.models(found, env) };
}

/**
 * The agents on this computer, signed in, and their models: as last looked for (kept in `cli-agents.json`, so the app
 * starts with them), looked for again in the background every few minutes. For checks (`mock`), none: they're never run.
 */
export class CliAgents {
  private known: Promise<Record<string, Here | null>> | null = null;
  private lookedAt = 0;
  private readonly file: string;

  constructor(
    dir: string,
    private readonly options: { mock: boolean; env: () => Promise<Record<string, string>>; changed: () => void },
  ) {
    this.file = path.join(dir, "cli-agents.json");
  }

  agent(id: string): Agent | undefined {
    return this.options.mock ? undefined : AGENTS.find((a) => a.id === id);
  }

  private async lookAll(): Promise<Record<string, Here | null>> {
    const env = await this.options.env();
    const found = await Promise.all(AGENTS.map(async (agent) => [agent.id, await within(lookFor(agent, env), LOOK_MS).catch(() => null)] as const));
    const result = Object.fromEntries(found);
    await writeJson(this.file, result).catch(() => {});
    return result;
  }

  /** Every agent here, as known now (looked for again in the background once that's old). */
  async here(): Promise<Record<string, Here | null>> {
    if (this.options.mock) return {};
    if (!this.known) {
      this.lookedAt = Date.now();
      this.known = readJson<unknown>(this.file).then(
        (saved) => {
          const parsed = Saved.safeParse(saved);
          return parsed.success ? parsed.data : this.lookAll();
        },
        () => this.lookAll(),
      );
    } else if (Date.now() - this.lookedAt > KEEP_MS) {
      this.lookedAt = Date.now();
      void this.lookAll().then((value) => {
        this.known = Promise.resolve(value);
        this.options.changed();
      }, () => {});
    }
    return this.known;
  }

  /** Looks for one agent again now (connecting it in Settings): what's found, or null. */
  async lookAgain(id: string): Promise<Here | null> {
    const agent = this.agent(id);
    if (!agent) return null;
    const here = await within(lookFor(agent, await this.options.env()), LOOK_MS).catch(() => null);
    const all = { ...(await this.here()), [id]: here };
    this.known = Promise.resolve(all);
    await writeJson(this.file, all).catch(() => {});
    return here;
  }
}
