import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Tooltip } from "radix-ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { App } from "./App";
import { ConfirmProvider } from "./ConfirmDialog";
import "./styles.css";

// Data only changes through our own calls, which update the cache; git status polls (see queries.ts).
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchOnWindowFocus: false } },
});

document.documentElement.dataset.platform = api.platform;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      {/* Tooltips have nothing to click, so close them as soon as the pointer leaves the trigger;
          otherwise one on a hover-only button can linger after the button hides. */}
      <Tooltip.Provider delayDuration={400} skipDelayDuration={200} disableHoverableContent>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </Tooltip.Provider>
    </QueryClientProvider>
  </StrictMode>,
);
