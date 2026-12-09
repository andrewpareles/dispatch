import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { supabaseStore } from "../src/supabase";

/** The store on a Supabase that answers each request with this count of rows (PostgREST's Content-Range), or none; and what it was asked. */
function counting(count: number | null) {
  const asked: { method: string; url: URL; prefer: string | null }[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    asked.push({ method: init?.method ?? "GET", url: new URL(String(input)), prefer: new Headers(init?.headers).get("prefer") });
    return new Response(null, { status: 200, headers: count === null ? {} : { "content-range": `*/${count}` } });
  }) as typeof globalThis.fetch;
  const client = createClient("https://project.supabase.co", "service-role-key", { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch } });
  return { store: supabaseStore(async () => client), asked };
}

test("runs are counted, not read, by the account charged or a project's pull request, since a time", async () => {
  const { store, asked } = counting(39);
  assert.equal(await store.countRuns({ charged_to: "ada-account" }, "2026-12-08T10:00:00.000Z"), 39);
  assert.equal(await store.countRuns({ project_id: "project-1", pr_number: 12 }, "2026-12-09T09:00:00.000Z"), 39);
  const [account, pull] = asked;
  assert.deepEqual([account.method, account.url.pathname], ["HEAD", "/rest/v1/pr_bot_runs"]);
  assert.match(account.prefer ?? "", /count=exact/);
  assert.deepEqual(
    [...account.url.searchParams],
    [
      ["select", "id"],
      ["charged_to", "eq.ada-account"],
      ["queued_at", "gt.2026-12-08T10:00:00.000Z"],
    ],
  );
  assert.deepEqual(
    [...pull.url.searchParams],
    [
      ["select", "id"],
      ["project_id", "eq.project-1"],
      ["pr_number", "eq.12"],
      ["queued_at", "gt.2026-12-09T09:00:00.000Z"],
    ],
  );
});

test("runs Supabase doesn't count are an error, not none", async () => {
  await assert.rejects(counting(null).store.countRuns({ charged_to: "ada-account" }, "2026-12-08T10:00:00.000Z"), /Supabase: the runs weren’t counted/);
});
