import { Ellipsis } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type { Target } from "../shared/ipc";
import type { Doc, Project } from "../shared/model";
import { call } from "./api";
import { OpenIn } from "./OpenIn";
import { Section } from "./Section";
import { MEDIUM, Menu, TitleInput, useConfirm, type MenuEntry } from "./ui";

type Kind = "reviewer" | "skill";
/** What each kind is, in a line atop its tab, and what adds one. */
const KINDS: Record<Kind, { about: string; add: string }> = {
  reviewer: { about: "Every task starts with these reviewers. They run after the other agents finish and check the work against the spec and their instructions.", add: "Add reviewer" },
  skill: { about: "Every agent gets these skills: the swarm manager, its agents and its reviewers.", add: "Add skill" },
};

/** A Markdown file to show: its title, a way to rename it (null when its name is the app's), its ⋯ menu. */
interface File {
  title: string;
  target: Target;
  rename: ((title: string) => void) | null;
  menu: MenuEntry[];
}

/**
 * A Markdown file, the one way every one shows: its title (edited where it is, when it's the file's own),
 * its open button, its ⋯ menu on hover; and below them its contents, where they're shown.
 */
export function MdFile({ file, report, children }: { file: File; report: (cause: unknown) => void; children?: ReactNode }): ReactElement {
  return (
    <>
      <div className="row md-file">
        {file.rename ? <TitleInput value={file.title} onDone={file.rename} className="md-title" /> : <span className="md-title">{file.title}</span>}
        <OpenIn target={file.target} report={report} />
        {file.menu.length > 0 && (
          <Menu
            trigger={
              <button type="button" className="icon-button row-more" aria-label="More">
                <Ellipsis size={MEDIUM} />
              </button>
            }
            items={file.menu}
          />
        )}
      </div>
      {children !== undefined && <div className="row md-contents">{children}</div>}
    </>
  );
}

/** A project's reviewers or skills, a row each; Add makes a new file from a template, and only that. */
export function MdFiles({ kind, docs, project, report }: { kind: Kind; docs: Doc[]; project: Project; report: (cause: unknown) => void }): ReactElement {
  const confirm = useConfirm();
  const remove = async (doc: Doc) => {
    if (await confirm({ title: `Delete “${doc.name}”?`, detail: `The ${kind} and its instructions will be moved to the Trash.`, action: "Delete" })) await call("deleteDoc", project.id, doc.path);
  };
  const fileOf = (doc: Doc): File => ({
    title: doc.name,
    target: { kind: "doc", projectId: project.id, path: doc.path },
    rename: (title) => void call("renameDoc", project.id, { path: doc.path, title }).catch(report),
    menu: [{ label: "Delete…", danger: true, run: () => void remove(doc).catch(report) }],
  });
  return (
    <Section about={KINDS[kind].about} kind={kind} add={{ label: KINDS[kind].add, run: () => void call("newDoc", project.id, kind).catch(report) }}>
      {docs.map((doc) => (
        <MdFile key={doc.path} file={fileOf(doc)} report={report} />
      ))}
      {docs.length === 0 && <div className="row faint">None yet</div>}
    </Section>
  );
}
