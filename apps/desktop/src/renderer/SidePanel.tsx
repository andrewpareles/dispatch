import { Globe, SquareTerminal, X } from "lucide-react";
import { Tabs } from "radix-ui";
import type { PanelKind } from "../shared/types";
import { BrowserView } from "./BrowserView";
import { TerminalView } from "./TerminalView";
import { Tip } from "./Tip";

interface SidePanelProps {
  tab: PanelKind;
  onTabChange(tab: PanelKind): void;
  onClose(): void;
  /** The worktree of the chat being shown, whose shell the terminal is; null without a project. */
  cwd: string | null;
  /** The page is a native view drawn over the app, so it hides while a dialog is open. */
  browserCovered: boolean;
}

/** The terminal and the browser, beside the chat. Both stay loaded while the other tab is shown. */
export function SidePanel({ tab, onTabChange, onClose, cwd, browserCovered }: SidePanelProps) {
  return (
    <Tabs.Root className="side-panel" value={tab} onValueChange={(value) => onTabChange(value as PanelKind)}>
      <div className="side-panel-bar">
        <Tabs.List className="side-panel-tabs" aria-label="Panel">
          <Tabs.Trigger value="terminal" className="side-panel-tab">
            <SquareTerminal size={14} />
            Terminal
          </Tabs.Trigger>
          <Tabs.Trigger value="browser" className="side-panel-tab">
            <Globe size={14} />
            Browser
          </Tabs.Trigger>
        </Tabs.List>
        <Tip label="Close panel">
          <button type="button" className="icon-button" aria-label="Close panel" onClick={onClose}>
            <X size={14} />
          </button>
        </Tip>
      </div>
      <Tabs.Content value="terminal" forceMount className="side-panel-content">
        {cwd ? <TerminalView key={cwd} cwd={cwd} active={tab === "terminal"} /> : <p className="empty">Add a project to get a terminal.</p>}
      </Tabs.Content>
      <Tabs.Content value="browser" forceMount className="side-panel-content">
        <BrowserView visible={tab === "browser" && !browserCovered} />
      </Tabs.Content>
    </Tabs.Root>
  );
}
