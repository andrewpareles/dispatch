import { useEffect } from "react";

/** New project, asked for from elsewhere than the sidebar's + (the task box's project picker): the sidebar opens its menu. */
const asked = new EventTarget();

/** After what it was picked in has closed (and given the focus back), so the menu that opens keeps it. */
export const askNewProject = (): void => void window.setTimeout(() => asked.dispatchEvent(new Event("ask")));

export function useNewProjectAsked(open: () => void): void {
  useEffect(() => {
    asked.addEventListener("ask", open);
    return () => asked.removeEventListener("ask", open);
  }, [open]);
}
