import clsx from "clsx";
import { useEffect, useState, type KeyboardEvent, type ReactElement } from "react";
import type { Target } from "../shared/ipc";
import { call, on } from "./api";
import { OpenIn } from "./OpenIn";
import { useTheirs } from "./ui";

/** What a note is: a task's spec (by its task), or a reviewer's instructions (by its chat). */
type Kind = "spec" | "brief";

const read = (kind: Kind, id: string): Promise<{ text: string; path: string | null }> =>
  kind === "spec" ? call("spec", id).then((text) => ({ text, path: null })) : call("brief", id).then((brief) => brief ?? { text: "", path: null });

const write = (kind: Kind, at: { id: string; text: string }) => (kind === "spec" ? call("saveSpec", at.id, at.text) : call("saveBrief", at.id, at.text));

/** How a note looks: its name, what its open button opens, what it says when it's empty, its tone. */
function looks(kind: Kind, at: { id: string; projectId: string; path: string | null }): { name: string; target: Target | null; placeholder: string; tone: string } {
  if (kind === "spec") return { name: "spec.md", target: { kind: "spec", taskId: at.id }, placeholder: "What it should do", tone: "spec-note" };
  const target: Target | null = at.path ? { kind: "doc", projectId: at.projectId, path: at.path } : null;
  return { name: at.path?.split("/").at(-1) ?? "Its instructions", target, placeholder: "Check that …", tone: "reviewer-note" };
}

/** Escape leaves a note, saved; the task stays open. */
function escapeLeaves(e: KeyboardEvent<HTMLTextAreaElement>): void {
  if (e.key !== "Escape") return;
  e.stopPropagation();
  e.currentTarget.blur();
}

/**
 * A small note at the very top of a tab, written in where it is: a task's spec.md (its manager's tab, on tan paper), or a
 * reviewer's instructions (its tab, orange). What's written is saved once it's left (a click elsewhere, or Escape); a
 * spec's manager's told then, as of an edit in the editor. While it's written in, the file's changes don't overwrite it.
 */
export function Note({ kind, id, projectId, report }: { kind: Kind; id: string; projectId: string; report: (cause: unknown) => void }): ReactElement {
  const [file, setFile] = useState<{ text: string; path: string | null } | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const theirs = useTheirs();
  useEffect(() => {
    const load = () => void read(kind, id).then(setFile);
    load();
    return on("board", (changed) => changed === projectId && load());
  }, [kind, id, projectId]);
  const text = file?.text ?? "";
  const leave = () => {
    const edited = draft !== null && draft.trim() !== text.trim();
    if (edited && file) {
      setFile({ ...file, text: draft.trim() });
      write(kind, { id, text: draft }).catch(report);
    }
    setDraft(null);
  };
  const look = looks(kind, { id, projectId, path: file?.path ?? null });
  return (
    <div className={clsx("note", look.tone)}>
      <div className="note-head">
        <span className="grow">{look.name}</span>
        {look.target && <OpenIn target={look.target} report={report} />}
      </div>
      <textarea
        aria-label={look.name}
        placeholder={look.placeholder}
        readOnly={file === null || theirs !== null}
        value={draft ?? text}
        onFocus={() => setDraft(text)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={leave}
        onKeyDown={escapeLeaves}
      />
    </div>
  );
}
