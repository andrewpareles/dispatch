/** The app's code on GitHub. */
export const REPO = "https://github.com/andrewpareles/dispatch";

/** The repositories the GitHub buttons count the stars of, together: Void the editor's, and the app's. */
const STARRED = ["voideditor/void", "andrewpareles/dispatch"];

/**
 * The stars of STARRED together, as GitHub's API says, for the GitHub buttons: fetched on the server as the page is built and
 * again at most each hour after, so a page has them from its first paint; null if GitHub didn't say for one of them (its API
 * takes 60 asks an hour from an address without a token), and the buttons show none.
 */
export async function gitHubStars(): Promise<number | null> {
  const counts = await Promise.all(
    STARRED.map(async (repo) => {
      try {
        const response = await fetch(`https://api.github.com/repos/${repo}`, { headers: { accept: "application/vnd.github+json" }, next: { revalidate: 3600 } });
        if (!response.ok) return null;
        const { stargazers_count: count } = (await response.json()) as { stargazers_count?: unknown };
        return typeof count === "number" ? count : null;
      } catch {
        return null;
      }
    }),
  );
  let total = 0;
  for (const count of counts) {
    if (count === null) return null;
    total += count;
  }
  return total;
}

/** Stars as GitHub writes them: 999, then 1k, 28.7k. */
export const formatStars = (stars: number) => (stars < 1000 ? String(stars) : `${(stars / 1000).toFixed(1).replace(/\.0$/, "")}k`);
