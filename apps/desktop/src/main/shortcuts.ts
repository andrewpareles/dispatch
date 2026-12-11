import type { BrowserWindow, Input, WebContents } from "electron";
import type { AppCommand } from "../shared/types";

/**
 * Claude's desktop shortcuts, for what this app has, and ⌘J for the terminal as in VS Code.
 * Matched by physical key, so they work on any keyboard layout; "mod" is ⌘ on macOS and Ctrl
 * elsewhere.
 */
const SHORTCUTS: { command: AppCommand; code: string; mod?: true; ctrl?: true; shift?: true; alt?: true }[] = [
  { command: "next-chat", mod: true, shift: true, code: "BracketRight" },
  { command: "previous-chat", mod: true, shift: true, code: "BracketLeft" },
  { command: "next-chat", ctrl: true, code: "Tab" },
  { command: "previous-chat", ctrl: true, shift: true, code: "Tab" },
  // The column of tabs beside the chat, as VS Code's secondary side bar.
  { command: "toggle-side", mod: true, alt: true, code: "KeyB" },
  { command: "toggle-terminal", mod: true, code: "KeyJ" },
  { command: "toggle-terminal", ctrl: true, code: "Backquote" },
  { command: "close-pane", mod: true, code: "Backslash" },
  // Closes the chat's tab, as in a browser; the window closes with ⇧⌘W.
  { command: "close-tab", mod: true, code: "KeyW" },
  // A new task, on its project's board (as New task in the sidebar); a new agent for the task shown (its +).
  { command: "new-task", mod: true, code: "KeyN" },
  { command: "new-agent", mod: true, code: "KeyT" },
];

function shortcutFor(input: Input): AppCommand | null {
  if (input.type !== "keyDown" || input.isAutoRepeat) return null;
  const mac = process.platform === "darwin";
  for (const s of SHORTCUTS) {
    const ctrl = !!s.ctrl || (!mac && !!s.mod);
    const meta = mac && !!s.mod;
    if (input.code === s.code && input.control === ctrl && input.meta === meta && input.shift === !!s.shift && input.alt === !!s.alt) return s.command;
  }
  return null;
}

/**
 * Handles the shortcuts while `source` has focus: the app's page, or the browser pane's page
 * (`inBrowser`), and tells the app's page to act on them. They win over the focused page,
 * so they work in the terminal and on web pages too.
 */
export function handleShortcuts(win: BrowserWindow, source: WebContents, inBrowser: boolean): void {
  source.on("before-input-event", (event, input) => {
    const command = shortcutFor(input);
    if (!command) return;
    event.preventDefault();
    win.webContents.send("app:command", command, inBrowser);
  });
}
