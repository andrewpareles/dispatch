import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, errorMessage } from "./api";
import { useErrorPopup } from "./ui/ErrorPopups";

/**
 * The GitHub account linked to the Dispatch account, which PR reviewers go by (a pull request's author): its login (null,
 * none; undefined, not read yet); and linking one, GitHub's sign-in in the browser, as Settings › Account and the Kanban's
 * PR Reviewers do (docs/design.md, Settings).
 */
export function useGitHubLink() {
  const client = useQueryClient();
  const login = useQuery({ queryKey: ["github-linked"], queryFn: api.gitHubLinked }).data;
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connect = () => {
    setConnecting(true);
    setError(null);
    api
      .connectGitHub()
      .then(
        (linked) => void (linked && client.setQueryData(["github-linked"], linked)),
        (err: unknown) => setError(errorMessage(err)),
      )
      .finally(() => setConnecting(false));
  };
  const cancel = () => void api.cancelGitHub();
  useErrorPopup(error, "Couldn’t connect GitHub");
  return { login, connecting, connect, cancel };
}
