import { ChevronDown } from "lucide-react";
import { useSyncExternalStore, type ReactElement } from "react";
import type { Opener, Target } from "../shared/ipc";
import { call } from "./api";
import { Menu, SMALL, Tip } from "./ui";

interface Openers {
  apps: Opener[];
  chosen: string;
}

// The apps files open in, loaded once for every open button, which all follow the one picked.
let openers: Openers | null = null;
let asked = false;
const listeners = new Set<() => void>();

function set(next: Openers): void {
  openers = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    call("openers").then(set, (error: unknown) => {
      console.error("Couldn't list the apps files open in.", error);
    });
  }
  return () => {
    listeners.delete(listener);
  };
}

/** The app files open in now, once the apps are loaded: what "Open … in VS Code" names. */
export function useChosenApp(): Opener | null {
  const state = useSyncExternalStore(subscribe, () => openers);
  return state?.apps.find((a) => a.id === state.chosen) ?? null;
}

/**
 * A file's or folder's open button, as Codex and Claude Code have it: the icon of the app it opens in
 * opens it there; the arrow lists the others, and the one picked is where everything opens from then on.
 */
export function OpenIn({ target, report }: { target: Target; report: (cause: unknown) => void }): ReactElement | null {
  const state = useSyncExternalStore(subscribe, () => openers);
  const chosen = state?.apps.find((a) => a.id === state.chosen);
  if (!state || !chosen) return null;
  const label = chosen.id === "finder" ? "Show in Finder" : `Open in ${chosen.name}`;
  const pick = (app: Opener) => {
    set({ ...state, chosen: app.id });
    call("saveAppSettings", { editor: app.id })
      .then(() => call("open", target, app.id))
      .catch(report);
  };
  return (
    <span className="open-in">
      <Tip label={label}>
        <button type="button" className="open-in-app" aria-label={label} onClick={() => void call("open", target, null).catch(report)}>
          <img src={chosen.icon} alt="" />
        </button>
      </Tip>
      <Menu
        trigger={
          <button type="button" className="open-in-more" aria-label="Open in another app">
            <ChevronDown size={SMALL} />
          </button>
        }
        items={state.apps.map((app) => ({ label: app.name, icon: app.icon, checked: app.id === chosen.id, run: () => pick(app) }))}
      />
    </span>
  );
}
