import type { BrowserWindow } from "electron";
import { z } from "zod";
import { click, consoleMessages, listTabs, navigate, openPage, screenshot, snapshot, type } from "../browser";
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

/** Browser tabs beside the chat, which the user sees and can use too: one per page the agent opens. */
export function browserTools(ctx: ToolContext) {
  const win = (): BrowserWindow => {
    if (!ctx.window || ctx.window.isDestroyed()) throw new Error("The app's window is closed.");
    return ctx.window;
  };
  const tab = z.string().optional().describe("Which tab (from browser_open or browser_tabs); the one you last used if not given");
  return {
    browser_open: tool({
      description:
        "Open a URL in a new browser tab beside this chat, e.g. a local dev server or a docs page; the user sees it and can use it too. Each page you open gets its own tab. Read it with browser_snapshot.",
      inputSchema: z.object({ url: z.string() }),
      execute: async ({ url }) => openPage(win(), ctx.threadId, url),
    }),

    browser_navigate: tool({
      description: "Go to a URL in a browser tab that's open (the one you last used if not given), or in a new one if none is.",
      inputSchema: z.object({ url: z.string(), tab }),
      execute: async ({ url, tab }) => navigate(win(), ctx.threadId, url, tab),
    }),

    browser_tabs: tool({
      description: "The browser tabs opened beside this chat that are still open, with their URLs and titles.",
      inputSchema: z.object({}),
      execute: async () => ({ tabs: listTabs(win(), ctx.threadId) }),
    }),

    browser_snapshot: tool({
      description:
        "A tab's text, and its links, buttons and fields, each with a ref like e3 for browser_click and browser_type. Refs change when the page does: take a new snapshot after acting.",
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => snapshot(win(), ctx.threadId, tab),
    }),

    browser_click: tool({
      description: "Click an element, by its ref from browser_snapshot.",
      inputSchema: z.object({ ref: z.string(), tab }),
      execute: async ({ ref, tab }) => click(win(), ctx.threadId, ref, tab),
    }),

    browser_type: tool({
      description: "Replace a field's text, by its ref from browser_snapshot; submit presses Return after.",
      inputSchema: z.object({ ref: z.string(), text: z.string(), submit: z.boolean().optional(), tab }),
      execute: async ({ ref, text, submit = false, tab }) => type(win(), ctx.threadId, ref, text, submit, tab),
    }),

    browser_screenshot: tool({
      description: "A screenshot of a tab's page, to check how it looks.",
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => ({ mediaType: "image/jpeg", image: await screenshot(win(), ctx.threadId, tab) }),
      toModelOutput: ({ output }) => ({
        type: "content",
        value: [{ type: "file", data: { type: "data", data: output.image }, mediaType: output.mediaType }],
      }),
    }),

    browser_console: tool({
      description: "A tab's recent console messages: logs, warnings and errors.",
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => ({ messages: consoleMessages(win(), ctx.threadId, tab) }),
    }),
  };
}
