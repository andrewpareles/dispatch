// The design tokens and components first, so each screen's own styles (imported with it) place them.
import "./tokens.css";
import "./ui.css";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LucideProvider } from "lucide-react";
import { Tooltip } from "radix-ui";
import { StrictMode, useState, type ComponentType } from "react";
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

/** The first run's Welcome screen (welcome/Welcome.tsx), loaded only for it. */
type WelcomeScreen = ComponentType<{ onDone(): void }>;

/**
 * What the window first shows, read before it's drawn: on the first run, the Welcome screen; then the app's state, and its
 * projects' git status (their changes' line counts, their pull requests), each until it's read or fails, for a few seconds
 * at most. So the window shows with them, rather than with them coming in a moment after.
 */
async function readFirst(): Promise<WelcomeScreen | null> {
  const setup = await api.setup().catch(() => ({ needed: false }));
  const welcome = setup.needed ? (await import("./welcome/Welcome")).Welcome : null;
  // The GitHub account too: signed out, once the Welcome's done (if it shows), the window shows the page to sign in on rather
  // than the app.
  const account = queryClient.prefetchQuery(accountQuery);
  const state = await queryClient.fetchQuery({ queryKey: stateKey, queryFn: () => api.getState() }).catch(() => null);
  const statuses = Promise.allSettled((state?.projects ?? []).map((project) => queryClient.prefetchQuery(statusQuery(project.id))));
  await Promise.race([Promise.all([statuses, account]), new Promise((wait) => setTimeout(wait, STATUS_WAIT))]);
  return welcome;
}

/** The Welcome screen on the first run, until it's done; then the app (which asks to sign in to GitHub first, if need be). */
function Root({ welcome: Welcome }: { welcome: WelcomeScreen | null }) {
  const [first, setFirst] = useState(Welcome !== null);
  return first && Welcome ? <Welcome onDone={() => setFirst(false)} /> : <App />;
}

void readFirst()
  .catch(() => null)
  .then((welcome) => {
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          {/* Icons' lines 1.75 wide, finer than lucide's 2 (docs/design.md); an icon that sets its own keeps it. */}
          <LucideProvider strokeWidth={1.75}>
            {/* Tooltips have nothing to click, so close them as soon as the pointer leaves the trigger;
                otherwise one on a hover-only button can linger after the button hides. */}
            <Tooltip.Provider delayDuration={400} skipDelayDuration={200} disableHoverableContent>
              <ConfirmProvider>
                <Root welcome={welcome} />
              </ConfirmProvider>
            </Tooltip.Provider>
          </LucideProvider>
        </QueryClientProvider>
      </StrictMode>,
    );
    // Drawn, the window can show (main.ts): the frame after next, by when this one's painted.
    requestAnimationFrame(() => requestAnimationFrame(() => api.windowDrawn()));
  });
