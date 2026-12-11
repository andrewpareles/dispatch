import { randomUUID } from "node:crypto";
import type { PendingComment } from "../shared/types";
import { parsePullRequestUrl, submitReview } from "./github";
import { serialized } from "./layout";
import { readJson, writeJson } from "./store";

/** A pull request's URL, as its comments are filed under. */
function filed(url: string): string {
  const ref = parsePullRequestUrl(url);
  if (!ref) throw new Error("That isn’t a pull request’s URL.");
  return `https://${ref.host}/${ref.owner}/${ref.repo}/pull/${ref.number}`;
}

/** Comments on pull requests' lines the user is still writing, by pull request, kept on disk until they're submitted as one review. */
export class PendingReviews {
  constructor(private readonly file: string) {}

  async list(url: string): Promise<PendingComment[]> {
    return (await this.read())[filed(url)] ?? [];
  }

  async add(url: string, { path, line, side, body }: Omit<PendingComment, "id">): Promise<PendingComment[]> {
    if (!body.trim()) throw new Error("The comment is empty.");
    return this.change(url, (comments) => [...comments, { id: randomUUID(), path, line, side, body: body.trim() }]);
  }

  remove(url: string, id: string): Promise<PendingComment[]> {
    return this.change(url, (comments) => comments.filter((c) => c.id !== id));
  }

  /** Posts them all as one review; they stay pending if it fails, and any written meanwhile stay. */
  async submit(url: string): Promise<PendingComment[]> {
    const comments = await this.list(url);
    if (comments.length === 0) throw new Error("There are no comments to submit.");
    await submitReview(filed(url), comments);
    const sent = new Set(comments.map((c) => c.id));
    return this.change(url, (left) => left.filter((c) => !sent.has(c.id)));
  }

  private change(url: string, update: (comments: PendingComment[]) => PendingComment[]): Promise<PendingComment[]> {
    const key = filed(url);
    return serialized(async () => {
      const { [key]: comments = [], ...others } = await this.read();
      const next = update(comments);
      await writeJson(this.file, next.length > 0 ? { ...others, [key]: next } : others);
      return next;
    });
  }

  private async read(): Promise<Record<string, PendingComment[]>> {
    return (await readJson<Record<string, PendingComment[]>>(this.file)) ?? {};
  }
}
