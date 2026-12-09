import { mkdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { AgentInfo } from "../../shared/ipc";
import { shellEnv } from "../shellEnv";
import { readJson, writeJson } from "../store";
import { antigravity } from "./antigravity";
import { claudeCode } from "./claude-code";
import { codex } from "./codex";
import { mock, mockB } from "./mock";
import { within } from "./rpc";
import type { Agent, AgentTurn, TurnKind } from "./types";

/** The coding agents Dispatch runs, on the user's own subscriptions (no API key): their own programs, with their own tools. */
const AGENTS: Agent[] = [claudeCode, codex, antigravity];

const SIGN_IN: Record<Agent["id"], string> = {
  "claude-code": "Not signed in: run claude auth login",
  codex: "Not signed in: run codex login, or sign in to the ChatGPT app",
  antigravity: "Not installed: install the Antigravity CLI and sign in",
  mock: "",
  "mock-b": "",
};

const Here = z.object({ found: z.object({ path: z.string(), how: z.string() }), models: z.array(z.object({ id: z.string(), label: z.string() })) }).nullable();
type Here = z.infer<typeof Here>;
const Saved = z.record(z.string(), Here);

/** How long one agent may take to say whether it's here and what it offers. */
const LOOK_MS = 30_000;
/** How long what's known of the agents is kept before they're looked for again. */
const KEEP_MS = 600_000;

/** A chat's turn, as a chat gives it: the agent, its model and the user's environment are the app's to add. */
export type Turn = AgentTurn extends infer T ? (T extends AgentTurn ? Omit<T, "model" | "env"> : never) : never;

/** The agents signed in on this computer and their models: as last looked for (kept in a file, so the app starts with them), looked for again now and then. */
export class Agents {
  private known: Promise<Record<string, Here>> | null = null;
  private lookedAt = 0;

  constructor(private readonly at: { dir: string; mocked: boolean }) {}

  private all(): Agent[] {
    return this.at.mocked ? [mock, mockB] : AGENTS;
  }

  private async look(): Promise<Record<string, Here>> {
    const env = await shellEnv();
    const found = await Promise.all(this.all().map(async (agent) => [agent.id, await within(lookFor(agent, env), LOOK_MS).catch(() => null)] as const));
    const result = Object.fromEntries(found);
    if (!this.at.mocked) {
      await writeJson(path.join(this.at.dir, "agents.json"), result).catch((error: unknown) => {
        console.error("The agents found weren't saved.", { error });
      });
    }
    return result;
  }

  private found(): Promise<Record<string, Here>> {
    if (!this.known) {
      this.lookedAt = Date.now();
      this.known = this.at.mocked ? this.look() : readJson(path.join(this.at.dir, "agents.json"), Saved).then((saved) => saved ?? this.look(), () => this.look());
    } else if (Date.now() - this.lookedAt > KEEP_MS) {
      this.lookedAt = Date.now();
      this.look().then((value) => (this.known = Promise.resolve(value)), () => undefined);
    }
    return this.known;
  }

  async info(): Promise<AgentInfo[]> {
    const found = await this.found();
    return this.all().map((agent) => {
      const here = found[agent.id];
      return { id: agent.id, name: agent.name, how: here?.found.how ?? SIGN_IN[agent.id], models: (here?.models ?? []).map((m) => ({ id: `${agent.id}:${m.id}`, label: m.label })) };
    });
  }

  /** The model a chat goes with, when none's picked: the first agent's first. */
  async defaultModel(): Promise<string | null> {
    return (await this.info()).flatMap((a) => a.models)[0]?.id ?? null;
  }

  /** Runs one turn with `model` ("claude-code:opus"), to its end. */
  async run(model: string, turn: Turn): Promise<void> {
    const [agentId = "", modelId = ""] = model.split(/:(.*)/s);
    const agent = this.all().find((a) => a.id === agentId);
    const here = agent ? (await this.found())[agent.id] : null;
    if (!agent || !here) throw new Error(agent ? `${agent.name}: ${SIGN_IN[agent.id]}` : "That agent isn't on this computer.");
    await agent.run(here.found, { ...turn, model: modelId, env: await shellEnv() });
  }

  /**
   * A job of the app's (the router's, a reviewer's, a writer's): a turn of its own that only reads and isn't kept; what it
   * said after its last tool call. null with no agent to ask, or the mock one (the app's rules decide then).
   */
  async job(job: { prompt: string; instructions: string; cwd: string | null; signal: AbortSignal }): Promise<string | null> {
    const model = this.at.mocked ? null : await this.defaultModel();
    if (!model) return null;
    const cwd = job.cwd ?? path.join(this.at.dir, "jobs");
    await mkdir(cwd, { recursive: true });
    const words: string[] = [""];
    const kind: TurnKind = { kind: "job" };
    await this.run(model, {
      ...kind,
      ...job,
      cwd,
      session: null,
      approve: () => Promise.resolve(false),
      emit: (event) => {
        if (event.type === "text") words.push(`${words.pop() ?? ""}${event.delta}`);
        if (event.type === "tool-start") words.push("");
      },
    });
    return words.map((w) => w.trim()).filter(Boolean).at(-1) ?? "";
  }
}

async function lookFor(agent: Agent, env: Record<string, string>): Promise<Here> {
  const found = await agent.find(env);
  const models = found ? await within(agent.models(found, env), LOOK_MS).catch(() => []) : [];
  return found && models.length ? { found, models } : null;
}
