import { randomUUID } from "node:crypto";
import type { PendingComment } from "../shared/types";
import { parsePullRequestUrl, submitReview } from "./github";
import { serialized } from "./layout";
import { readJson, writeJson } from "./store";

/** Pull request URL -> the comments on its lines not submitted yet, in the order they were written. */
type Saved = Record<string, PendingComment[]>;

/** Review comments the user is still writing, kept on disk until they're submitted together as one review. */
export class PendingReviews {
  constructor(private readonly file: string) {}

  async list(url: string): Promise<PendingComment[]> {
    return (await this.read())[pullRequestUrl(url)] ?? [];
  }

  add(url: string, comment: unknown): Promise<PendingComment[]> {
    const { path, line, side, body } = (comment ?? {}) as Partial<PendingComment>;
    if (typeof path !== "string" || !path || !Number.isInteger(line) || line! < 1 || (side !== "LEFT" && side !== "RIGHT")) {
      throw new Error("That line can’t be commented on.");
    }
    if (typeof body !== "string" || !body.trim()) throw new Error("The comment is empty.");
    return this.change(url, (comments) => [...comments, { id: randomUUID(), path, line: line!, side, body: body.trim() }]);
  }

  remove(url: string, id: string): Promise<PendingComment[]> {
    return this.change(url, (comments) => comments.filter((c) => c.id !== id));
  }

  /** Posts them all as one review; they stay pending if it fails. */
  async submit(url: string): Promise<PendingComment[]> {
    const comments = await this.list(url);
    if (comments.length === 0) throw new Error("There are no comments to submit.");
    await submitReview(pullRequestUrl(url), comments);
    // Only the ones submitted: any written meanwhile stay.
    const sent = new Set(comments.map((c) => c.id));
    return this.change(url, (left) => left.filter((c) => !sent.has(c.id)));
  }

  private change(url: string, update: (comments: PendingComment[]) => PendingComment[]): Promise<PendingComment[]> {
    const key = pullRequestUrl(url);
    return serialized(async () => {
      const saved = await this.read();
      const next = update(saved[key] ?? []);
      if (next.length > 0) saved[key] = next;
      else delete saved[key];
      await writeJson(this.file, saved);
      return next;
    });
  }

  private async read(): Promise<Saved> {
    return (await readJson<Saved>(this.file)) ?? {};
  }
}

/** The pull request's URL, as its comments are filed under. */
function pullRequestUrl(url: unknown): string {
  const ref = typeof url === "string" ? parsePullRequestUrl(url) : null;
  if (!ref) throw new Error("That isn’t a pull request’s URL.");
  return `https://${ref.host}/${ref.owner}/${ref.repo}/pull/${ref.number}`;
}
