// The design tokens and components first, so each screen's own styles (imported with it) place them.
import "./tokens.css";
import "./ui.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LucideProvider } from "lucide-react";
import { Tooltip } from "radix-ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { App } from "./App";
import { ConfirmProvider } from "./ConfirmDialog";
import { accountQuery, stateKey, statusQuery } from "./queries";
import "./styles.css";

// Data only changes through our own calls, which update the cache; git status polls (see queries.ts).
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } },
});

document.documentElement.dataset.platform = api.platform;

/** How long the window waits for its projects' git status, at most, before it shows without it. */
const STATUS_WAIT = 4000;

/**
 * What the window first shows, read before it's drawn: the app's state, then its projects' git status (their changes'
 * line counts, their pull requests), each until it's read or fails, for a few seconds at most. So the window shows
 * with them, rather than with them coming in a moment after.
 */
async function readFirst(): Promise<void> {
  // The GitHub account too: signed out, the window shows the page to sign in on rather than the app.
  const account = queryClient.prefetchQuery(accountQuery);
  const state = await queryClient.fetchQuery({ queryKey: stateKey, queryFn: () => api.getState() }).catch(() => null);
  const statuses = Promise.allSettled((state?.projects ?? []).map((project) => queryClient.prefetchQuery(statusQuery(project.id))));
  await Promise.race([Promise.all([statuses, account]), new Promise((wait) => setTimeout(wait, STATUS_WAIT))]);
}

void readFirst().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        {/* Icons' lines 1.75 wide, finer than lucide's 2 (docs/design.md); an icon that sets its own keeps it. */}
        <LucideProvider strokeWidth={1.75}>
          {/* Tooltips have nothing to click, so close them as soon as the pointer leaves the trigger;
              otherwise one on a hover-only button can linger after the button hides. */}
          <Tooltip.Provider delayDuration={400} skipDelayDuration={200} disableHoverableContent>
            <ConfirmProvider>
              <App />
            </ConfirmProvider>
          </Tooltip.Provider>
        </LucideProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
  // Drawn, the window can show (main.ts): the frame after next, by when this one's painted.
  requestAnimationFrame(() => requestAnimationFrame(() => api.windowDrawn()));
});
