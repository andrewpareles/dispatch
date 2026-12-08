import type { SetupState } from "../shared/types";

let listener: ((setup: SetupState) => void) | null = null;

/** Root's: getting started shown again, in place of the app. */
export function onGettingStarted(show: (setup: SetupState) => void): () => void {
  listener = show;
  return () => {
    if (listener === show) listener = null;
  };
}

/** Shows getting started again, in place of the app: signed out of Dispatch, in Settings. */
export function showGettingStarted(setup: SetupState): void {
  listener?.(setup);
}
