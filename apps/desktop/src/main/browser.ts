import { BrowserWindow, ipcMain, WebContentsView, type Rectangle, type WebContents } from "electron";
import path from "node:path";
import type { BrowserState, SearchEngine } from "../shared/types";
import { handleShortcuts } from "./shortcuts";
import { readJson, writeJson } from "./store";

/** A browser tab: its own page, drawn over the app where its tab's box is while it's the one shown. */
interface Tab {
  id: string;
  view: WebContentsView;
  console: string[];
  /** The chat it was opened beside, whose agent can find it with browser_tabs; null if none. */
  owner: string | null;
}

interface Browsers {
  tabs: Map<string, Tab>;
  /** The tab on screen, and where in the window; null while none is. */
  shown: { id: string; bounds: Rectangle } | null;
  /** The size tabs were last shown at: a new one is laid out at it, so the agent can use it before it's ever shown. */
  size: { width: number; height: number };
}

/** Each window's browser tabs, made as they're opened. */
const windows = new Map<number, Browsers>();
let opened = 0;
/** The tab each chat's agent last used, by chat. */
const lastUsed = new Map<string, string>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function state(wc: WebContents): BrowserState {
  return {
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
  };
}

function browsers(win: BrowserWindow): Browsers {
  let b = windows.get(win.id);
  if (!b) {
    const made: Browsers = { tabs: new Map(), shown: null, size: { width: 1280, height: 800 } };
    windows.set(win.id, made);
    win.on("closed", () => {
      windows.delete(win.id);
      for (const tab of made.tabs.values()) tab.view.webContents.close();
    });
    b = made;
  }
  return b;
}

/** A new, empty tab, hidden until its tab in the app shows it. */
export function openTab(win: BrowserWindow, owner: string | null): Tab {
  const b = browsers(win);
  // A separate, sandboxed page with its own cookies, shared by every tab; nothing of the app is
  // exposed to it. It keeps drawing while hidden, so the agent can still use it.
  const view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, partition: "persist:browser", backgroundThrottling: false },
  });
  view.setBounds({ x: 0, y: 0, ...b.size });
  view.setVisible(false);
  win.contentView.addChildView(view);
  handleShortcuts(win, view.webContents, true);
  const tab: Tab = { id: `b${++opened}`, view, console: [], owner };
  const wc = view.webContents;
  wc.on("console-message", (details) => {
    tab.console.push(`[${details.level}] ${details.message}`);
    if (tab.console.length > 200) tab.console.shift();
  });
  const update = () => {
    if (!win.isDestroyed()) win.webContents.send("browser:state", tab.id, state(wc));
  };
  wc.on("did-start-loading", update);
  wc.on("did-stop-loading", update);
  wc.on("did-navigate", update);
  wc.on("did-navigate-in-page", update);
  wc.on("page-title-updated", update);
  // Pop-ups and links to new tabs open in the same tab.
  wc.setWindowOpenHandler(({ url }) => {
    void load(wc, url).catch(() => {});
    return { action: "deny" };
  });
  b.tabs.set(tab.id, tab);
  return tab;
}

export function closeTab(win: BrowserWindow, id: string): void {
  const b = browsers(win);
  const tab = b.tabs.get(id);
  if (!tab) return;
  b.tabs.delete(id);
  if (b.shown?.id === id) b.shown = null;
  win.contentView.removeChildView(tab.view);
  tab.view.webContents.close();
}

function tabOf(win: BrowserWindow, id: string): Tab {
  const tab = browsers(win).tabs.get(id);
  if (!tab) throw new Error(`Browser tab ${id} is closed.`);
  return tab;
}

/** Shows the tab on screen where its box is, and hides the rest; they keep their size. */
function place(b: Browsers): void {
  for (const tab of b.tabs.values()) {
    const shown = b.shown?.id === tab.id;
    if (shown) tab.view.setBounds(b.shown!.bounds);
    tab.view.setVisible(shown);
  }
}

/** Where each engine's searches go, before what's searched for. */
const ENGINES: Record<SearchEngine, string> = {
  google: "https://www.google.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
  bing: "https://www.bing.com/search?q=",
};
let engine: SearchEngine = "google";

/** localhost, an IP address or a name with a dot in it, then maybe a port; or any name with a port. */
const HOST = /^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3}|[^/?#:\s]+\.[a-z][a-z0-9-]*\.?)(:\d+)?([/?#]|$)|^[^/?#:\s]+:\d+([/?#]|$)/i;

/** Where what's typed in the address bar goes: there if it's a web address, else a search for it. */
function addressUrl(input: string): string {
  const text = input.trim();
  const address = !/\s/.test(text) && (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text) || HOST.test(text));
  return address ? text : ENGINES[engine] + encodeURIComponent(text);
}

/** Adds http(s) when there's no scheme; only web pages and local files load. */
export function normalizeUrl(input: string): string {
  const text = input.trim();
  // A scheme, not a host and its port, as in "localhost:3000".
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)
    ? text
    : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(text)
      ? `http://${text}`
      : `https://${text}`;
  if (!/^(https?|file|about):/i.test(withScheme)) throw new Error(`Can't open ${input}: only web pages and files load here.`);
  return withScheme;
}

