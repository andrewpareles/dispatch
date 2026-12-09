import { Plus } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { SMALL } from "./ui";

/** A part of a settings dialog: its title, or a line on what it is (a tab's), and what adds to it ("Add test"), then its rows in a box. */
export function Section({ title, about, kind, add, children }: { title?: string; about?: string; kind?: string; add?: { label: string; run: () => void }; children: ReactNode }): ReactElement {
  return (
    <section className="section" data-kind={kind}>
      {(title ?? about) !== undefined && (
        <header className="section-head">
          {title !== undefined && <h3>{title}</h3>}
          {about !== undefined && <p className="section-about">{about}</p>}
          {add && (
            <button type="button" className="section-add" onClick={add.run}>
              <Plus size={SMALL} /> {add.label}
            </button>
          )}
        </header>
      )}
      <div className="rows">{children}</div>
    </section>
  );
}
