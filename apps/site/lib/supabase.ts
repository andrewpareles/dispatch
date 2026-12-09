import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Dispatch's accounts: the Supabase project the app signs in to (apps/desktop/src/main/account.ts). Its publishable key is
 * public: row level security keeps each person to their own rows.
 */
const SUPABASE_URL = "https://mehuvnuwnhrvuirpuipr.supabase.co";
const SUPABASE_KEY = "sb_publishable_iOU8OSq5qCafYZJcCgXBhA_89EBMZ-b";

let client: SupabaseClient | undefined;

/**
 * Supabase in the browser, made when it's first needed: its session kept in the browser (localStorage). Google's sign-in comes
 * back to the page with a code, which it exchanges for the session as it starts (PKCE).
 */
export function supabase(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true, autoRefreshToken: true } });
  return client;
}
