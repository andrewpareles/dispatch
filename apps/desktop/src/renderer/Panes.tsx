import { FileDiff, SquareTerminal, X } from "lucide-react";
import { BrowserView } from "./BrowserView";
import { DiffView } from "./DiffView";
import { TerminalView } from "./TerminalView";
import { Tip } from "./Tip";

export function CloseButton({ label, onClose }: { label: string; onClose(): void }) {
  return (
    <Tip label={label}>
      <button type="button" className="icon-button pane-close" aria-label={label} onClick={onClose}>
        <X size={14} />
      </button>
    </Tip>
  );
}

/** The shell of the shown chat's worktree. */
export function TerminalPane({ cwd, worktree, onClose }: { cwd: string | null; worktree: string | null; onClose(): void }) {
  return (
    <section className="pane terminal-pane" aria-label="Terminal" data-pane="terminal">
      <div className="pane-header">
        <SquareTerminal size={14} />
        <span className="pane-title">Terminal</span>
        {worktree && <span className="pane-detail">{worktree}</span>}
        <CloseButton label="Close terminal" onClose={onClose} />
      </div>
      {cwd ? <TerminalView key={cwd} cwd={cwd} /> : <p className="empty">Add a project to get a terminal.</p>}
    </section>
  );
}

/** A worktree's uncommitted changes: the shown chat's, or the one whose line counts were clicked. */
export function ChangesPane({ cwd, worktree, onClose }: { cwd: string | null; worktree: string | null; onClose(): void }) {
  return (
    <section className="pane changes-pane" aria-label="Changes" data-pane="changes">
      <div className="pane-header">
        <FileDiff size={14} />
        <span className="pane-title">Changes</span>
        {worktree && <span className="pane-detail">{worktree}</span>}
        <CloseButton label="Close changes" onClose={onClose} />
      </div>
      {cwd ? <DiffView key={cwd} cwd={cwd} /> : <p className="empty">Add a project to see its changes.</p>}
    </section>
  );
}

/** Its toolbar doubles as its header. `visible` is false while a dialog covers the app. */
export function BrowserPane({ visible, onClose }: { visible: boolean; onClose(): void }) {
  return (
    <section className="pane browser-pane" aria-label="Browser" data-pane="browser">
      <BrowserView visible={visible} closeButton={<CloseButton label="Close browser" onClose={onClose} />} />
    </section>
  );
}
