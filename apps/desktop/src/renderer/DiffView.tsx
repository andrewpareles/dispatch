import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowUpRight, ChevronRight, Code, File, FileText, ImageIcon, type LucideIcon } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Decoration, Diff, Hunk, parseDiff, type ChangeData, type FileData, type HunkData, type HunkTokens } from "react-diff-view";
import { Group, Panel, Separator } from "react-resizable-panels";
import "react-diff-view/style/index.css";
import type { ChangesScope, CommitSummary } from "../shared/types";
import { api, errorMessage } from "./api";
import { useFileMenu } from "./fileMenu";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ago } from "./time";
import { Tip } from "./Tip";
import "./DiffView.css";
import "./tokens.css";

/** Files with more changed lines than this start collapsed, so the pane opens quickly. */
const LARGE = 1000;

/**
 * A unified diff's files. parseDiff makes one nameless file of an empty diff, and calls an empty
 * file added or deleted (no ---/+++ lines) changed: its all-zero blob on one side says which.
 */
export const diffFiles = (diff: string): FileData[] =>
  diff.trim()
    ? parseDiff(diff).map((file) =>
        file.type !== "modify" ? file : /^0+$/.test(file.newRevision) ? { ...file, type: "delete" } : /^0+$/.test(file.oldRevision) ? { ...file, type: "add" } : file,
      )
    : [];

/** A worktree's changes shown: one commit's (by its hash), rather than all of its branch's or those not committed yet. */
const isCommit = (scope: ChangesScope) => scope !== "all" && scope !== "uncommitted";

const keyOf = (file: FileData) => `${file.oldPath}\0${file.newPath}`;

/**
 * A worktree's changes, file by file. At the left, its files (picking one goes to it) and which
 * changes they are: all its branch's since it left its base, those not committed yet, or one of
 * its commits'. At the right, their lines, looked at again every few seconds. A file's ↗ edits
 * it in the Files tab; its ⋯ (or right-click) menu does too, at the line right-clicked, and opens
 * it elsewhere or copies its path.
 */
export function DiffView({ cwd, onEdit }: { cwd: string; onEdit(file: string, line: number | null): void }) {
  // The line right-clicked, for Edit file: its number in the file as it is now.
  const clicked = useRef<number | null>(null);
  const fileMenu = useFileMenu();
  const [scope, setScope] = useState<ChangesScope>("all");
  const commit = isCommit(scope);
  const commits = useQuery({ queryKey: ["commits", cwd], queryFn: () => api.branchCommits(cwd), refetchInterval: 5000, refetchOnWindowFocus: true }).data;
  const { data, error } = useQuery({
    queryKey: ["diff", cwd, scope],
    // With its files' colors, so their lines show colored from the first frame.
    queryFn: async () => {
      const diff = await api.getDiff(cwd, scope);
      await loadHighlighters(diff);
      return diff;
    },
    // A commit's changes stay as they are.
    refetchInterval: commit ? false : 5000,
    refetchOnWindowFocus: !commit,
    staleTime: commit ? Infinity : 0,
  });
  const files = useMemo(() => (data === undefined ? undefined : diffFiles(data)), [data]);
  // Files opened or closed by hand, by key; the others open unless they're long.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const nodes = useRef(new Map<string, HTMLElement>());
  // A commit shown that's gone since (amended, say): all the changes again.
  useEffect(() => {
    if (commit && commits && !commits.some((c) => c.hash === scope)) setScope("all");
  }, [commit, commits, scope]);
  const show = (next: ChangesScope) => {
    setScope(next);
    setOpened({});
  };
  const goTo = (key: string) => {
    setOpened((current) => ({ ...current, [key]: true }));
    requestAnimationFrame(() => nodes.current.get(key)?.scrollIntoView({ block: "start" }));
  };

  return (
    <div className="review">
      <Group orientation="horizontal" className="review-split">
        <Panel id="review-list" defaultSize="36%" minSize="150px" className="review-list">
          <div className="review-files">
            {files?.map((file) => (
              <button key={keyOf(file)} type="button" className="review-file" data-type={file.type} onClick={() => goTo(keyOf(file))}>
                <FileLabel file={file} />
              </button>
            ))}
          </div>
          <Commits commits={commits ?? []} scope={scope} onShow={show} />
        </Panel>
        <Separator className="split-handle" />
        <Panel id="review-lines" minSize="200px" className="review-lines">
          {error ? (
            <p className="error">{errorMessage(error)}</p>
          ) : !files ? null : files.length === 0 ? (
            <p className="empty">{scope === "uncommitted" ? "No uncommitted changes" : "No changes"}</p>
          ) : (
            <div className="changes">
              {files.map((file) => {
                const key = keyOf(file);
                const gone = file.type === "delete";
                const relative = gone ? file.oldPath : file.newPath;
                const path = `${cwd}/${relative}`;
                const menu = (line: () => number | null): MenuEntry[] =>
                  gone ? fileMenu(path, relative, true) : [{ label: "Edit file", key: "e", run: () => onEdit(path, line()) }, ...fileMenu(path, relative)];
                return (
                  <RightClickMenu key={key} entries={menu(() => clicked.current)}>
                    <div
                      ref={(el) => {
                        if (el) nodes.current.set(key, el);
                        else nodes.current.delete(key);
                      }}
                      onContextMenu={(e) => {
                        // The new side's number, in the row's second gutter; a removed line has none.
                        const number = (e.target as Element).closest("tr")?.querySelectorAll(".diff-gutter")[1]?.textContent?.trim();
                        clicked.current = number ? Number(number) : null;
                      }}
                    >
                      <ChangedFile
                        file={file}
                        open={opened[key] ?? startsOpen(file)}
                        onOpenChange={(open) => setOpened((current) => ({ ...current, [key]: open }))}
                        actions={
                          <>
                            <Tip label="Edit file">
                              <button type="button" className="row-button" aria-label="Edit file" disabled={gone} onClick={() => onEdit(path, null)}>
                                <ArrowUpRight size={14} />
                              </button>
                            </Tip>
                            <MoreMenu entries={menu(() => null)} />
                          </>
                        }
                      />
                    </div>
                  </RightClickMenu>
                );
              })}
            </div>
          )}
        </Panel>
      </Group>
    </div>
  );
}

