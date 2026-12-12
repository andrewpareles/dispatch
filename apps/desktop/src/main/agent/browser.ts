import { z } from "zod";
import { listTabs, navigate, openPage } from "../browser";
import { click, close, consoleMessages, drag, evaluate, find, hover, network, press, screenshot, scroll, select, snapshot, type, upload, wait } from "../browserActions";
import { approve, tool, type ToolContext } from "./context";

/** Browser tabs beside the chat, which the user sees and can use too: one per page the agent opens. Claude's browser tools are their model. */

const tab = z.string().optional().describe("Which tab (from browser_open or browser_tabs); the one you last used if not given");
const ref = z.string().describe("Its ref from browser_snapshot or browser_find, like e3");
/** An element, or a point in the last screenshot. */
const target = {
  ref: ref.optional(),
  x: z.number().optional().describe("Instead of a ref: pixels from the left of the last browser_screenshot, with y"),
  y: z.number().optional().describe("Pixels from the top of the last browser_screenshot"),
  tab,
};

export function browserTools(ctx: ToolContext) {
  return { ...pageTools(ctx), ...inputTools(ctx), ...devTools(ctx) };
}

/** Opening pages, reading them, and closing them. */
function pageTools(ctx: ToolContext) {
  return {
    browser_open: tool({
      description:
        "Open a URL in a new browser tab beside this chat, e.g. a local dev server or a docs page; the user sees it and can use it too. Each page you open gets its own tab. Read it with browser_snapshot.",
      inputSchema: z.object({ url: z.string() }),
      execute: async ({ url }) => openPage(ctx.threadId, url),
    }),
    browser_navigate: tool({
      description: "Go to a URL in a browser tab that's open (the one you last used if not given), or in a new one if none is.",
      inputSchema: z.object({ url: z.string(), tab }),
      execute: async ({ url, tab }) => navigate(ctx.threadId, url, tab),
    }),
    browser_tabs: tool({
      description: "The browser tabs opened beside this chat that are still open, with their URLs and titles.",
      inputSchema: z.object({}),
      execute: async () => ({ tabs: listTabs(ctx.threadId) }),
    }),
    browser_close: tool({
      description: "Close a browser tab beside this chat (the one you last used if not given).",
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => close(ctx.threadId, tab),
    }),
    browser_snapshot: tool({
      description:
        "A tab's text, and its links, buttons and fields, each with a ref like e3 for the tools that act on them; a ref lasts while its element is on the page. A long page comes in parts: when pages is over 1, ask for page 2 and on.",
      inputSchema: z.object({ page: z.number().int().min(1).optional().describe("Which part of a long page; 1 if not given"), tab }),
      execute: async (input): Promise<unknown> => snapshot(ctx.threadId, input),
    }),
    browser_find: tool({
      description:
        "Find what's on a page by its words: the links, buttons and fields whose names have them, and text that does, each with a ref (20 at most). Quicker than a snapshot on a long page.",
      inputSchema: z.object({ query: z.string(), tab }),
      execute: async (input): Promise<unknown> => find(ctx.threadId, input),
    }),
    browser_screenshot: tool({
      description: "A screenshot of a tab's page, to check how it looks. Its pixels are the x and y that browser_click, browser_hover, browser_drag and browser_scroll take.",
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => ({ mediaType: "image/jpeg", ...(await screenshot(ctx.threadId, tab)) }),
      toModelOutput: ({ output }) => ({
        type: "content",
        value: [{ type: "text", text: `${output.width}×${output.height}` }, { type: "file", data: { type: "data", data: output.image }, mediaType: output.mediaType }],
      }),
    }),
  };
}

