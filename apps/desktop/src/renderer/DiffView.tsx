import { queryOptions, useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { ArrowUpRight, ChevronRight, Code, File, FileText, ImageIcon, type LucideIcon } from "lucide-react";
import { Collapsible, Tabs } from "radix-ui";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Decoration, Diff, Hunk, parseDiff, type ChangeData, type FileData, type HunkData, type HunkTokens } from "react-diff-view";
import { Group, Panel, Separator } from "react-resizable-panels";
import "react-diff-view/style/index.css";
import type { ChangesScope, CommitSummary, PullRequestSummary } from "../shared/types";
import { api, errorMessage } from "./api";
import { ErrorNote } from "./ErrorNote";
import { useFileMenu } from "./fileMenu";
import { PullRequestIcon } from "./PullRequestIcon";
import { useProjectStatus } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ago } from "./time";
import { Tip } from "./Tip";
import "./DiffView.css";
import "./tokens.css";

/** Files with more changed lines than this start collapsed, so the pane opens quickly. */
const LARGE = 1000;

/** The diffs parsed last, by their text: one shown again has the same files, whose lines' colors are worked out already. */
const parsed = new Map<string, FileData[]>();

/**
 * A unified diff's files. parseDiff makes one nameless file of an empty diff, and calls an empty
 * file added or deleted (no ---/+++ lines) changed: its all-zero blob on one side says which.
 */
export function diffFiles(diff: string): FileData[] {
  let files = parsed.get(diff);
  if (!files) {
    files = diff.trim()
      ? parseDiff(diff).map((file) =>
          file.type !== "modify" ? file : /^0+$/.test(file.newRevision) ? { ...file, type: "delete" } : /^0+$/.test(file.oldRevision) ? { ...file, type: "add" } : file,
        )
      : [];
    parsed.set(diff, files);
    // A few: a worktree's changes, a commit's, a pull request's.
    while (parsed.size > 8) parsed.delete(parsed.keys().next().value!);
  }
  return files;
}

/** A worktree's changes shown: one commit's (by its hash), rather than all of its branch's or those not committed yet. */
const isCommit = (scope: ChangesScope) => scope !== "all" && scope !== "uncommitted";

/** A worktree's changes, with their files' colors, so their lines show colored from the first frame. */
export const diffQuery = (cwd: string, scope: ChangesScope) =>
  queryOptions({
    queryKey: ["diff", cwd, scope],
    queryFn: async () => {
      const diff = await api.getDiff(cwd, scope);
      await loadHighlighters(diff);
      return diff;
    },
  });

/** A worktree's branch's commits, since it left its base. */
export const commitsQuery = (cwd: string) => queryOptions({ queryKey: ["commits", cwd], queryFn: () => api.branchCommits(cwd) });

const keyOf = (file: FileData) => `${file.oldPath}\0${file.newPath}`;

/**
 * A worktree's changes, file by file. At the left, its files (picking one goes to it), and under
 * them, as much room as the user gives them, which changes they are (all its branch's since it left
 * its base, those not committed yet, or one of its commits') and its branch's pull requests, which
 * open beside it. At the right, their lines, looked at again every few seconds. A file's ↗ edits
 * it in the Files tab; its ⋯ (or right-click) menu does too, at the line right-clicked, and opens
 * it elsewhere or copies its path.
 */
