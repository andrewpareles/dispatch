import fs from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Draft } from "../shared/ipc";
import type { Doc } from "../shared/model";

/**
 * Each project's own folder of Markdown files, which the user edits in their own editor and the app
 * reads as it needs them: reviewers for every task (reviewers/), skills (skills/), what may merge
 * by itself (merge-rules.md), and each task's spec and its own reviewers (tasks/<id>/).
 */

interface TaskRef {
  id: string;
  projectId: string;
}
export type Kind = "reviewer" | "skill";

const MAIN_SKILL = `# How the swarm manager works

Work through the spec in order. Read enough of the code first to follow its conventions.

Keep the change to what the spec asks: no unrelated refactors, no features it doesn't ask for.

Hand off whole parts of the work to agents of your swarm when they can run alongside you; do small things yourself.

Run the tests as often as it makes sense: the fast ones after each real change, the slow ones before you say you're done. Fix what fails before going on.

When you're done, say what changed and how you know it works, in a few lines.
`;
const TEMPLATES: Record<Kind, string> = {
  reviewer: "# New reviewer\n\nCheck that …\n",
  skill: "# New skill\n\nHow to work.\n",
};
const RULES = "# What may merge by itself\n\nDocs-only changes.\n";
const SLUG_CHARS = 40;

/** A file's name, as a list shows it: its first heading, else its file's name. */
function nameOf(file: string, text: string): string {
  return /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? path.basename(file, ".md");
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, SLUG_CHARS) || "untitled";

export class Files {
  constructor(private readonly root: string) {}

  folder(projectId: string): string {
    return path.join(this.root, projectId);
  }

  taskFolder(task: TaskRef): string {
    return path.join(this.folder(task.projectId), "tasks", task.id);
  }

  specPath(task: TaskRef): string {
    return path.join(this.taskFolder(task), "spec.md");
  }

  rulesPath(projectId: string): string {
    return path.join(this.folder(projectId), "merge-rules.md");
  }

  kindFolder(projectId: string, kind: Kind): string {
    return path.join(this.folder(projectId), kind === "reviewer" ? "reviewers" : "skills");
  }

  async spec(task: TaskRef): Promise<string> {
    return (await readFile(this.specPath(task), "utf8").catch(() => "")).trim();
  }

  async writeSpec(task: TaskRef, text: string): Promise<void> {
    await mkdir(this.taskFolder(task), { recursive: true });
    await writeFile(this.specPath(task), text.endsWith("\n") ? text : `${text}\n`);
  }

  /** The Markdown files in a folder, by name. */
  async list(folder: string): Promise<(Doc & { text: string })[]> {
    const files = (await readdir(folder).catch(() => [])).filter((f) => f.endsWith(".md")).sort();
    return Promise.all(
      files.map(async (file) => {
        const text = await readFile(path.join(folder, file), "utf8");
        return { name: nameOf(file, text), path: path.join(folder, file), text };
      }),
    );
  }

  /** The project's reviewers and skills; its skills start with how the swarm manager works. */
  async docs(projectId: string): Promise<{ reviewers: (Doc & { text: string })[]; skills: (Doc & { text: string })[] }> {
    const skills = this.kindFolder(projectId, "skill");
    if (!fs.existsSync(skills)) {
      await mkdir(skills, { recursive: true });
      await writeFile(path.join(skills, "how-the-swarm-manager-works.md"), MAIN_SKILL);
    }
    return { reviewers: await this.list(this.kindFolder(projectId, "reviewer")), skills: await this.list(skills) };
  }

  /** The project's skills, each as written: every agent is told every one, the manager, its agents and its reviewers. */
  async skills(projectId: string): Promise<string[]> {
    return (await this.docs(projectId)).skills.map((s) => s.text.trim());
  }

  taskReviewers(task: TaskRef): Promise<(Doc & { text: string })[]> {
    return this.list(path.join(this.taskFolder(task), "reviewers"));
  }

  /** Reviewers of a task's own, a file each. */
  async writeReviewers(task: TaskRef, drafts: Draft[]): Promise<void> {
    for (const draft of drafts) await this.writeReviewer(task, draft);
  }

  /** A reviewer of a task's own: its file, its name its heading, then its instructions. */
  async writeReviewer(task: TaskRef, draft: Draft): Promise<string> {
    const folder = path.join(this.taskFolder(task), "reviewers");
    await mkdir(folder, { recursive: true });
    const file = this.unique(folder, slug(draft.name));
    await writeFile(file, `# ${draft.name}\n\n${draft.instructions}\n`);
    return file;
  }

  /** A new reviewer or skill, from its template: its file. */
  async newDoc(projectId: string, kind: Kind): Promise<string> {
    const folder = this.kindFolder(projectId, kind);
    await mkdir(folder, { recursive: true });
    const file = this.unique(folder, `new-${kind}`);
    await writeFile(file, TEMPLATES[kind]);
    return file;
  }

  /** A file's title (its first heading) changed, and its file renamed to match: its path now. */
  async rename(file: string, title: string): Promise<string> {
    const text = await readFile(file, "utf8");
    const heading = /^#\s+.+$/m;
    const titled = heading.test(text) ? text.replace(heading, `# ${title}`) : `# ${title}\n\n${text}`;
    const renamed = slug(title) === path.basename(file, ".md") ? file : this.unique(path.dirname(file), slug(title));
    await writeFile(renamed, titled);
    if (renamed !== file) await rm(file);
    return renamed;
  }

  /** What may merge by itself, in the user's words; the file's made the first time it's opened. */
  async rules(projectId: string): Promise<string> {
    const file = this.rulesPath(projectId);
    if (!fs.existsSync(file)) {
      await mkdir(this.folder(projectId), { recursive: true });
      await writeFile(file, RULES);
    }
    return readFile(file, "utf8");
  }

  private unique(folder: string, base: string): string {
    const taken = (n: number) => fs.existsSync(path.join(folder, `${base}${n > 1 ? `-${String(n)}` : ""}.md`));
    let n = 1;
    while (taken(n)) n++;
    return path.join(folder, `${base}${n > 1 ? `-${String(n)}` : ""}.md`);
  }

  /** Calls `changed` with each file that changes in a project's folder, the user's edits and the app's alike. */
  watch(projectId: string, changed: (file: string) => void): () => void {
    const folder = this.folder(projectId);
    fs.mkdirSync(folder, { recursive: true });
    const watcher = fs.watch(folder, { recursive: true }, (_event, file) => {
      if (file) changed(path.join(folder, file));
    });
    return () => {
      watcher.close();
    };
  }
}
