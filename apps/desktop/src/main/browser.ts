import { BrowserWindow, ipcMain, WebContentsView, type Rectangle, type WebContents } from "electron";
import type { BrowserState } from "../shared/types";
import { handleShortcuts } from "./shortcuts";

interface Pane {
  view: WebContentsView;
  /** Where the panel shows the page, in window coordinates; null while it's closed. */
  bounds: Rectangle | null;
  /** Whether the page has been laid out in the panel yet; it keeps that size while closed. */
  placed: boolean;
  console: string[];
}

/** One browser per window, made the first time it's needed. */
const panes = new Map<number, Pane>();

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

function pane(win: BrowserWindow): Pane {
  const existing = panes.get(win.id);
  if (existing) return existing;
  // A separate, sandboxed page with its own cookies; nothing of the app is exposed to it. It
  // keeps drawing while the window is in the background, so the agent can still use it.
  const view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, partition: "persist:browser", backgroundThrottling: false },
  });
  view.setVisible(false);
  win.contentView.addChildView(view);
  handleShortcuts(win, view.webContents, true);
  const created: Pane = { view, bounds: null, placed: false, console: [] };
  const wc = view.webContents;
  wc.on("console-message", (details) => {
    created.console.push(`[${details.level}] ${details.message}`);
    if (created.console.length > 200) created.console.shift();
  });
  const update = () => {
    if (!win.isDestroyed()) win.webContents.send("browser:state", state(wc));
  };
  wc.on("did-start-loading", update);
  wc.on("did-stop-loading", update);
  wc.on("did-navigate", update);
  wc.on("did-navigate-in-page", update);
  wc.on("page-title-updated", update);
  // Pop-ups and new tabs open in the same view.
  wc.setWindowOpenHandler(({ url }) => {
    void load(wc, url).catch(() => {});
    return { action: "deny" };
  });
  win.on("closed", () => {
    panes.delete(win.id);
    wc.close();
  });
  panes.set(win.id, created);
  return created;
}

function place(p: Pane): void {
  if (p.bounds) {
    p.view.setBounds(p.bounds);
    p.placed = true;
  }
  p.view.setVisible(p.bounds !== null);
}

/** Adds http(s) when there's no scheme; only web pages and local files load. */
export function normalizeUrl(input: string): string {
  const text = input.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(text)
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

/**
 * The browser, once its panel (which the tools open beside their chat) has laid the page out:
 * clicks, typing and screenshots wait for that the first time, so they land on a page that's laid
 * out and drawn. After that the page keeps its size, also while its chat isn't the one shown.
 */
async function ready(win: BrowserWindow, laidOut = true): Promise<Pane> {
  const p = pane(win);
  for (let i = 0; laidOut && i < 30 && !p.placed; i++) await sleep(100);
  return p;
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

export async function navigate(win: BrowserWindow, url: string) {
  const { view } = await ready(win, false);
  await load(view.webContents, url);
  return { url: view.webContents.getURL(), title: view.webContents.getTitle() };
}

export async function snapshot(win: BrowserWindow) {
  const { view } = await ready(win);
  return view.webContents.executeJavaScript(SNAPSHOT);
}

export async function click(win: BrowserWindow, ref: string) {
  const { view } = await ready(win);
  const wc = view.webContents;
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
  return { url: wc.getURL(), title: wc.getTitle() };
}

export async function type(win: BrowserWindow, ref: string, text: string, submit: boolean) {
  const { view } = await ready(win);
  const wc = view.webContents;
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
  return { url: wc.getURL(), title: wc.getTitle() };
}

/** A JPEG of the page, at most 1280 px wide. */
export async function screenshot(win: BrowserWindow): Promise<string> {
  const { view } = await ready(win);
  const image = await view.webContents.capturePage();
  if (image.isEmpty()) throw new Error("The page hasn't drawn anything yet.");
  const scaled = image.getSize().width > 1280 ? image.resize({ width: 1280 }) : image;
  return scaled.toJPEG(70).toString("base64");
}

export function consoleMessages(win: BrowserWindow): string[] {
  return pane(win).console.slice(-50);
}

function windowOf(sender: WebContents): BrowserWindow {
  const win = BrowserWindow.fromWebContents(sender);
  if (!win) throw new Error("No window.");
  return win;
}

export function registerBrowserIpc(): void {
  ipcMain.on("browser:bounds", (event, rect: unknown) => {
    const p = pane(windowOf(event.sender));
    const r = rect as Rectangle | null;
    p.bounds =
      r && [r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0
        ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
        : null;
    place(p);
  });
  ipcMain.handle("browser:state", (event) => state(pane(windowOf(event.sender)).view.webContents));
  ipcMain.handle("browser:navigate", (event, url: unknown) => load(pane(windowOf(event.sender)).view.webContents, String(url)));
  ipcMain.on("browser:back", (event) => pane(windowOf(event.sender)).view.webContents.navigationHistory.goBack());
  ipcMain.on("browser:forward", (event) => pane(windowOf(event.sender)).view.webContents.navigationHistory.goForward());
  ipcMain.on("browser:reload", (event) => pane(windowOf(event.sender)).view.webContents.reload());
}
