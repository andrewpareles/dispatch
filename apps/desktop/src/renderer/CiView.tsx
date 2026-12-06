import { queryOptions, useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { api, errorMessage } from "./api";
import { ErrorNote } from "./ErrorNote";
import { EmptyState } from "./ui/EmptyState";

/** A worktree's CI files. */
export const ciQuery = (cwd: string) => queryOptions({ queryKey: ["ci", cwd], queryFn: () => api.ciConfigs(cwd) });

/** The worktree's CI files, a list at the top of the tab: each pipeline links to its runs where the repository's remote tells where they are. */
export function CiView({ cwd }: { cwd: string }) {
  const { data, error, refetch } = useQuery({ ...ciQuery(cwd), refetchOnWindowFocus: true });
  if (error) return <ErrorNote onRetry={() => void refetch()}>{errorMessage(error)}</ErrorNote>;
  if (!data) return null;
  if (data.length === 0) return <EmptyState>No CI files in this worktree</EmptyState>;
  return (
    <div className="ci">
      <ul className="ci-list" aria-label="CI pipelines">
        {data.map((config) => {
          const content = (
            <>
              <span className="ci-text">
                <span className="ci-name">{config.name}</span>
                <span className="ci-detail">
                  {config.provider} · <code>{config.path}</code>
                </span>
              </span>
              {config.url && <ExternalLink size={13} className="ci-link" />}
            </>
          );
          return (
            <li key={config.path}>
              {config.url ? (
                <a className="ci-item" href={config.url} target="_blank" rel="noreferrer">
                  {content}
                </a>
              ) : (
                <div className="ci-item">{content}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
