import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { FoundFile } from "../shared/types";
import { api, platform } from "./api";
import { useFileMenu } from "./fileMenu";
import { MenuOn } from "./RightClickMenu";
import { Tip } from "./Tip";

/** Where a chat's replies find the files they mention, and what clicking one does. */
interface FileLinkTarget {
  worktree: string;
  open: (file: string, line: number | null) => void;
}

const FileLinkContext = createContext<FileLinkTarget | null>(null);

/** Inside, replies link the files they mention in the chat's worktree; with no worktree, they don't. */
export function FileLinks({ worktree, onOpen, children }: { worktree: string | null; onOpen?: (file: string, line: number | null) => void; children: ReactNode }) {
  const target = useMemo(() => (worktree && onOpen ? { worktree, open: onOpen } : null), [worktree, onOpen]);
  return <FileLinkContext.Provider value={target}>{children}</FileLinkContext.Provider>;
}

/**
 * A file as replies mention one: a path, then maybe :line (and :column) or #Lline. Only what looks
 * like a file (with a folder or an extension) and isn't a web address.
 */
export function parseFileRef(text: string): { path: string; line: number | null } | null {
  const match = /^(.+?)(?::(\d+)(?::\d+)?(?:-\d+)?|#L(\d+)(?:-L?\d+)?)?$/.exec(text.trim());
  if (!match) return null;
  const file = match[1].replace(/^file:\/\//, "");
  if (/\s/.test(file) || /^[a-z][a-z0-9+.-]*:/i.test(file)) return null;
  if (!file.includes("/") && !/\.[A-Za-z0-9]+$/.test(file)) return null;
  return { path: file, line: Number(match[2] ?? match[3]) || null };
}

/** A link's target with %-escapes undone, as far as they can be. */
export function decoded(href: string): string {
  try {
    return decodeURI(href);
  } catch {
    return href;
  }
}

/** The paths a reply's text mentions, in `code` and as link targets. */
function mentionedPaths(text: string): string[] {
  const paths = new Set<string>();
  for (const [, code] of text.matchAll(/(?<!`)`([^`\n]+)`(?!`)/g)) {
    const ref = parseFileRef(code);
    if (ref) paths.add(ref.path);
  }
  for (const [, href] of text.matchAll(/\]\(<?([^)\s>]+)>?\)/g)) {
    const ref = parseFileRef(decoded(href));
    if (ref) paths.add(ref.path);
  }
  return [...paths].sort();
}

/** What a reply links: the files among the paths it mentions, by each path as written. */
export function useFileLinks(text: string): { target: FileLinkTarget; found: Record<string, FoundFile> } | null {
  const target = useContext(FileLinkContext);
  const paths = useMemo(() => (target ? mentionedPaths(text) : []), [target, text]);
  const { data } = useQuery({
    queryKey: ["files", target?.worktree, paths],
    queryFn: () => api.findFiles(target!.worktree, paths),
    enabled: target !== null && paths.length > 0,
    staleTime: 10_000,
    // While a reply streams, its links stay as they were until the next look.
    placeholderData: keepPreviousData,
  });
  // The same object while nothing changes, so the reply's parts aren't drawn anew.
  return useMemo(() => (target && data ? { target, found: data } : null), [target, data]);
}

/**
 * A file a reply mentions: clicking it opens it beside the chat (at its line); right-clicking it
 * opens it in an editor, shows it in Finder or copies its path.
 */
export function FileLink({ file, line, target, children }: { file: FoundFile; line: number | null; target: FileLinkTarget; children: ReactNode }) {
  const fileMenu = useFileMenu();
  return (
    <MenuOn entries={() => fileMenu(file.path, file.relative)}>
      <span className="file-link-wrap">
        <Tip label={`Open ${file.path}`}>
          {/* In the Files tab beside the chat; ⌘-clicked (Ctrl, off a Mac), in the app the system opens it with. */}
          <button
            type="button"
            className="file-link link"
            onClick={(event) => (platform === "darwin" ? event.metaKey : event.ctrlKey) ? void api.openInEditor("system", file.path).catch(() => {}) : target.open(file.path, line)}
          >
            {children}
          </button>
        </Tip>
      </span>
    </MenuOn>
  );
}