export function DiffView({ cwd, projectId, onEdit, onOpenPr }: { cwd: string; projectId: string | null; onEdit(file: string, line: number | null): void; onOpenPr(url: string): void }) {
  // The line right-clicked, for Edit file: its number in the file as it is now.
  const clicked = useRef<number | null>(null);
  const fileMenu = useFileMenu();
  const [scope, setScope] = useState<ChangesScope>("all");
  const commit = isCommit(scope);
  const commits = useQuery({ ...commitsQuery(cwd), refetchInterval: 5000, refetchOnWindowFocus: true }).data;
  const prs = useProjectStatus(projectId)?.[cwd]?.prs;
  const { data, error, refetch } = useQuery({
    ...diffQuery(cwd, scope),
    // A commit's changes stay as they are.
    refetchInterval: commit ? false : 5000,
    refetchOnWindowFocus: !commit,
    staleTime: commit ? Infinity : 0,
  });
  const files = useMemo(() => (data === undefined ? undefined : diffFiles(data)), [data]);
  // Files opened or closed by hand, by key; the others open unless they're long.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const nodes = useRef(new Map<string, HTMLElement>());
  // A file's lines are drawn once it's near the view, a view's height either way, so a long diff shows
  // at once: to start with, those of the files in the first two window heights.
  const scroller = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState<ReadonlySet<string>>(() => new Set());
  const first = useMemo(() => firstFiles(files ?? []), [files]);
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const keys = new Map<Element, string>([...nodes.current].map(([key, el]) => [el, key]));
    const observer = new IntersectionObserver(
      (entries) => {
        const seen = entries.flatMap((e) => (e.isIntersecting && keys.has(e.target) ? [keys.get(e.target)!] : []));
        if (seen.length > 0) setNear((now) => (seen.every((key) => now.has(key)) ? now : new Set([...now, ...seen])));
      },
      { root, rootMargin: "100% 0px" },
    );
    for (const el of keys.keys()) observer.observe(el);
    return () => observer.disconnect();
  }, [files]);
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
    setNear((now) => (now.has(key) ? now : new Set([...now, key])));
    requestAnimationFrame(() => nodes.current.get(key)?.scrollIntoView({ block: "start" }));
  };

  return (
    <div className="review">
      <Group orientation="horizontal" className="review-split">
        <Panel id="review-list" defaultSize="36%" minSize="150px" className="review-list">
          <Group orientation="vertical">
            <Panel id="review-files" minSize="40px" className="review-files">
              {files?.map((file) => (
                <button key={keyOf(file)} type="button" className="review-file" data-type={file.type} onClick={() => goTo(keyOf(file))}>
                  <FileLabel file={file} />
                </button>
              ))}
            </Panel>
            <Separator className="split-handle-row" />
            <Panel id="review-history" defaultSize="40%" minSize="64px">
              <History commits={commits ?? []} prs={prs ?? []} scope={scope} onShow={show} onOpenPr={onOpenPr} />
            </Panel>
          </Group>
        </Panel>
        <Separator className="split-handle" />
        <Panel id="review-lines" minSize="200px" className="review-lines">
          {error ? (
            <ErrorNote onRetry={() => void refetch()}>{errorMessage(error)}</ErrorNote>
          ) : !files ? null : files.length === 0 ? (
            <p className="empty">{scope === "uncommitted" ? "No uncommitted changes" : "No changes"}</p>
          ) : (
            <div className="changes" ref={scroller}>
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
                        lines={near.has(key) || first.has(key)}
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

/**
 * Under the files, a tab each: which changes show (all the branch's, those not committed yet, or one
 * of its commits'), and the branch's pull requests, newest first, one clicked opening beside it.
 */
function History({ commits, prs, scope, onShow, onOpenPr }: { commits: CommitSummary[]; prs: PullRequestSummary[]; scope: ChangesScope; onShow(scope: ChangesScope): void; onOpenPr(url: string): void }) {
  const choice = (value: ChangesScope, label: string, detail?: string) => (
    <button key={value} type="button" className={clsx("review-scope", scope === value && "selected")} aria-pressed={scope === value} onClick={() => onShow(value)}>
      <span className="label">{label}</span>
      {detail && <span className="review-scope-detail">{detail}</span>}
    </button>
  );
  const tab = (value: string, label: string, count: number) => (
    <Tabs.Trigger value={value} className="review-history-tab">
      <span className="label">{label}</span>
      <span className="review-history-count">{count}</span>
    </Tabs.Trigger>
  );
  return (
    <Tabs.Root className="review-history" defaultValue="commits">
      <Tabs.List className="review-history-tabs">
        {tab("commits", "Commits", commits.length)}
        {tab("prs", "Past PRs", prs.length)}
      </Tabs.List>
      <Tabs.Content value="commits" className="review-history-list">
        {choice("all", "All changes")}
        {choice("uncommitted", "Uncommitted changes")}
        {commits.map((c) => choice(c.hash, c.subject, `${c.short} · ${c.author} · ${ago(c.at, true)}`))}
      </Tabs.Content>
      <Tabs.Content value="prs" className="review-history-list">
        {prs.length === 0 ? (
          <p className="empty">No pull requests</p>
        ) : (
          prs.map((pr) => (
            <button key={pr.url} type="button" className="review-scope review-pr" onClick={() => onOpenPr(pr.url)}>
              <span className="label">
                <PullRequestIcon pr={pr} size={13} />
                {pr.title}
              </span>
              <span className="review-scope-detail">{`#${pr.number} · ${pr.author} · ${ago(pr.createdAt, true)}`}</span>
            </button>
          ))
        )}
      </Tabs.Content>
    </Tabs.Root>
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
  /** Whether its lines are drawn yet, when what holds it draws them as they near the view: until then, the room they take. */
  lines?: boolean;
}

/** A diff line's height, and a hunk's @@ line's: undrawn, a file's lines take as much room as they would unwrapped. */
const LINE = 18;
const DECORATION = 22;
/** A file's row's height. */
const HEADER = 28;

/** How tall a file's lines are at the least: as many as there are, none wrapping. */
const linesHeight = (file: FileData) =>
  file.hunks.reduce((height, hunk) => height + hunk.changes.length * LINE + (hunk.oldStart > 1 || hunk.newStart > 1 ? DECORATION : 0), 0);

/** The files the first two window heights of the changes start with, as far as that's told before they're drawn: their lines are drawn first. */
function firstFiles(files: FileData[]): Set<string> {
  const keys = new Set<string>();
  let top = 0;
  for (const file of files) {
    if (top > 2 * window.innerHeight) break;
    keys.add(keyOf(file));
    top += HEADER + (startsOpen(file) ? linesHeight(file) : 0);
  }
  return keys;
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
export const ChangedFile = memo(function ChangedFile({ file, widgets, onLineClick, footer, actions, open, onOpenChange, lines = true }: ChangedFileProps) {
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
        {file.hunks.length > 0 ? (
          lines ? <FileLines file={file} widgets={widgets} onLineClick={onLineClick} /> : <div style={{ height: linesHeight(file) }} />
        ) : (
          file.isBinary && <p className="changed-file-note">Binary file</p>
        )}
        {footer}
      </Collapsible.Content>
    </Collapsible.Root>
  );
});

/** At most this many lines a table: a longer file's lines are several, each laid out and drawn only near the view, so a resize, say, lays out only those. */
const CHUNK = 200;
/** A piece of a hunk cut to fit a table: its key, and whether it's the hunk's first (under its @@ line). */
const pieces = new WeakMap<HunkData, { key: string; first: boolean }>();
const chunked = new WeakMap<HunkData[], { hunks: HunkData[]; height: number }[]>();

/** A long file's hunks as tables of at most CHUNK lines, a long hunk cut across several; each with its height, unwrapped. */
function chunksOf(hunks: HunkData[]): { hunks: HunkData[]; height: number }[] {
  const known = chunked.get(hunks);
  if (known) return known;
  const chunks: { hunks: HunkData[]; height: number }[] = [];
  let chunk = { hunks: [] as HunkData[], height: 0 };
  let lines = 0;
  for (const hunk of hunks) {
    for (let from = 0; from < hunk.changes.length; ) {
      if (lines === CHUNK) {
        chunks.push(chunk);
        chunk = { hunks: [], height: 0 };
        lines = 0;
      }
      const take = Math.min(CHUNK - lines, hunk.changes.length - from);
      const piece = take === hunk.changes.length ? hunk : { ...hunk, changes: hunk.changes.slice(from, from + take) };
      pieces.set(piece, { key: `${hunk.content}:${from}`, first: from === 0 });
      chunk.hunks.push(piece);
      chunk.height += take * LINE + (from === 0 && (hunk.oldStart > 1 || hunk.newStart > 1) ? DECORATION : 0);
      lines += take;
      from += take;
    }
  }
  if (chunk.hunks.length > 0) chunks.push(chunk);
  chunked.set(hunks, chunks);
  return chunks;
}

/** A file's changed lines, only while they're shown; each hunk after the file's top under its @@ line. */
function FileLines({ file, widgets, onLineClick }: Pick<ChangedFileProps, "file" | "widgets" | "onLineClick">) {
  const tokens = useHighlighted(file);
  const gutterEvents = useMemo(() => onLineClick && { onClick: ({ change }: { change: ChangeData | null }) => change && onLineClick(change) }, [onLineClick]);
  const table = (hunks: HunkData[]) => (
    <Diff viewType="unified" diffType={file.type} hunks={hunks} tokens={tokens} widgets={widgets} gutterEvents={gutterEvents} className={onLineClick ? "commentable" : undefined}>
      {(shown) =>
        shown.flatMap((hunk) => {
          const piece = pieces.get(hunk);
          return [
            ...((piece?.first ?? true) && (hunk.oldStart > 1 || hunk.newStart > 1) ? [<Decoration key={`@${hunk.content}`}>{hunk.content}</Decoration>] : []),
            <Hunk key={piece?.key ?? hunk.content} hunk={hunk} />,
          ];
        })
      }
    </Diff>
  );
  if (file.hunks.reduce((n, hunk) => n + hunk.changes.length, 0) <= CHUNK) return table(file.hunks);
  // The tables' columns are as wide in each (fixed), so they line up as one.
  return chunksOf(file.hunks).map((chunk, i) => (
    <div key={i} className="diff-chunk" style={{ containIntrinsicSize: `auto ${chunk.height}px` }}>
      {table(chunk.hunks)}
    </div>
  ));
}

/** Each file name's highlighter once its language has loaded (null for none): files shown after are colored from their first frame. */
const highlighters = new Map<string, ((hunks: HunkData[]) => HunkTokens) | null>();
/** Each file's lines' colors once worked out, by its hunks: the same while its diff is (see `diffFiles`). */
const tokenized = new WeakMap<HunkData[], HunkTokens | undefined>();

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
    if (!tokenized.has(file.hunks)) {
      let tokens: HunkTokens | undefined;
      try {
        tokens = run(file.hunks);
      } catch {
        tokens = undefined;
      }
      tokenized.set(file.hunks, tokens);
    }
    return tokenized.get(file.hunks);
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
