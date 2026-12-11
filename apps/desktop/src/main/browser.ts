import { WebContentsView, type BrowserWindow, type Rectangle, type WebContents } from "electron";
import { once } from "node:events";
import path from "node:path";
import { z } from "zod";
import type { BrowserState, SearchEngine } from "../shared/types";
import { appWindow, emit, type Handlers } from "./ipc";
import { handleShortcuts } from "./shortcuts";
import { readJson, writeJson } from "./store";

/** A browser tab: a page of its own, drawn over the window where its tab's box is while it's shown. */
interface Tab {
  id: string;
  view: WebContentsView;
  console: string[];
  /** The chat it was opened beside, whose agent finds it with browser_tabs. */
  owner: string | null;
}

const tabs = new Map<string, Tab>();
let shown: { id: string; bounds: Rectangle } | null = null;
/** The size tabs were last shown at: a new one's laid out at it, so the agent can use it before it's ever shown. */
let size = { width: 1280, height: 800 };
let opened = 0;
/** The tab each chat's agent last used. */
const lastUsed = new Map<string, string>();
/** Windows whose closing closes the tabs in them (a window's views aren't, with it). */
const watched = new WeakSet<BrowserWindow>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function theWindow(): BrowserWindow {
  const win = appWindow();
  if (!win || win.isDestroyed()) throw new Error("The app's window is closed.");
  return win;
}

const state = (wc: WebContents): BrowserState => ({
  url: wc.getURL(),
  title: wc.getTitle(),
  loading: wc.isLoading(),
  canGoBack: wc.navigationHistory.canGoBack(),
  canGoForward: wc.navigationHistory.canGoForward(),
});

/** A new, empty tab, hidden until its tab in the app shows it. */
function openTab(owner: string | null): Tab {
  const win = theWindow();
  if (!watched.has(win)) {
    watched.add(win);
    win.once("closed", () => {
      for (const tab of tabs.values()) tab.view.webContents.close();
      tabs.clear();
      shown = null;
    });
  }
  // Sandboxed, with its own cookies, shared by every tab: nothing of the app is exposed to it. It keeps drawing while hidden, so
  // the agent can still use it.
  const view = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, partition: "persist:browser", backgroundThrottling: false } });
  view.setBounds({ x: 0, y: 0, ...size });
  view.setVisible(false);
  win.contentView.addChildView(view);
  const wc = view.webContents;
  handleShortcuts(wc, true);
  const tab: Tab = { id: `b${++opened}`, view, console: [], owner };
  wc.on("console-message", ({ level, message }) => {
    tab.console.push(`[${level}] ${message}`);
    if (tab.console.length > 200) tab.console.shift();
  });
  const update = () => emit("browser:state", tab.id, state(wc));
  wc.on("did-start-loading", update).on("did-stop-loading", update).on("did-navigate", update).on("did-navigate-in-page", update).on("page-title-updated", update);
  // Pop-ups and links to new tabs open in the same tab.
  wc.setWindowOpenHandler(({ url }) => {
    void load(wc, url).catch(() => {});
    return { action: "deny" };
  });
  tabs.set(tab.id, tab);
  return tab;
}

function closeTab(id: string): void {
  const tab = tabs.get(id);
  if (!tab) return;
  tabs.delete(id);
  if (shown?.id === id) shown = null;
  theWindow().contentView.removeChildView(tab.view);
  tab.view.webContents.close();
}

function tabOf(id: string): Tab {
  const tab = tabs.get(id);
  if (!tab) throw new Error(`Browser tab ${id} is closed.`);
  return tab;
}

const ENGINES: Record<SearchEngine, string> = {
  google: "https://www.google.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
  bing: "https://www.bing.com/search?q=",
};
let engine: SearchEngine = "google";
const isEngine = (value: unknown): value is SearchEngine => typeof value === "string" && Object.hasOwn(ENGINES, value);

