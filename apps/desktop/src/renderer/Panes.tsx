import { arrayMove } from "@dnd-kit/sortable";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { FileDiff, Files, GitPullRequest, Globe, Plus, SquareTerminal, Workflow, X, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useEffect, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Pane } from "../shared/types";
import { api } from "./api";
import { isAttachment } from "./attachmentFiles";
import { BrowserView } from "./BrowserView";
import { CiView, ciQuery } from "./CiView";
import { commitsQuery, diffQuery, DiffView } from "./DiffView";
import { FilesView, filesQuery } from "./FilesView";
import { PullRequestView } from "./PullRequestView";
import { openWhenRead, useBrowserState } from "./queries";
import { chooseSide, choosePullRequest, closeFile, openFile, openSide, showFile, type Panes, type SideTab, type SingleKind } from "./sideTabs";
import { SortableTabs, useSortableTab } from "./sortableTabs";
import { TerminalView } from "./TerminalView";
import { Tip } from "./Tip";

export function CloseButton({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <Tip label={label}>
      <button type="button" className="icon-button pane-close" aria-label={label} onClick={onClose}>
        <X size={14} />
      </button>
    </Tip>
  );
}

export interface SideActions {
  show: (key: string) => void;
  update: (change: (panes: Panes) => Panes) => void;
  /** Closes the tab, and a browser tab's page with it. */
  close: (key: string) => void;
  /** The new tab `key` becomes a browser tab with a page of its own. */
  openBrowser: (key: string) => void;
}

interface SidePanelProps {
  panes: Panes;
  /** The shown chat's folder: the changes and CI are its. */
  cwd: string | null;
  projectId: string | null;
  /** False while a dialog covers the app: the browser's page is drawn over it. */
  browserVisible: boolean;
  actions: SideActions;
  /** The header's buttons: they go at the right of the column's top row, where they are while it's hidden too. */
  toggles: ReactNode;
}

