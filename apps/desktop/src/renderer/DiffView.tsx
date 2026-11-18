import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useMemo, useRef, type ReactNode } from "react";
import { Decoration, Diff, Hunk, parseDiff, type ChangeData, type FileData } from "react-diff-view";
import "react-diff-view/style/index.css";
import { api, errorMessage } from "./api";
import { RightClickMenu } from "./RightClickMenu";
import "./DiffView.css";

/** Files with more changed lines than this start collapsed, so the pane opens quickly. */
const LARGE = 1000;

/** A unified diff's files; parseDiff makes one nameless file of an empty diff. */
export const diffFiles = (diff: string): FileData[] => (diff.trim() ? parseDiff(diff) : []);

/**
 * A worktree's uncommitted changes, file by file, refreshed every few seconds. Right-clicking a
 * file's changes offers to edit it (at the line right-clicked), in the Files tab.
 */
export function DiffView({ cwd, onEdit }: { cwd: string; onEdit(file: string, line: number | null): void }) {
  // The line right-clicked, for Edit file: its number in the file as it is now.
  const clicked = useRef<number | null>(null);
  const { data, error } = useQuery({
    queryKey: ["diff", cwd],
    queryFn: () => api.getDiff(cwd),
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  });
  const files = useMemo(() => (data === undefined ? undefined : diffFiles(data)), [data]);

  if (error) return <p className="error">{errorMessage(error)}</p>;
  if (!files) return null;
  if (files.length === 0) return <p className="empty">No uncommitted changes</p>;
  return (
    <div className="changes">
      {files.map((file) =>
        file.type === "delete" ? (
          <ChangedFile key={`${file.oldPath}\0${file.newPath}`} file={file} />
        ) : (
          <RightClickMenu key={`${file.oldPath}\0${file.newPath}`} entries={[{ label: "Edit file", key: "e", run: () => onEdit(`${cwd}/${file.newPath}`, clicked.current) }]}>
            <div
              onContextMenu={(e) => {
                // The new side's number, in the row's second gutter; a removed line has none.
                const number = (e.target as Element).closest("tr")?.querySelectorAll(".diff-gutter")[1]?.textContent?.trim();
                clicked.current = number ? Number(number) : null;
              }}
            >
              <ChangedFile file={file} />
            </div>
          </RightClickMenu>
        ),
      )}
    </div>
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
}

export const ChangedFile = memo(function ChangedFile({ file, widgets, onLineClick, footer }: ChangedFileProps) {
  const { added, removed } = useMemo(() => countLines(file), [file]);
  const gutterEvents = useMemo(() => onLineClick && { onClick: ({ change }: { change: ChangeData | null }) => change && onLineClick(change) }, [onLineClick]);
  const name = file.type === "delete" ? file.oldPath : file.newPath;
  return (
    <Collapsible.Root className="changed-file" defaultOpen={added + removed <= LARGE}>
      <Collapsible.Trigger className="changed-file-header">
        <ChevronRight size={12} className="changed-file-chevron" />
        <span className="changed-file-name">{file.type === "rename" ? `${file.oldPath} → ${file.newPath}` : name}</span>
        {file.hunks.length > 0 && (
          <span className="changed-file-counts">
            <span className="added">+{added}</span>
            <span className="removed">−{removed}</span>
          </span>
        )}
      </Collapsible.Trigger>
      <Collapsible.Content>
        {file.hunks.length > 0 ? (
          <Diff
            viewType="unified"
            diffType={file.type}
            hunks={file.hunks}
            widgets={widgets}
            gutterEvents={gutterEvents}
            className={onLineClick ? "commentable" : undefined}
          >
            {(hunks) =>
              hunks.flatMap((hunk) => [
                <Decoration key={`@${hunk.content}`}>{hunk.content}</Decoration>,
                <Hunk key={hunk.content} hunk={hunk} />,
              ])
            }
          </Diff>
        ) : (
          file.isBinary && <p className="changed-file-note">Binary file</p>
        )}
        {footer}
      </Collapsible.Content>
    </Collapsible.Root>
  );
});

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
