import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Collapsible } from "radix-ui";
import { memo, useMemo } from "react";
import { Decoration, Diff, Hunk, parseDiff, type FileData } from "react-diff-view";
import "react-diff-view/style/index.css";
import { api, errorMessage } from "./api";
import "./DiffView.css";

/** Files with more changed lines than this start collapsed, so the pane opens quickly. */
const LARGE = 1000;

/** A worktree's uncommitted changes, file by file, refreshed every few seconds. */
export function DiffView({ cwd }: { cwd: string }) {
  const { data, error } = useQuery({
    queryKey: ["diff", cwd],
    queryFn: () => api.getDiff(cwd),
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  });
  // parseDiff makes one nameless file of an empty diff.
  const files = useMemo(() => (data === undefined ? undefined : data.trim() ? parseDiff(data) : []), [data]);

  if (error) return <p className="error">{errorMessage(error)}</p>;
  if (!files) return null;
  if (files.length === 0) return <p className="empty">No uncommitted changes</p>;
  return (
    <div className="changes">
      {files.map((file) => (
        <ChangedFile key={`${file.oldPath}\0${file.newPath}`} file={file} />
      ))}
    </div>
  );
}

const ChangedFile = memo(function ChangedFile({ file }: { file: FileData }) {
  const { added, removed } = useMemo(() => countLines(file), [file]);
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
          <Diff viewType="unified" diffType={file.type} hunks={file.hunks}>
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