/** Which changes show: all the branch's, those not committed yet, or one of its commits'. */
function Commits({ commits, scope, onShow }: { commits: CommitSummary[]; scope: ChangesScope; onShow(scope: ChangesScope): void }) {
  const choice = (value: ChangesScope, label: string, detail?: string) => (
    <button key={value} type="button" className={clsx("review-scope", scope === value && "selected")} aria-pressed={scope === value} onClick={() => onShow(value)}>
      <span className="label">{label}</span>
      {detail && <span className="review-scope-detail">{detail}</span>}
    </button>
  );
  return (
    <Collapsible.Root className="review-commits" defaultOpen>
      <Collapsible.Trigger className="review-commits-head">
        <ChevronRight size={14} className="changed-file-chevron" />
        <span className="label">Commits</span>
        <span className="review-commits-count">{commits.length}</span>
      </Collapsible.Trigger>
      <Collapsible.Content>
        {choice("all", "All changes")}
        {choice("uncommitted", "Uncommitted changes")}
        {commits.map((c) => choice(c.hash, c.subject, `${c.short} · ${c.author} · ${ago(c.at, true)}`))}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

interface ChangedFileProps {
  file: FileData;
  /** Under lines, by their change's key (react-diff-view's getChangeKey): their comments. */
  widgets?: Record<string, ReactNode>;
  /** Clicking a line's number, to comment on it. */
  onLineClick?(change: ChangeData): void;
  /** Under its changes: e.g. comments on lines that have changed since. */
  footer?: ReactNode;
  /** At the right of its row: buttons for the file. */
  actions?: ReactNode;
  /** Whether its lines show, when what holds it decides (told when it's clicked); otherwise they do unless they're long. */
  open?: boolean;
  onOpenChange?(open: boolean): void;
}

/** Whether a file's lines show at first: unless it has none, or too many to show quickly. */
function startsOpen(file: FileData): boolean {
  const { added, removed } = countLines(file);
  return (file.hunks.length > 0 || !!file.isBinary) && added + removed <= LARGE;
}

/** A changed file's kind's icon, its name (green when it's new, red when it's deleted), its folder and its line counts. */
function FileLabel({ file }: { file: FileData }) {
  const { added, removed } = useMemo(() => countLines(file), [file]);
  const path = file.type === "delete" ? file.oldPath : file.newPath;
  const name = path.slice(path.lastIndexOf("/") + 1);
  const folder = path.slice(0, Math.max(path.lastIndexOf("/"), 0));
  const Icon = iconOf(name);
  return (
    <>
      <Icon size={13} className="changed-file-icon" />
      {/* Its folder goes, all of it, where there isn't room; a name too long keeps its end. */}
      <span className="changed-file-path">
        {file.type === "rename" ? (
          <span className="changed-file-name">{`${file.oldPath} → ${file.newPath}`}</span>
        ) : (
          <>
            <FileName name={name} />
            {folder && <span className="changed-file-folder">{folder}</span>}
          </>
        )}
      </span>
      <span className="changed-file-counts">
        {added > 0 && <span className="added">+{added}</span>}
        {removed > 0 && <span className="removed">−{removed}</span>}
      </span>
    </>
  );
}

/** A file's name, cut short in the middle where there isn't room, so its end (its extension) shows: "pnpm-work…ace.yaml". */
function FileName({ name }: { name: string }) {
  const end = name.length > 12 ? name.slice(-8) : "";
  return (
    <span className="changed-file-name">
      <span className="changed-file-name-start">{name.slice(0, name.length - end.length)}</span>
      {end && <span className="changed-file-name-end">{end}</span>}
    </span>
  );
}

/** A changed file: a row with its label and buttons, over its lines, colored by their syntax. */
export const ChangedFile = memo(function ChangedFile({ file, widgets, onLineClick, footer, actions, open, onOpenChange }: ChangedFileProps) {
  const { added, removed } = useMemo(() => countLines(file), [file]);
  // Nothing to show under it: an empty file added or deleted.
  const empty = file.hunks.length === 0 && !file.isBinary && !footer;
  const openness = open === undefined ? { defaultOpen: !empty && added + removed <= LARGE } : { open: open && !empty, onOpenChange };
  return (
    <Collapsible.Root className="changed-file" data-type={file.type} disabled={empty} {...openness}>
      <div className="changed-file-header">
        <Collapsible.Trigger className="changed-file-toggle">
          <ChevronRight size={14} className="changed-file-chevron" />
          <FileLabel file={file} />
        </Collapsible.Trigger>
        {actions}
      </div>
      <Collapsible.Content>
        {file.hunks.length > 0 ? <FileLines file={file} widgets={widgets} onLineClick={onLineClick} /> : file.isBinary && <p className="changed-file-note">Binary file</p>}
        {footer}
      </Collapsible.Content>
    </Collapsible.Root>
  );
});

/** A file's changed lines, only while they're shown; each hunk after the file's top under its @@ line. */
function FileLines({ file, widgets, onLineClick }: Pick<ChangedFileProps, "file" | "widgets" | "onLineClick">) {
  const tokens = useHighlighted(file);
  const gutterEvents = useMemo(() => onLineClick && { onClick: ({ change }: { change: ChangeData | null }) => change && onLineClick(change) }, [onLineClick]);
  return (
    <Diff
      viewType="unified"
      diffType={file.type}
      hunks={file.hunks}
      tokens={tokens}
      widgets={widgets}
      gutterEvents={gutterEvents}
      className={onLineClick ? "commentable" : undefined}
    >
      {(hunks) =>
        hunks.flatMap((hunk) => [
          ...(hunk.oldStart > 1 || hunk.newStart > 1 ? [<Decoration key={`@${hunk.content}`}>{hunk.content}</Decoration>] : []),
          <Hunk key={hunk.content} hunk={hunk} />,
        ])
      }
    </Diff>
  );
}

/** Each file name's highlighter once its language has loaded (null for none): files shown after are colored from their first frame. */
const highlighters = new Map<string, ((hunks: HunkData[]) => HunkTokens) | null>();

/** Loads the highlighters of the files a diff changes, by their names, unless they're loaded. */
async function loadHighlighters(diff: string): Promise<void> {
  const names = new Set<string>();
  for (const [, path] of diff.matchAll(/^(?:\+\+\+ b|--- a)\/(.+)$/gm)) names.add(path.slice(path.lastIndexOf("/") + 1));
  const missing = [...names].filter((name) => !highlighters.has(name));
  if (missing.length === 0) return;
  const { highlighterFor } = await import("./diffHighlight");
  await Promise.all(missing.map(async (name) => highlighters.set(name, await highlighterFor(name).catch(() => null))));
}

/** The file's lines colored by its language's syntax, once that's loaded; plain until then. */
function useHighlighted(file: FileData): HunkTokens | undefined {
  const path = file.type === "delete" ? file.oldPath : file.newPath;
  const name = path.slice(path.lastIndexOf("/") + 1);
  const [, setLoaded] = useState(0);
  useEffect(() => {
    if (highlighters.has(name)) return;
    let current = true;
    import("./diffHighlight")
      .then((m) => m.highlighterFor(name))
      .then(
        (run) => {
          highlighters.set(name, run);
          if (current) setLoaded((n) => n + 1);
        },
        () => {},
      );
    return () => {
      current = false;
    };
  }, [name]);
  const run = highlighters.get(name);
  return useMemo(() => {
    if (!run) return undefined;
    try {
      return run(file.hunks);
    } catch {
      return undefined;
    }
  }, [run, file.hunks]);
}

const CODE = new Set(
  "js jsx mjs cjs ts tsx mts cts json jsonc json5 yaml yml toml ini xml html htm css scss sass less vue svelte astro py rb go rs java kt kts swift m mm c h cc cpp hpp cs php sh bash zsh fish ps1 sql graphql gql lua dart ex exs erl hs scala clj r pl gradle proto tf nix zig".split(" "),
);
const TEXT = new Set("md mdx markdown txt rst adoc".split(" "));
const IMAGE = new Set("png jpg jpeg gif webp svg ico bmp avif heic tif tiff".split(" "));

/** A file's icon by its kind: code, text, an image, or any other file. */
function iconOf(name: string): LucideIcon {
  // A dotfile's whole name is its name (.gitignore), not an extension.
  const extension = name.lastIndexOf(".") > 0 ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  return CODE.has(extension) ? Code : TEXT.has(extension) ? FileText : IMAGE.has(extension) ? ImageIcon : File;
}

function countLines(file: FileData): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const hunk of file.hunks) {
    for (const change of hunk.changes) {
      if (change.type === "insert") added++;
      else if (change.type === "delete") removed++;
    }
  }
  return { added, removed };
}
