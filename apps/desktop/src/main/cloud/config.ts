/**
 * Where Dispatch's cloud is: its Supabase project's address and publishable key (made to ship in the app), and the join
 * page its invite links open (apps/join, a site of its own: void-dispatch.com is deployed apart from this repo). The
 * build's own (the hosted project "dispatch-m", in the VoidScript org), unless the environment names others (development,
 * the tests); named empty, there's none.
 */
const BUILT_IN = { url: "https://jiwggitppzenokqeoiqq.supabase.co", key: "sb_publishable_UbVCV6D3wVTl49iMX_W7Vg_Jn_AmIzl" };
const JOIN = "https://join.void-dispatch.com";

export interface CloudConfig {
  url: string;
  key: string;
  /** The join page: an invite link is its address, then the org's token. */
  join: string;
}

/** The cloud this run signs in to; null if it has none. */
export function cloudConfig(): CloudConfig | null {
  const url = process.env.DISPATCH_SUPABASE_URL ?? BUILT_IN.url;
  const key = process.env.DISPATCH_SUPABASE_KEY ?? BUILT_IN.key;
  return url && key ? { url, key, join: process.env.DISPATCH_JOIN_URL ?? JOIN } : null;
}