async function load(wc: WebContents, url: string): Promise<void> {
  try {
    await wc.loadURL(normalizeUrl(url));
  } catch (err) {
    // A redirect or a newer navigation aborts this one; the page still loads.
    if (!String(err).includes("ERR_ABORTED")) throw err;
  }
}

/** The chat's agent's tab when it names none: the one it last used, else the newest still open beside the chat. */
function defaultTab(win: BrowserWindow, threadId: string): Tab | undefined {
  const { tabs } = browsers(win);
  return tabs.get(lastUsed.get(threadId) ?? "") ?? [...tabs.values()].filter((tab) => tab.owner === threadId).at(-1);
}

/**
 * The tab an agent's tool works on: the one it names, else its default one. Tabs keep their size
 * while hidden, so the page is laid out either way.
 */
function agentTab(win: BrowserWindow, threadId: string, id?: string): Tab {
  const tab = id ? tabOf(win, id) : defaultTab(win, threadId);
  if (!tab) throw new Error("No browser tab is open: open a page with browser_open.");
  lastUsed.set(threadId, tab.id);
  return tab;
}

const page = (tab: Tab) => ({ tab: tab.id, url: tab.view.webContents.getURL(), title: tab.view.webContents.getTitle() });

/** Opens `url` in a new tab beside the chat, which the app then shows. */
export async function openPage(win: BrowserWindow, threadId: string, url: string) {
  normalizeUrl(url); // a bad one is refused before a tab opens for it
  const tab = openTab(win, threadId);
  lastUsed.set(threadId, tab.id);
  win.webContents.send("browser:opened", threadId, tab.id);
  await load(tab.view.webContents, url);
  return page(tab);
}

/** Goes to `url` in the tab, or the chat's default one; with none open, in a new one. */
export async function navigate(win: BrowserWindow, threadId: string, url: string, id?: string) {
  if (!id && !defaultTab(win, threadId)) return openPage(win, threadId, url);
  const tab = agentTab(win, threadId, id);
  await load(tab.view.webContents, url);
  return page(tab);
}

/** The tabs opened beside the chat that are still open. */
export function listTabs(win: BrowserWindow, threadId: string) {
  return [...browsers(win).tabs.values()].filter((tab) => tab.owner === threadId).map(page);
}

