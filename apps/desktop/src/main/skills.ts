import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Skill, SkillId } from "../shared/types";

/** The app's own skills: what it has an agent do for its buttons, as built in. */
const BUILT_IN: Record<SkillId, { name: string; description: string; content: string }> = {
  "create-pr": {
    name: "Create PR",
    description: "Create PR asks the worktree's agent to follow this.",
    content: "Push this branch and open a pull request for it with gh, with a title and description that sum up its changes.\n",
  },
  "merge-pr": {
    name: "Merge PR",
    description: "Merge PR asks the worktree's agent to follow this, for the branch's pull request.",
    content: "Merge the pull request with gh.\n",
  },
  "merge-worktrees": {
    name: "Merge worktrees",
    description: "Merging worktrees starts a chat in a new worktree that takes in their branches, following this.",
    content:
      "use the context from the other threads and the git history. recap all merge conflict changes you made that required more than simply picking existing code from one side or the other.\n\n" +
      "Then start a subagent to review all changes made here for correctness and code quality and tell me if anything that is not simply a nit is missing.\n",
  },
};

export const isSkillId = (id: unknown): id is SkillId => typeof id === "string" && Object.hasOwn(BUILT_IN, id);

/** The app's skills, each as built in unless the user changed it in Settings: theirs is kept as a Markdown file. */
export class Skills {
  constructor(private readonly dir: string) {}

  private file(id: SkillId): string {
    return path.join(this.dir, `${id}.md`);
  }

  async list(): Promise<Skill[]> {
    return Promise.all(
      (Object.keys(BUILT_IN) as SkillId[]).map(async (id) => {
        const custom = await readFile(this.file(id), "utf8").catch(() => null);
        return { id, ...BUILT_IN[id], content: custom ?? BUILT_IN[id].content, custom: custom !== null };
      }),
    );
  }

  /** Keeps the user's version; the built-in one again if it's the same. */
  async save(id: SkillId, content: string): Promise<Skill[]> {
    if (content.trim() === BUILT_IN[id].content.trim()) return this.reset(id);
    await mkdir(this.dir, { recursive: true });
    await writeFile(this.file(id), content.endsWith("\n") ? content : `${content}\n`);
    return this.list();
  }

  async reset(id: SkillId): Promise<Skill[]> {
    await rm(this.file(id), { force: true });
    return this.list();
  }
}
