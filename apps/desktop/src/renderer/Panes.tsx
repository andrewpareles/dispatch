import clsx from "clsx";
import { FileDiff, Files, GitPullRequest, Globe, Plus, SquareTerminal, Workflow, X, type LucideIcon } from "lucide-react";
import { Tabs } from "radix-ui";
import { useEffect, useRef, type ReactNode } from "react";
import { errorMessage } from "./api";
import { BrowserView } from "./BrowserView";
import { CiView } from "./CiView";
import { DiffView } from "./DiffView";
import { FilesView } from "./FilesView";
import { PullRequestView } from "./PullRequestView";
import { prActionLook, usePrAction, type PrAction } from "./prAction";
import { useBrowserState, useProjectStatus, useSubmitReview } from "./queries";
import { chooseSide, choosePullRequest, closeFile, openFile, openSide, showFile, type Panes, type SideTab, type SingleKind } from "./sideTabs";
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

export interface SideActions {
  show(key: string): void;
  update(change: (panes: Panes) => Panes): void;
  /** Closes the tab, and a browser tab's page with it. */
  close(key: string): void;
  /** The new tab `key` becomes a browser tab with a page of its own. */
  openBrowser(key: string): void;
  /** Asks the worktree's agent to open a pull request for its branch. */
  createPr(): void;
  /** Asks it to merge the branch's pull request. */
  mergePr(number: number): void;
}

interface SidePanelProps {
  panes: Panes;
  /** The shown chat's folder: the changes and CI are its. */
  cwd: string | null;
  projectId: string | null;
  /** The worktree shown, whose pull request the banner is about; null when it isn't one. */
  worktreePath: string | null;
  /** False while a dialog covers the app: the browser's page is drawn over it. */
  browserVisible: boolean;
  actions: SideActions;
  /** The header's buttons: they go at the right of the column's top row, where they are while it's hidden too. */
  toggles: ReactNode;
}

/** Beside the chat: a banner at the top for the worktree's pull request, over tabs of changes, the terminal, the browser, pull requests, CI and files. */
export function SidePanel({ panes, cwd, projectId, worktreePath, browserVisible, actions, toggles }: SidePanelProps) {
  const tab = panes.side.find((t) => t.key === panes.shown);
  const banner = usePrAction(useProjectStatus(worktreePath ? projectId : null)?.[worktreePath ?? ""]);
  const submit = useSubmitReview(banner?.kind === "review" ? banner.url : null);
  return (
    <section className="pane side" aria-label="Side panel" data-pane="side">
      {banner && <PullRequestBanner banner={banner} submitting={submit.isPending} onSubmit={() => submit.mutate()} actions={actions} />}
      {banner?.kind === "review" && submit.error && <p className="error banner-error">{errorMessage(submit.error)}</p>}
      <SideTabs panes={panes} actions={actions} toggles={toggles} />
      <div className="side-body">
        {tab?.kind === "changes" && cwd ? (
          <DiffView key={cwd} cwd={cwd} onEdit={(file, line) => actions.update((p) => openFile(p, file, line))} />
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
            onOpen={(file) => actions.update((p) => openFile(p, file, null))}
            onShow={(file) => actions.update((p) => showFile(p, file))}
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
              onChoose={(kind) => (kind === "browser" ? actions.openBrowser(tab.key) : actions.update((p) => chooseSide(p, tab.key, kind)))}
            />
          )
        )}
      </div>
    </section>
  );
}

const KINDS: Record<SingleKind | "browser" | "pr" | "files", { label: string; icon: LucideIcon }> = {
  changes: { label: "Changes", icon: FileDiff },
  files: { label: "Files", icon: Files },
  browser: { label: "Browser", icon: Globe },
  pr: { label: "PR review", icon: GitPullRequest },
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

/** The column's tabs, looking like the chat's: an × on each, and a + for a new one; then, at the right, the header's buttons. */
function SideTabs({ panes, actions, toggles }: { panes: Panes; actions: SideActions; toggles: ReactNode }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(".side-tab.selected")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [panes.shown]);
  return (
    <Tabs.Root className="side-tabs" value={panes.shown ?? ""} activationMode="manual" onValueChange={actions.show}>
      <Tabs.List
        ref={list}
        className="side-tab-list"
        aria-label="Side panel tabs"
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {panes.side.map((tab) => (
          <SideTabItem key={tab.key} tab={tab} selected={tab.key === panes.shown} onClose={() => actions.close(tab.key)} />
        ))}
      </Tabs.List>
      <Tip label="New tab">
        <button type="button" className="icon-button" aria-label="New tab" onClick={() => actions.update((p) => openSide(p, "new"))}>
          <Plus size={15} />
        </button>
      </Tip>
      {toggles}
    </Tabs.Root>
  );
}

function SideTabItem({ tab, selected, onClose }: { tab: SideTab; selected: boolean; onClose(): void }) {
  const { label, icon: Icon } = useTabName(tab);
  return (
    <div
      className={clsx("side-tab", selected && "selected")}
      data-side-tab={tab.kind}
      onAuxClick={(e) => {
        if (e.button === 1) onClose();
      }}
    >
      <Tabs.Trigger value={tab.key} className="side-tab-main">
        {Icon && <Icon size={13} />}
        <span className="label">{label}</span>
      </Tabs.Trigger>
      <button type="button" className="side-tab-close" aria-label={`Close ${label}`} onClick={onClose}>
        <X size={12} />
      </button>
    </div>
  );
}

/** What a new tab can become, in the middle of the column; changes or CI, open already, goes to its tab. */
function NewTab({ hasFolder, onChoose }: { hasFolder: boolean; onChoose(kind: SingleKind | "browser" | "pr" | "files"): void }) {
  const kinds = (["changes", "files", "terminal", "browser", "pr", "ci"] as const).filter((kind) => hasFolder || kind === "browser" || kind === "pr");
  return (
    <div className="side-new">
      {kinds.map((kind) => {
        const { label, icon: Icon } = KINDS[kind];
        return (
          <button key={kind} type="button" className="side-new-option" onClick={() => onChoose(kind)}>
            <Icon size={16} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** At the top of the column, over its tabs: what the worktree's pull request needs next (Create PR, Submit review, Merge PR), on its color. */
function PullRequestBanner({ banner, submitting, onSubmit, actions }: { banner: PrAction; submitting: boolean; onSubmit(): void; actions: SideActions }) {
  const { icon: Icon, label } = prActionLook(banner);
  return (
    <button
      type="button"
      className="pr-banner"
      data-kind={banner.kind}
      disabled={banner.kind === "review" && submitting}
      onClick={() => (banner.kind === "create" ? actions.createPr() : banner.kind === "merge" ? actions.mergePr(banner.number) : onSubmit())}
    >
      <Icon size={14} />
      <span className="label">{label}</span>
    </button>
  );
}
