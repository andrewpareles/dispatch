import type { BrowserWindow } from "electron";
import { z } from "zod";
import { click, consoleMessages, navigate, screenshot, snapshot, type } from "../browser";
import { readTerminal, runInTerminal } from "../terminal";
import { approve, tool, type ToolContext, type WorktreeContext } from "./context";

/** The terminal panel the user sees, one shell per worktree. */
export function terminalTools(ctx: WorktreeContext) {
  return {
    run_in_terminal: tool({
      description:
        "Type a command into the user's terminal panel for this worktree and press Return, so they watch it run (and can interact with it). Returns what the terminal shows once output settles, at most 5 s later. Prefer bash when you need the full output. The user is asked first.",
      inputSchema: z.object({ command: z.string() }),
      execute: async ({ command }, { toolCallId }) => {
        await approve(ctx, toolCallId, "run_in_terminal", command);
        if (ctx.window && !ctx.window.isDestroyed()) ctx.window.webContents.send("panel:show", "terminal", ctx.threadId);
        return { screen: await runInTerminal(ctx.cwd, command) };
      },
    }),

    read_terminal: tool({
      description: "The last lines of the user's terminal panel for this worktree.",
      inputSchema: z.object({ lines: z.number().int().min(1).max(500).optional().describe("Default 60") }),
      execute: async ({ lines = 60 }) => ({ screen: await readTerminal(ctx.cwd, lines) }),
    }),
  };
}

/** The browser panel the user sees; pages load there and the user can use them too. */
export function browserTools(ctx: ToolContext) {
  /** The window; unless `show` is false, its browser pane is opened beside this chat first. */
  const win = (show = true): BrowserWindow => {
    if (!ctx.window || ctx.window.isDestroyed()) throw new Error("The app's window is closed.");
    if (show) ctx.window.webContents.send("panel:show", "browser", ctx.threadId);
    return ctx.window;
  };
  return {
    browser_navigate: tool({
      description: "Open a URL in the app's browser panel, e.g. a local dev server. Read the page with browser_snapshot.",
      inputSchema: z.object({ url: z.string() }),
      execute: async ({ url }) => navigate(win(), url),
    }),

    browser_snapshot: tool({
      description:
        "The open page's text, and its links, buttons and fields, each with a ref like e3 for browser_click and browser_type. Refs change when the page does: take a new snapshot after acting.",
      inputSchema: z.object({}),
      execute: async () => snapshot(win()),
    }),

    browser_click: tool({
      description: "Click an element, by its ref from browser_snapshot.",
      inputSchema: z.object({ ref: z.string() }),
      execute: async ({ ref }) => click(win(), ref),
    }),

    browser_type: tool({
      description: "Replace a field's text, by its ref from browser_snapshot; submit presses Return after.",
      inputSchema: z.object({ ref: z.string(), text: z.string(), submit: z.boolean().optional() }),
      execute: async ({ ref, text, submit = false }) => type(win(), ref, text, submit),
    }),

    browser_screenshot: tool({
      description: "A screenshot of the open page, to check how it looks.",
      inputSchema: z.object({}),
      execute: async () => ({ mediaType: "image/jpeg", image: await screenshot(win()) }),
      toModelOutput: ({ output }) => ({
        type: "content",
        value: [{ type: "file", data: { type: "data", data: output.image }, mediaType: output.mediaType }],
      }),
    }),

    browser_console: tool({
      description: "The open page's recent console messages: logs, warnings and errors.",
      inputSchema: z.object({}),
      execute: async () => ({ messages: consoleMessages(win(false)) }),
    }),
  };
}
