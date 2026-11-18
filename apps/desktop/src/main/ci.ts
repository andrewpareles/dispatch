import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { glob } from "tinyglobby";
import { parse } from "yaml";
import type { CiConfig } from "../shared/types";

const exec = promisify(execFile);

/** Where the repository is hosted: e.g. github.com and "owner/repo" (GitLab's can have groups in it). */
interface Remote {
  host: string;
  path: string;
}

interface Kind {
  provider: string;
  /** Where its files go, relative to the repository's root. */
  files: string[];
  /** Its files name their pipeline in a top-level `name`. */
  named?: boolean;
  /** Where its runs are, for `file`, on `branch`. */
  runs?(remote: Remote, branch: string | null, file: string): string | undefined;
}

const query = (key: string, value: string | null) => (value ? `?${key}=${encodeURIComponent(value)}` : "");
const on = (host: string) => (remote: Remote) => remote.host === host;

/** The CI systems whose conventional files are looked for, in the order they're listed. */
const KINDS: Kind[] = [
  {
    provider: "GitHub Actions",
    files: [".github/workflows/*.{yml,yaml}"],
    named: true,
    runs: (r, branch, file) =>
      r.host.includes("github")
        ? `https://${r.host}/${r.path}/actions/workflows/${path.basename(file)}${query("query", branch && `branch:${branch}`)}`
        : undefined,
  },
  {
    provider: "GitLab CI",
    files: [".gitlab-ci.yml"],
    runs: (r, branch) => (r.host.includes("gitlab") ? `https://${r.host}/${r.path}/-/pipelines${query("ref", branch)}` : undefined),
  },
  {
    provider: "CircleCI",
    files: [".circleci/config.{yml,yaml}"],
    runs: (r, branch) =>
      on("github.com")(r) || on("bitbucket.org")(r)
        ? `https://app.circleci.com/pipelines/${r.host === "github.com" ? "github" : "bitbucket"}/${r.path}${query("branch", branch)}`
        : undefined,
  },
  {
    provider: "Azure Pipelines",
    files: ["azure-pipelines.{yml,yaml}", ".azure-pipelines/*.{yml,yaml}", ".azuredevops/*.{yml,yaml}"],
    runs: (r) => {
      // https://dev.azure.com/org/project/_git/repo, or ssh.dev.azure.com:v3/org/project/repo
      const parts = r.path.split("/");
      if (r.host === "dev.azure.com" && parts.length >= 2) return `https://dev.azure.com/${parts[0]}/${parts[1]}/_build`;
      if (r.host === "ssh.dev.azure.com" && parts[0] === "v3" && parts.length >= 3) return `https://dev.azure.com/${parts[1]}/${parts[2]}/_build`;
    },
  },
  {
    provider: "Bitbucket Pipelines",
    files: ["bitbucket-pipelines.yml"],
    runs: (r) => (on("bitbucket.org")(r) ? `https://bitbucket.org/${r.path}/pipelines` : undefined),
  },
  { provider: "Travis CI", files: [".travis.yml"], runs: (r) => (on("github.com")(r) ? `https://app.travis-ci.com/github/${r.path}` : undefined) },
  { provider: "Jenkins", files: ["Jenkinsfile"] },
  { provider: "Buildkite", files: [".buildkite/pipeline*.{yml,yaml,json}"] },
  {
    provider: "Gitea Actions",
    files: [".gitea/workflows/*.{yml,yaml}"],
    named: true,
    runs: (r, _branch, file) => `https://${r.host}/${r.path}/actions?workflow=${encodeURIComponent(path.basename(file))}`,
  },
  {
    provider: "Forgejo Actions",
    files: [".forgejo/workflows/*.{yml,yaml}"],
    named: true,
    runs: (r, _branch, file) => `https://${r.host}/${r.path}/actions?workflow=${encodeURIComponent(path.basename(file))}`,
  },
  { provider: "Drone", files: [".drone.{yml,yaml}"] },
  { provider: "Woodpecker CI", files: [".woodpecker.{yml,yaml}", ".woodpecker/*.{yml,yaml}"] },
  { provider: "Cirrus CI", files: [".cirrus.{yml,yaml,star}"], runs: (r) => (on("github.com")(r) ? `https://cirrus-ci.com/github/${r.path}` : undefined) },
  { provider: "AppVeyor", files: ["appveyor.yml", ".appveyor.yml"] },
  { provider: "Semaphore", files: [".semaphore/semaphore.{yml,yaml}"] },
  { provider: "Bitrise", files: ["bitrise.yml"] },
  { provider: "Codemagic", files: ["codemagic.{yaml,yml}"] },
  { provider: "Google Cloud Build", files: ["cloudbuild.{yaml,yml,json}"] },
  { provider: "AWS CodeBuild", files: ["buildspec.{yml,yaml}"] },
];

/** The CI files in the worktree, each with a link to its pipeline's runs where the remote tells where they are. */
export async function ciConfigs(worktree: string): Promise<CiConfig[]> {
  const [remote, branch] = await Promise.all([remoteOf(worktree), branchOf(worktree)]);
  const found = await Promise.all(
    KINDS.map(async (kind) => {
      const files = (await glob(kind.files, { cwd: worktree, dot: true, onlyFiles: true, followSymbolicLinks: false })).sort();
      return Promise.all(
        files.map(async (file): Promise<CiConfig> => {
          const url = remote ? kind.runs?.(remote, branch, file) : undefined;
          return { provider: kind.provider, name: (kind.named && (await pipelineName(path.join(worktree, file)))) || path.basename(file), path: file, ...(url && { url }) };
        }),
      );
    }),
  );
  return found.flat();
}

/** A workflow file's `name`, if it has one. */
async function pipelineName(file: string): Promise<string | null> {
  try {
    const text = await readFile(file, "utf8");
    if (text.length > 512 * 1024) return null;
    const doc: unknown = parse(text);
    const name = doc && typeof doc === "object" && "name" in doc ? doc.name : null;
    return typeof name === "string" && name.trim() ? name.trim() : null;
  } catch {
    return null; // not YAML after all, or unreadable
  }
}

async function remoteOf(worktree: string): Promise<Remote | null> {
  const git = (...args: string[]) => exec("git", args, { cwd: worktree }).then(({ stdout }) => stdout.trim(), () => "");
  // origin, else the first remote there is.
  const names = (await git("remote")).split("\n").filter(Boolean);
  const name = names.includes("origin") ? "origin" : names[0];
  const url = name ? await git("remote", "get-url", name) : "";
  return url ? parseRemote(url) : null;
}

/** A git remote's host and repository path, from an https, ssh or scp-like (git@host:owner/repo) URL. */
export function parseRemote(url: string): Remote | null {
  const clean = (p: string) => p.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  const scp = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(url);
  if (scp && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return { host: scp[1], path: clean(scp[2]) };
  try {
    const parsed = new URL(url);
    const repoPath = clean(parsed.pathname);
    return parsed.hostname && repoPath ? { host: parsed.hostname, path: repoPath } : null;
  } catch {
    return null;
  }
}

const branchOf = (worktree: string) =>
  exec("git", ["symbolic-ref", "--quiet", "--short", "HEAD"], { cwd: worktree }).then(({ stdout }) => stdout.trim() || null, () => null);
