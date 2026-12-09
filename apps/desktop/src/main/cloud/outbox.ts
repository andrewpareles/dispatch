import type { SupabaseClient } from "@supabase/supabase-js";
import { stateOf, TABLES, type Table, type Upsert } from "./rows";

/** How long after a change here it goes up: what changes many times a second (a reply) goes up a few times a second. */
const SEND_MS = 300;
/** How long after sending failed it's tried again. */
const RETRY_MS = 5000;

/** A row to send, by its key: its table, and the row as it is here when it's sent (null: there's none to send). */
export interface Sending<T extends Table> {
  key: string;
  make: () => Promise<Upsert<T> | null>;
}
type Queued = Sending<Table> & { table: Table };

/**
 * What goes up to the cloud: rows that changed here, each sent once it's settled, a table at a time in the order rows
 * refer to each other; and each row's state as it was last sent or received (`known`), so the same isn't sent again.
 */
export class Outbox {
  readonly known = new Map<string, string>();
  private readonly queued = new Map<string, Queued>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private sending: Promise<void> = Promise.resolve();

  /** Its client's untyped: which table it writes is known only as it runs. Its rows are typed as they're made. */
  constructor(private readonly client: SupabaseClient) {}

  /** Sends a row soon, as it is then: a row changing again meanwhile is sent once. */
  queue<T extends Table>(table: T, sending: Sending<T>): void {
    this.queued.set(sending.key, { table, ...sending });
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.sending = this.sending.then(() => this.flush());
    }, SEND_MS);
  }

  /** Nothing more's sent, and nothing's known. */
  clear(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queued.clear();
    this.known.clear();
  }

  private async flush(): Promise<void> {
    const queued = [...this.queued.values()];
    this.queued.clear();
    for (const table of TABLES) await this.send(table, queued.filter((q) => q.table === table));
  }

  /** One table's rows, those that changed since last sent or received; queued again, later, if sending fails. */
  private async send(table: Table, queued: Queued[]): Promise<void> {
    const made = await Promise.all(queued.map(async (q) => ({ ...q, row: await q.make() })));
    const changed = made.flatMap((m) => (m.row && this.known.get(m.key) !== stateOf(m.row) ? [{ ...m, row: m.row }] : []));
    if (changed.length === 0) return;
    const { error } = await this.client.from(table).upsert(changed.map((c) => c.row));
    if (error) {
      console.error("Changes didn't reach the cloud; trying again soon.", { table, error: error.message });
      setTimeout(() => {
        for (const c of changed) this.queue(c.table, c);
      }, RETRY_MS);
      return;
    }
    for (const c of changed) this.known.set(c.key, stateOf(c.row));
  }
}
