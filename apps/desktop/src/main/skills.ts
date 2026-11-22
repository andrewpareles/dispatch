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
    name: "Merge branches",
    description: "Merge branches sends this to a task's chat, with {branch} as the task's branch and {base} as the branch its pull request goes into.",
    content:
      "for each branch you manage, merge all the PRs into the {branch} branch and then start a subagent to review all the changes: run all tests, check for vulnerabilities, and report whether any chats left anything unaddressed. " +
      "if there are any problems, report them in the PR and tell the user in the chat. otherwise, create a PR of the {branch} branch into {base}.\n",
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