/** The mouse and the keyboard, as a person uses them on the page. */
function inputTools(ctx: ToolContext) {
  return {
    browser_click: tool({
      description:
        "Click an element, by its ref, or a point in the last browser_screenshot (x and y). The right or middle button, a double or triple click, and keys held while clicking are options.",
      inputSchema: z.object({
        ...target,
        button: z.enum(["left", "right", "middle"]).optional(),
        clicks: z.number().int().min(1).max(3).optional().describe("2 for a double click, 3 for a triple one"),
        modifiers: z.string().optional().describe('Keys held while clicking: "shift", "cmd", "ctrl" or "alt", or several, as "cmd+shift"'),
      }),
      execute: async (input) => click(ctx.threadId, input),
    }),
    browser_hover: tool({
      description: "Move the mouse over an element (by its ref) or a point (x and y), for what hovering shows: menus, tooltips.",
      inputSchema: z.object(target),
      execute: async (input) => hover(ctx.threadId, input),
    }),
    browser_drag: tool({
      description: "Drag from an element or point (ref, or x and y) to another (to_ref, or to_x and to_y): a slider's handle, a card to a list, a file onto a drop zone.",
      inputSchema: z.object({ ...target, to_ref: ref.optional(), to_x: z.number().optional(), to_y: z.number().optional() }),
      execute: async (input) => drag(ctx.threadId, input),
    }),
    browser_scroll: tool({
      description:
        "Scroll an element into view (by its ref), or scroll with the wheel where x and y are (the page's middle if not given). Returns where the page is scrolled to.",
      inputSchema: z.object({
        ...target,
        direction: z.enum(["up", "down", "left", "right"]).optional().describe("down if not given"),
        amount: z.number().int().min(1).max(30).optional().describe("Notches of the wheel, 100 pixels each; 3 if not given"),
      }),
      execute: async (input) => scroll(ctx.threadId, input),
    }),
    browser_press: tool({
      description:
        'Press keys where the page\'s focus is: a key ("Escape", "Tab", "ArrowDown", "Enter", "F5", "a"), a shortcut ("cmd+a", "shift+Tab"), or several in turn, space-separated ("cmd+a Backspace").',
      inputSchema: z.object({ keys: z.string(), repeat: z.number().int().min(1).max(50).optional().describe("Presses them this many times"), tab }),
      execute: async (input) => press(ctx.threadId, input),
    }),
    browser_type: tool({
      description: "Replace a field's text, by its ref from browser_snapshot; without a ref, type where the focus is (after a click, say). submit presses Enter after.",
      inputSchema: z.object({ ref: ref.optional(), text: z.string(), submit: z.boolean().optional(), tab }),
      execute: async (input) => type(ctx.threadId, input),
    }),
    browser_select: tool({
      description:
        "Choose a select's option, by its words or value (several, as a list, in a multiple select); or check or uncheck a checkbox, radio or switch (true or false). By its ref.",
      inputSchema: z.object({ ref, value: z.union([z.string(), z.array(z.string()), z.boolean()]), tab }),
      execute: async (input) => select(ctx.threadId, input),
    }),
    browser_wait: tool({
      description: "Wait until the page shows text, or until text is gone from it (timeout seconds at most: 10 if not given, 60 at most); with neither, wait seconds.",
      inputSchema: z.object({ text: z.string().optional(), gone: z.string().optional(), timeout: z.number().min(0).optional(), seconds: z.number().min(0).optional(), tab }),
      execute: async (input) => wait(ctx.threadId, input),
    }),
  };
}

/** What a developer's tools show of the page, and files given to it. */
function devTools(ctx: ToolContext) {
  return {
    browser_eval: tool({
      description: "Run JavaScript in a tab's page, as its console does (top-level await works), and get the value of its last expression, as JSON.",
      inputSchema: z.object({ code: z.string(), tab }),
      execute: async (input): Promise<unknown> => evaluate(ctx.threadId, input),
    }),
    browser_console: tool({
      description: "A tab's recent console messages: logs, warnings and errors.",
      inputSchema: z.object({ tab }),
      execute: async ({ tab }) => ({ messages: consoleMessages(ctx.threadId, tab) }),
    }),
    browser_network: tool({
      description:
        "A tab's network requests since its page loaded (with filter, those whose address has it): each one's id, method, status, type, address and size. Given a request's id, its response's body.",
      inputSchema: z.object({ filter: z.string().optional(), request: z.string().optional().describe("A request's id, for its response's body"), tab }),
      execute: async (input) => network(ctx.threadId, input),
    }),
    browser_upload: tool({
      description: "Put files (paths in the worktree, or absolute) into a page's file input, by its ref (or a label or button with one), as choosing them would. The user is asked first.",
      inputSchema: z.object({ ref, files: z.array(z.string()).min(1), tab }),
      execute: async (input, { toolCallId }) => {
        await approve(ctx, toolCallId, "browser_upload", input.files.join(", "));
        return upload(ctx.threadId, input, ctx.cwd);
      },
    }),
  };
}