/** localhost, an IP address or a name with a dot in it, then maybe a port; or any name with a port. */
const HOST = /^(localhost|\[[0-9a-f:]+\]|\d{1,3}(\.\d{1,3}){3}|[^/?#:\s]+\.[a-z][a-z0-9-]*\.?)(:\d+)?([/?#]|$)|^[^/?#:\s]+:\d+([/?#]|$)/i;
/** A scheme, not a host and its port, as in "localhost:3000". */
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;

/** Where what's typed in the address bar goes: there if it's a web address, else a search for it. */
function addressUrl(input: string): string {
  const text = input.trim();
  return !/\s/.test(text) && (SCHEME.test(text) || HOST.test(text)) ? text : ENGINES[engine] + encodeURIComponent(text);
}

/** Adds http(s) when there's no scheme; only web pages and local files load. */
export function normalizeUrl(input: string): string {
  const text = input.trim();
  const url = SCHEME.test(text) ? text : /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(text) ? `http://${text}` : `https://${text}`;
  if (!/^(https?|file|about):/i.test(url)) throw new Error(`Can't open ${input}: only web pages and files load here.`);
  return url;
}

async function load(wc: WebContents, url: string): Promise<void> {
  try {
    await wc.loadURL(normalizeUrl(url));
  } catch (err) {
    // A redirect or a newer navigation aborts this one, and the page still loads; or its tab was closed meanwhile.
    if (!String(err).includes("ERR_ABORTED") && !wc.isDestroyed()) throw err;
  }
}

/** The chat's agent's tab when it names none: the one it last used, else the newest still open beside the chat. */
const defaultTab = (threadId: string): Tab | undefined => tabs.get(lastUsed.get(threadId) ?? "") ?? [...tabs.values()].filter((tab) => tab.owner === threadId).at(-1);

/** The tab an agent's tool works on. Hidden tabs keep their size, so it's laid out either way. */
function agentTab(threadId: string, id: string | undefined): Tab {
  const tab = id ? tabOf(id) : defaultTab(threadId);
  if (!tab) throw new Error("No browser tab is open: open a page with browser_open.");
  lastUsed.set(threadId, tab.id);
  return tab;
}

const page = (tab: Tab) => ({ tab: tab.id, url: tab.view.webContents.getURL(), title: tab.view.webContents.getTitle() });

export async function openPage(threadId: string, url: string) {
  normalizeUrl(url); // a bad one is refused before a tab opens for it
  const tab = openTab(threadId);
  lastUsed.set(threadId, tab.id);
  emit("browser:opened", threadId, tab.id);
  await load(tab.view.webContents, url);
  return page(tab);
}

/** Goes to `url` in the tab (or the chat's default one); with none open, in a new one. */
export async function navigate(threadId: string, url: string, id?: string) {
  if (!id && !defaultTab(threadId)) return openPage(threadId, url);
  const tab = agentTab(threadId, id);
  await load(tab.view.webContents, url);
  return page(tab);
}

export const listTabs = (threadId: string) => [...tabs.values()].filter((tab) => tab.owner === threadId).map(page);

/** After a click or a submit: waits for any navigation it started (10 s at most). */
async function settle(wc: WebContents): Promise<void> {
  await sleep(300);
  if (wc.isLoading()) await Promise.race([once(wc, "did-stop-loading"), sleep(10_000)]);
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
    if (tag !== "input") return tag;
    const type = (el.getAttribute("type") || "text").toLowerCase();
    if (type === "checkbox" || type === "radio") return type;
    return ["button", "submit", "reset", "image"].includes(type) ? "button" : "textbox";
  };
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const nameOf = (el) => clean(el.getAttribute("aria-label") || (el.labels && el.labels[0] && el.labels[0].innerText) || el.getAttribute("placeholder") ||
    el.getAttribute("title") || el.getAttribute("alt") || (el.tagName === "INPUT" ? el.value : el.innerText));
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
const Snapshot = z.object({ url: z.string(), title: z.string(), text: z.string(), truncated: z.boolean(), elements: z.array(z.string()) });
const Point = z.object({ x: z.number(), y: z.number() }).nullable();

/** In the page, the element with this ref from the last snapshot. */
function find(ref: string): string {
  if (!/^e\d+$/.test(ref)) throw new Error(`${ref} isn't a ref from browser_snapshot (like e3).`);
  return `document.querySelector('[data-agent-ref="${ref}"]')`;
}

const gone = (ref: string) => new Error(`There's no ${ref} on the page now; take a new browser_snapshot.`);

export async function snapshot(threadId: string, id?: string) {
  const tab = agentTab(threadId, id);
  return { tab: tab.id, ...Snapshot.parse(await tab.view.webContents.executeJavaScript(SNAPSHOT)) };
}

export async function click(threadId: string, ref: string, id?: string) {
  const tab = agentTab(threadId, id);
  const wc = tab.view.webContents;
  const point = Point.parse(
    await wc.executeJavaScript(`(() => {
      const el = ${find(ref)};
      if (!el) return null;
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`),
  );
  if (!point) throw gone(ref);
  for (const type of ["mouseDown", "mouseUp"] as const) wc.sendInputEvent({ type, x: point.x, y: point.y, button: "left", clickCount: 1 });
  await settle(wc);
  return page(tab);
}

export async function type(threadId: string, { ref, text, submit, tab: id }: { ref: string; text: string; submit?: boolean | undefined; tab?: string | undefined }) {
  const tab = agentTab(threadId, id);
  const wc = tab.view.webContents;
  const focused: unknown = await wc.executeJavaScript(`(() => {
    const el = ${find(ref)};
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.focus();
    if (typeof el.select === "function") el.select();
    else if (el.isContentEditable) document.execCommand("selectAll");
    return true;
  })()`);
  if (focused !== true) throw gone(ref);
  await wc.insertText(text);
  if (submit) {
    for (const event of ["keyDown", "char", "keyUp"] as const) wc.sendInputEvent({ type: event, keyCode: "Return" });
    await settle(wc);
  }
  return page(tab);
}

export async function screenshot(threadId: string, id?: string): Promise<string> {
  const image = await agentTab(threadId, id).view.webContents.capturePage();
  if (image.isEmpty()) throw new Error("The page hasn't drawn anything yet.");
  return (image.getSize().width > 1280 ? image.resize({ width: 1280 }) : image).toJPEG(70).toString("base64");
}

export const consoleMessages = (threadId: string, id?: string): string[] => agentTab(threadId, id).console.slice(-50);

/** The browser's tabs, and the engine its address bar searches with (saved in `dir`). */
export async function browserHandlers(dir: string) {
  const file = path.join(dir, "browser.json");
  const saved = (await readJson<{ searchEngine?: unknown }>(file).catch(() => null))?.searchEngine;
  if (isEngine(saved)) engine = saved;
  const history = (id: string) => tabs.get(id)?.view.webContents.navigationHistory;
  return {
    getSearchEngine: () => engine,
    setSearchEngine: async (next) => {
      engine = next;
      await writeJson(file, { searchEngine: engine });
      return engine;
    },
    browserOpen: (owner) => openTab(owner).id,
    browserClose: closeTab,
    browserBounds: (id, r) => {
      if (r && r.width > 0 && r.height > 0 && tabs.has(id)) {
        // The box is in the page's pixels, the window's only at 100%: zoomed (⌘+, ⌘-), they're that many times as big.
        const zoom = theWindow().webContents.getZoomFactor();
        const at = (v: number) => Math.round(v * zoom);
        size = { width: at(r.x + r.width) - at(r.x), height: at(r.y + r.height) - at(r.y) };
        shown = { id, bounds: { x: at(r.x), y: at(r.y), ...size } };
      } else if (shown?.id === id) shown = null;
      for (const tab of tabs.values()) {
        if (shown?.id === tab.id) tab.view.setBounds(shown.bounds);
        tab.view.setVisible(shown?.id === tab.id);
      }
    },
    browserState: (id) => state(tabOf(id).view.webContents),
    browserNavigate: (id, url) => load(tabOf(id).view.webContents, addressUrl(url)),
    browserBack: (id) => history(id)?.goBack(),
    browserForward: (id) => history(id)?.goForward(),
    browserReload: (id) => tabs.get(id)?.view.webContents.reload(),
  } satisfies Partial<Handlers>;
}