/** Beside the chat: tabs of changes, the terminal, the browser, pull requests, CI and files. */
export function SidePanel({ panes, cwd, projectId, browserVisible, actions, toggles }: SidePanelProps) {
  const client = useQueryClient();
  const tab = panes.side.find((t) => t.key === panes.shown);
  return (
    <section className="pane side" aria-label="Side panel" data-pane="side">
      <SideTabs panes={panes} actions={actions} toggles={toggles} />
      <div className="side-body">
        {tab?.kind === "changes" && cwd ? (
          <DiffView
            key={cwd}
            cwd={cwd}
            projectId={projectId}
            onEdit={(file, line) => openWhenRead(client, file, () => actions.update((p) => openFile(p, file, line)))}
            onOpenPr={(url) => actions.update((p) => openSide(p, "pr", url))}
          />
        ) : tab?.kind === "browser" ? (
          <BrowserView key={tab.id} id={tab.id} visible={browserVisible} />
        ) : tab?.kind === "ci" && cwd ? (
          <CiView key={cwd} cwd={cwd} />
        ) : tab?.kind === "terminal" && cwd ? (
          <TerminalView key={cwd} cwd={cwd} />
        ) : tab?.kind === "files" ? (
          <FilesView
            key={cwd ?? ""}
            cwd={cwd}
            tab={{ ...tab, key: tab.key }}
            onOpen={(file) => openWhenRead(client, file, () => actions.update((p) => openFile(p, file, null)))}
            onShow={(file) => (isAttachment(file) ? actions.update((p) => showFile(p, file)) : openWhenRead(client, file, () => actions.update((p) => showFile(p, file))))}
            onClose={(file) => actions.update((p) => closeFile(p, file))}
          />
        ) : tab?.kind === "pr" ? (
          <PullRequestView
            key={tab.key}
            url={tab.url}
            projectId={projectId}
            onChoose={(url) => actions.update((p) => choosePullRequest(p, tab.key, url))}
          />
        ) : (
          tab?.kind === "new" && (
            <NewTab
              hasFolder={cwd !== null}
              onRead={(kind) => {
                if (cwd !== null) void readFor(client, kind, cwd)?.catch(() => {});
              }}
              onChoose={(kind) => {
                api.trackPane(PANES[kind]);
                if (kind === "browser") return actions.openBrowser(tab.key);
                const choose = () => actions.update((p) => chooseSide(p, tab.key, kind));
                const read = cwd === null ? null : readFor(client, kind, cwd);
                if (!read) return choose();
                // Once what it shows is read (as the pointer came to it, mostly), so it's drawn whole from its first frame; not
                // waiting long for a slow read (a big diff), which then comes in after.
                void Promise.race([read, new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(choose));
              }}
            />
          )
        )}
      </div>
    </section>
  );
}

/**
 * Reads what a kind of tab draws, unless it's read already: the changes' diff and their branch's
 * commits, the worktree's files, its CI files. Null for one that reads nothing first.
 */
function readFor(client: QueryClient, kind: SingleKind | "browser" | "pr" | "files", cwd: string): Promise<unknown> | null {
  if (kind === "changes") return Promise.all([client.ensureQueryData(diffQuery(cwd, "all")), client.ensureQueryData(commitsQuery(cwd))]);
  if (kind === "files") return client.ensureQueryData(filesQuery(cwd));
  if (kind === "ci") return client.ensureQueryData(ciQuery(cwd));
  return null;
}

const KINDS: Record<SingleKind | "browser" | "pr" | "files", { label: string; icon: LucideIcon }> = {
  changes: { label: "Changes", icon: FileDiff },
  files: { label: "Files", icon: Files },
  browser: { label: "Browser", icon: Globe },
  pr: { label: "PR", icon: GitPullRequest },
  ci: { label: "CI", icon: Workflow },
  terminal: { label: "Terminal", icon: SquareTerminal },
};

/** A tab's icon and name: a pull request's by its number, a browser tab's by its page's title (or host). */
function useTabName(tab: SideTab): { label: string; icon?: LucideIcon } {
  const page = useBrowserState(tab.kind === "browser" ? tab.id : null);
  if (tab.kind === "new") return { label: "New tab" };
  if (tab.kind === "pr" && tab.url) return { label: `PR #${/\/pull\/(\d+)/.exec(tab.url)?.[1] ?? ""}`, icon: GitPullRequest };
  if (tab.kind === "browser") return { label: page?.title.trim() || hostOf(page?.url) || "Browser", icon: Globe };
  return KINDS[tab.kind];
}

const hostOf = (url: string | undefined) => {
  if (!url || url === "about:blank") return null;
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};

/** The column's tabs, looking like the chat's: an × on each, each to be dragged to another place among them, and a + for a new one; then, at the right, the header's buttons. */
function SideTabs({ panes, actions, toggles }: { panes: Panes; actions: SideActions; toggles: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".side-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [panes.shown]);
  return (
    <Tabs.Root className="bar side-tabs" value={panes.shown ?? ""} activationMode="manual" onValueChange={actions.show}>
      <Tabs.List
        ref={list}
        className="side-tab-list"
        aria-label="Side panel tabs"
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        <SortableTabs
          ids={panes.side.map((tab) => tab.key)}
          onMove={(from, to) =>
            actions.update((p) => ({ ...p, side: arrayMove(p.side, p.side.findIndex((t) => t.key === from), p.side.findIndex((t) => t.key === to)) }))
          }
        >
          {panes.side.map((tab) => (
            <SideTabItem key={tab.key} tab={tab} selected={tab.key === panes.shown} onClose={() => actions.close(tab.key)} />
          ))}
        </SortableTabs>
      </Tabs.List>
      <Tip label="New tab">
        <button type="button" className="icon-button tab-add" aria-label="New tab" onClick={() => actions.update((p) => openSide(p, "new"))}>
          <span className="tab-add-look">
            <Plus size={12} />
          </span>
        </button>
      </Tip>
      {toggles}
    </Tabs.Root>
  );
}

/** A tab in the column, dragged by any of it, with an × (a lone new tab's closes the column). */
function SideTabItem({ tab, selected, onClose }: { tab: SideTab; selected: boolean; onClose?: () => void }) {
  const { label, icon: Icon } = useTabName(tab);
  const { ref, style, listeners, dragging } = useSortableTab(tab.key);
  return (
    <div
      ref={ref}
      style={style}
      className={clsx("side-tab", selected && "selected", dragging && "dragging")}
      data-side-tab={tab.kind}
      {...listeners}
      onAuxClick={(e) => {
        if (e.button === 1) onClose?.();
      }}
    >
      <Tabs.Trigger value={tab.key} className="side-tab-main">
        {Icon && <Icon size={13} />}
        <span className="label">{label}</span>
      </Tabs.Trigger>
      {onClose && (
        <button type="button" className="side-tab-close" aria-label={`Close ${label}`} onClick={onClose}>
          <X size={12} />
        </button>
      )}
    </div>
  );
}

/** What a new tab can become, in pairs a little apart: the worktree's changes and files; the terminal and the browser; pull requests and CI. */
const NEW_TAB_GROUPS = [
  ["changes", "files"],
  ["terminal", "browser"],
  ["pr", "ci"],
] as const;

/** Each pane a new tab can become, as usage data names it. */
const PANES: Record<SingleKind | "browser" | "pr" | "files", Pane> = { changes: "changes", files: "files", terminal: "terminal", browser: "browser", pr: "pull_request", ci: "ci" };

/** What a new tab can become, in the middle of the column; changes or CI, open already, goes to its tab. What one shows is read as the pointer (or the focus) comes to it. */
function NewTab({
  hasFolder,
  onRead,
  onChoose,
}: {
  hasFolder: boolean;
  onRead: (kind: SingleKind | "browser" | "pr" | "files") => void;
  onChoose: (kind: SingleKind | "browser" | "pr" | "files") => void;
}) {
  const groups = NEW_TAB_GROUPS.map((group) => group.filter((kind) => hasFolder || kind === "browser" || kind === "pr")).filter((group) => group.length > 0);
  return (
    <div className="side-new">
      {groups.map((group) => (
        <div key={group[0]} className="side-new-group">
          {group.map((kind) => {
            const { label, icon: Icon } = KINDS[kind];
            return (
              <button key={kind} type="button" className="list-item large side-new-option" onPointerEnter={() => onRead(kind)} onFocus={() => onRead(kind)} onClick={() => onChoose(kind)}>
                <Icon size={16} />
                <span className="label">{label}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
