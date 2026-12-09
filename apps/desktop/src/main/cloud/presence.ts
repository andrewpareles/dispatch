import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { setElsewhere, watchReplying } from "../live";
import type { Database } from "./database";

/** What each Mac says on its org's channel: the org's chats replying there. */
const Said = z.array(z.object({ replying: z.array(z.string()).default([]) }));

interface App {
  client: SupabaseClient<Database>;
  /** Of chats replying here, those of an org's tasks. */
  chatsOf: (org: string, replying: string[]) => Promise<string[]>;
}

/**
 * Which chats are replying on each member's Mac, said on each org's own channel, so the board shows another person's
 * task as working while its agents work on their Mac.
 */
export class Presence {
  private channels = new Map<string, RealtimeChannel>();
  private replying: string[] = [];
  private stopWatching: (() => void) | null = null;

  constructor(private readonly app: App) {}

  /** Says, and hears, on each org's channel, as the person signed in (by their account's id). */
  start(orgs: string[], person: string): void {
    this.stop();
    for (const org of orgs) {
      const channel = this.app.client.channel(`live:${org}`, { config: { private: true, presence: { key: person } } });
      channel.on("presence", { event: "sync" }, () => this.heard(person));
      channel.subscribe((status, error) => {
        if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) this.say(org);
        if (status === REALTIME_SUBSCRIBE_STATES.CHANNEL_ERROR || status === REALTIME_SUBSCRIBE_STATES.TIMED_OUT) console.error("Who's working isn't arriving live.", { org, status, error: error?.message });
      });
      this.channels.set(org, channel);
    }
    this.stopWatching = watchReplying((replying) => {
      this.replying = replying;
      for (const org of this.channels.keys()) this.say(org);
    });
  }

  stop(): void {
    this.stopWatching?.();
    this.stopWatching = null;
    for (const channel of this.channels.values()) void this.app.client.removeChannel(channel);
    this.channels.clear();
    setElsewhere([]);
  }

  /** Says which of the org's chats are replying here now. */
  private say(org: string): void {
    const channel = this.channels.get(org);
    if (!channel) return;
    this.app
      .chatsOf(org, this.replying)
      .then((replying) => channel.track({ replying }))
      .catch((error: unknown) => {
        console.error("Couldn't say what's working here.", { org, error });
      });
  }

  /** What every other Mac says is replying, in all the orgs, shown as replying here. */
  private heard(person: string): void {
    const replying = [...this.channels.values()].flatMap((channel) =>
      Object.entries(channel.presenceState()).flatMap(([key, said]) => (key === person ? [] : Said.parse(said).flatMap((s) => s.replying))),
    );
    setElsewhere(replying);
  }
}