/** After a click or a submit: wait for any navigation it started. */
async function settle(wc: WebContents): Promise<void> {
  await sleep(300);
  if (!wc.isLoading()) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, 10_000);
    wc.once("did-stop-loading", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function checkRef(ref: string): string {
  if (!/^e\d+$/.test(ref)) throw new Error(`${ref} isn't a ref from browser_snapshot (like e3).`);
  return ref;
}

/** Gives every visible link, button and field a ref, and lists them after the page's text. */
const SNAPSHOT = String.raw`(() => {
  const roleOf = (el) => {
    const role = el.getAttribute("role");
    if (role) return role;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "button" || tag === "summary") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea" || el.isContentEditable) return "textbox";
    if (tag === "input") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "checkbox" || type === "radio") return type;
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      return "textbox";
    }
    return tag;
  };
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const nameOf = (el) =>
    clean(
      el.getAttribute("aria-label") ||
        (el.labels && el.labels[0] && el.labels[0].innerText) ||
        el.getAttribute("placeholder") ||
        el.getAttribute("title") ||
        el.getAttribute("alt") ||
        (el.tagName === "INPUT" ? el.value : el.innerText),
    );
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
  };
  document.querySelectorAll("[data-agent-ref]").forEach((el) => el.removeAttribute("data-agent-ref"));
  const elements = [];
  const selector =
    'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=checkbox], [role=tab], [role=menuitem], [contenteditable=""], [contenteditable=true]';
  for (const el of document.querySelectorAll(selector)) {
    if (elements.length >= 150 || !shown(el)) continue;
    const ref = "e" + (elements.length + 1);
    el.setAttribute("data-agent-ref", ref);
    const role = roleOf(el);
    let line = "[" + ref + "] " + role + ' "' + nameOf(el) + '"';
    if (role === "textbox" && "value" in el) line += " value=" + JSON.stringify(el.type === "password" ? "••••" : String(el.value).slice(0, 80));
    if ((role === "checkbox" || role === "radio") && el.checked) line += " (checked)";
    if (role === "link") line += " -> " + el.getAttribute("href");
    if (el.disabled) line += " (disabled)";
    elements.push(line);
  }
  const text = (document.body ? document.body.innerText : "").replace(/\n{3,}/g, "\n\n").trim();
  return { url: location.href, title: document.title, text: text.slice(0, 8000), truncated: text.length > 8000, elements };
})()`;

const find = (ref: string) => `document.querySelector('[data-agent-ref="${checkRef(ref)}"]')`;

export async function snapshot(win: BrowserWindow, threadId: string, id?: string) {
  const tab = agentTab(win, threadId, id);
  return { tab: tab.id, ...(await tab.view.webContents.executeJavaScript(SNAPSHOT)) };
}

export async function click(win: BrowserWindow, threadId: string, ref: string, id?: string) {
  const tab = agentTab(win, threadId, id);
  const wc = tab.view.webContents;
  const point: { x: number; y: number } | null = await wc.executeJavaScript(`(() => {
    const el = ${find(ref)};
    if (!el) return null;
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  if (!point) throw new Error(`There's no ${ref} on the page now; take a new browser_snapshot.`);
  wc.sendInputEvent({ type: "mouseDown", x: point.x, y: point.y, button: "left", clickCount: 1 });
  wc.sendInputEvent({ type: "mouseUp", x: point.x, y: point.y, button: "left", clickCount: 1 });
  await settle(wc);
  return page(tab);
}

export async function type(win: BrowserWindow, threadId: string, ref: string, text: string, submit: boolean, id?: string) {
  const tab = agentTab(win, threadId, id);
  const wc = tab.view.webContents;
  const focused: boolean = await wc.executeJavaScript(`(() => {
    const el = ${find(ref)};
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.focus();
    if (typeof el.select === "function") el.select();
    else if (el.isContentEditable) document.execCommand("selectAll");
    return true;
  })()`);
  if (!focused) throw new Error(`There's no ${ref} on the page now; take a new browser_snapshot.`);
  await wc.insertText(text);
  if (submit) {
    for (const type of ["keyDown", "char", "keyUp"] as const) wc.sendInputEvent({ type, keyCode: "Return" });
    await settle(wc);
  }
  return page(tab);
}

/** A JPEG of the page, at most 1280 px wide. */
export async function screenshot(win: BrowserWindow, threadId: string, id?: string): Promise<string> {
  const image = await agentTab(win, threadId, id).view.webContents.capturePage();
  if (image.isEmpty()) throw new Error("The page hasn't drawn anything yet.");
  const scaled = image.getSize().width > 1280 ? image.resize({ width: 1280 }) : image;
  return scaled.toJPEG(70).toString("base64");
}

export function consoleMessages(win: BrowserWindow, threadId: string, id?: string): string[] {
  return agentTab(win, threadId, id).console.slice(-50);
}

function windowOf(sender: WebContents): BrowserWindow {
  const win = BrowserWindow.fromWebContents(sender);
  if (!win) throw new Error("No window.");
  return win;
}

/** The browser's tabs, and the engine its address bar searches with (saved in `dir`). */
export async function registerBrowserIpc(dir: string): Promise<void> {
  const file = path.join(dir, "browser.json");
  const saved = await readJson<{ searchEngine?: string }>(file).catch(() => null);
  if (saved?.searchEngine && Object.hasOwn(ENGINES, saved.searchEngine)) engine = saved.searchEngine as SearchEngine;
  ipcMain.handle("search-engine:get", () => engine);
  ipcMain.handle("search-engine:set", async (_event, next: unknown) => {
    if (typeof next !== "string" || !Object.hasOwn(ENGINES, next)) throw new Error("Unknown search engine.");
    engine = next as SearchEngine;
    await writeJson(file, { searchEngine: engine });
    return engine;
  });

  // A tab the user opened beside a chat (`owner`, its tab's key).
  ipcMain.handle("browser:open", (event, owner: unknown) => openTab(windowOf(event.sender), typeof owner === "string" ? owner : null).id);
  ipcMain.on("browser:close", (event, id: unknown) => closeTab(windowOf(event.sender), String(id)));
  ipcMain.on("browser:bounds", (event, id: unknown, rect: unknown) => {
    const b = browsers(windowOf(event.sender));
    const r = rect as Rectangle | null;
    if (r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0 && b.tabs.has(String(id))) {
      // The box is in the app's page's pixels, which the window's are only at 100%: zoomed (⌘+, ⌘-), they're that many
      // times as big. Zooming resizes the page, so the box comes again then.
      const zoom = event.sender.getZoomFactor();
      const [left, top, right, bottom] = [r.x, r.y, r.x + r.width, r.y + r.height].map((v) => Math.round(v * zoom));
      const bounds = { x: left, y: top, width: right - left, height: bottom - top };
      b.shown = { id: String(id), bounds };
      b.size = { width: bounds.width, height: bounds.height };
    } else if (b.shown?.id === id) {
      b.shown = null;
    }
    place(b);
  });
  const tab = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent, id: unknown) => tabOf(windowOf(event.sender), String(id)).view.webContents;
  ipcMain.handle("browser:state", (event, id: unknown) => state(tab(event, id)));
  ipcMain.handle("browser:navigate", (event, id: unknown, url: unknown) => load(tab(event, id), addressUrl(String(url))));
  ipcMain.on("browser:back", (event, id: unknown) => tab(event, id).navigationHistory.goBack());
  ipcMain.on("browser:forward", (event, id: unknown) => tab(event, id).navigationHistory.goForward());
  ipcMain.on("browser:reload", (event, id: unknown) => tab(event, id).reload());
}
