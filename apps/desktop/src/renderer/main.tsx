import { Tooltip } from "radix-ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { platform } from "./api";
import { App } from "./App";
import { ConfirmProvider } from "./ui";
import "./app.css";

document.documentElement.dataset.platform = platform;
const TIP_DELAY_MS = 400;

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Tooltip.Provider delayDuration={TIP_DELAY_MS} disableHoverableContent>
        <ConfirmProvider>
          <App />
        </ConfirmProvider>
      </Tooltip.Provider>
    </StrictMode>,
  );
}
