import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseSecret } from "./secrets";
import type { BotMatch, NewRun, Run, RunWithBot } from "./types";

/** The runner's rows in Supabase (supabase/migrations/20261209000000_orgs_tasks_bots.sql), read and written as the service role. */
export interface Store {
  /** The enabled bots of the projects with this repository in the orgs of the pull request's author, by their GitHub account. */
  botsFor(repo: string, authorGitHubId: number): Promise<BotMatch[]>;
  /** Adds these runs, but for any of a bot that has one for the commit already. */
  addRuns(runs: NewRun[]): Promise<void>;
  /** These bots' runs for the commit that haven't started: new, or from an earlier delivery of the webhook. */
  waitingRuns(botIds: string[], headSha: string): Promise<RunWithBot[]>;
  /** How many runs were queued after `since` (an ISO time): an account's (charged to it), or a pull request's in a project. */
  countRuns(of: { charged_to: string } | { project_id: string; pr_number: number }, since: string): Promise<number>;
  run(id: string): Promise<RunWithBot | null>;
  updateRun(id: string, change: Partial<Run>): Promise<void>;
}

const RUN_WITH_BOT = "*, bot:pr_bots(id, project_id, name, color, system_prompt, enabled)";

let client: Promise<SupabaseClient> | undefined;

/** Supabase as the service role (its key from the Supabase secret), made once for the function's life. */
export function serviceClient(): Promise<SupabaseClient> {
  client ??= supabaseSecret().then(
    (secret) => createClient(secret.url, secret.serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }),
    (error) => {
      client = undefined;
      throw error;
    },
  );
  return client;
}

/** The store, on Supabase: its client's made when it's first needed. */
export function supabaseStore(client: () => Promise<SupabaseClient> = serviceClient): Store {
  const ok = <T>(response: { data: T; error: { message: string } | null }): T => {
    if (response.error) throw new Error(`Supabase: ${response.error.message}`);
    return response.data;
  };
  return {
    async botsFor(repo, authorGitHubId) {
      return (ok(await (await client()).rpc("pr_bots_for", { repo, author_github_id: authorGitHubId })) as BotMatch[] | null) ?? [];
    },
    async addRuns(runs) {
      if (runs.length) ok(await (await client()).from("pr_bot_runs").upsert(runs, { onConflict: "bot_id,head_sha", ignoreDuplicates: true }));
    },
    async waitingRuns(botIds, headSha) {
      if (!botIds.length) return [];
      const db = await client();
      return (ok(await db.from("pr_bot_runs").select(RUN_WITH_BOT).in("bot_id", botIds).eq("head_sha", headSha).eq("status", "queued")) as RunWithBot[] | null) ?? [];
    },
    async countRuns(of, since) {
      const { count, error } = await (await client()).from("pr_bot_runs").select("id", { count: "exact", head: true }).match(of).gt("queued_at", since);
      // No count is an error too: a limit is never taken as unspent.
      if (error || count === null) throw new Error(`Supabase: ${error?.message || "the runs weren’t counted"}`);
      return count;
    },
    async run(id) {
      return ok(await (await client()).from("pr_bot_runs").select(RUN_WITH_BOT).eq("id", id).maybeSingle()) as RunWithBot | null;
    },
    async updateRun(id, change) {
      ok(await (await client()).from("pr_bot_runs").update(change).eq("id", id));
    },
  };
}
