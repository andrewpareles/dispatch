/** A kind of tab beside the chat that opens once: another of it shows that one instead. */
export type SingleKind = "changes" | "ci" | "terminal";

/**
 * The Files tab: the worktree's files, with those open in it (absolute paths, left to right) and the
 * one in front, to be shown at `line` (again each time `at` changes, as a link to it is clicked).
 */
export type FilesTab = { key: string; kind: "files"; open: string[]; active: string | null; line: number | null; at: number };

/**
 * A tab in the column beside the chat: the worktree's changes, CI or terminal, a browser tab (`id`
 * is its page's), a pull request (null until one's chosen), its files, or a new tab offering the
 * kinds a tab can be.
 */
export type SideTab = { key: string } & ({ kind: SingleKind } | { kind: "browser"; id: string } | { kind: "pr"; url: string | null } | Omit<FilesTab, "key"> | { kind: "new" });

/** What's open with a chat: its tabs in the column beside it (which shows unless the user hid it). */
export interface Panes {
  /** Left to right. */
  side: SideTab[];
  /** The tab shown; null with none. */
  shown: string | null;
}

const NEW: SideTab = { kind: "new", key: "new" };

/** A task's, to start with: no tabs, its column closed; opened so, a new tab's there to choose what to show (withFirstTab). */
export const noPanes: Panes = { side: [], shown: null };

let opened = 0;
/** Pull requests' and new tabs can repeat, so theirs are numbered; a browser tab's is its page's id. A kind that opens once is its own key. */
const keyFor = (kind: SingleKind | "pr" | "new") => (kind === "pr" || kind === "new" ? `${kind}:${++opened}` : kind);

/**
 * Shows the tab of `kind`, adding it at the end if there's none: for "pr", the one for `url` (with
 * none, a new one to choose in). A new tab is always another.
 */
export function openSide(panes: Panes, kind: SingleKind | "new" | "pr", url: string | null = null): Panes {
  const open = kind !== "new" && panes.side.find((t) => t.kind === kind && (t.kind !== "pr" || (url !== null && t.url === url)));
  if (open) return panes.shown === open.key ? panes : { ...panes, shown: open.key };
  const tab: SideTab = kind === "pr" ? { kind, key: keyFor(kind), url } : { kind, key: keyFor(kind) };
  return { ...panes, side: [...panes.side, tab], shown: tab.key };
}

const filesTab = (panes: Panes) => panes.side.find((t): t is FilesTab => t.kind === "files");
const NO_FILES: FilesTab = { kind: "files", key: "files", open: [], active: null, line: null, at: 0 };

/** Changes the Files tab (adding it at the end if there's none) and shows it. */
function withFiles(panes: Panes, change: (tab: FilesTab) => FilesTab): Panes {
  const tab = change(filesTab(panes) ?? NO_FILES);
  const side = panes.side.some((t) => t.key === tab.key) ? panes.side.map((t) => (t.key === tab.key ? tab : t)) : [...panes.side, tab];
  return { ...panes, side, shown: tab.key };
}

/** The file open in the Files tab, in front, at `line`. */
export function openFile(panes: Panes, path: string, line: number | null): Panes {
  return withFiles(panes, (tab) => ({ ...tab, open: tab.open.includes(path) ? tab.open : [...tab.open, path], active: path, line, at: ++opened }));
}

/** An open file to the front of the Files tab. */
export function showFile(panes: Panes, path: string): Panes {
  return withFiles(panes, (tab) => ({ ...tab, active: path, line: null }));
}

/** Closes a file in the Files tab; if it was in front, the one after it is then, else the one before. */
export function closeFile(panes: Panes, path: string): Panes {
  return withFiles(panes, (tab) => {
    const i = tab.open.indexOf(path);
    const open = tab.open.filter((p) => p !== path);
    return { ...tab, open, active: tab.active === path ? (open[i] ?? open[i - 1] ?? null) : tab.active, line: null };
  });
}

/** Shows a browser tab for the page `id`, adding it at the end. */
export function openBrowser(panes: Panes, id: string): Panes {
  const key = `browser:${id}`;
  const side = panes.side.some((t) => t.key === key) ? panes.side : [...panes.side, { kind: "browser" as const, key, id }];
  return { ...panes, side, shown: key };
}

/**
 * Takes a tab out; if it was the one shown, the one after it shows, else the one before. The last
 * tab gives way to a new tab, so the column stays open; a lone new tab stays.
 */
export function closeSide(panes: Panes, key: string): Panes {
  const i = panes.side.findIndex((t) => t.key === key);
  if (i < 0 || isLoneNewTab(panes, key)) return panes;
  const side = panes.side.filter((t) => t.key !== key);
  if (side.length === 0) return { ...panes, side: [NEW], shown: NEW.key };
  return { ...panes, side, shown: panes.shown === key ? (side[i] ?? side[i - 1]).key : panes.shown };
}

/** Whether `key` is the column's only tab, a new tab: closing it closes the column instead. */
export const isLoneNewTab = (panes: Panes, key: string) => panes.side.length === 1 && panes.side[0].key === key && panes.side[0].kind === "new";

/** A new tab becomes one of `kind` in its place, unless that kind is open already: that one shows, and the new tab goes. */
export function chooseSide(panes: Panes, key: string, kind: SingleKind | "pr" | "files"): Panes {
  const open = kind !== "pr" && panes.side.find((t) => t.kind === kind);
  if (open) return { ...closeSide(panes, key), shown: open.key };
  return replace(panes, key, kind === "pr" ? { kind, key: keyFor(kind), url: null } : kind === "files" ? NO_FILES : { kind, key: keyFor(kind) });
}

/** A new tab becomes a browser tab for the page `id`, in its place. */
export function chooseBrowser(panes: Panes, key: string, id: string): Panes {
  return replace(panes, key, { kind: "browser", key: `browser:${id}`, id });
}

function replace(panes: Panes, key: string, tab: SideTab): Panes {
  return { ...panes, side: panes.side.map((t) => (t.key === key ? tab : t)), shown: panes.shown === key ? tab.key : panes.shown };
}

/** A pull request's tab shows the one chosen in it. */
export function choosePullRequest(panes: Panes, key: string, url: string): Panes {
  return { ...panes, side: panes.side.map((t) => (t.key === key && t.kind === "pr" ? { ...t, url } : t)) };
}

/** A chat with no tabs left beside it gets a new tab when the column's shown. */
export function withFirstTab(panes: Panes): Panes {
  if (panes.side.length > 0) return panes;
  return { ...panes, side: [NEW], shown: NEW.key };
}

/** Without a folder there are no changes, CI or terminal to show: only browser tabs, pull requests, files (attachments opened) and new tabs. */
export function withoutFolder(panes: Panes): Panes {
  const side = panes.side.filter((t) => t.kind !== "changes" && t.kind !== "ci" && t.kind !== "terminal");
  if (side.length === panes.side.length) return panes;
  const shown = side.some((t) => t.key === panes.shown) ? panes.shown : (side.at(-1)?.key ?? null);
  return { side, shown };
}
