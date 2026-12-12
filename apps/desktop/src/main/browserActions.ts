import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { agentTab, closeTab, listTabs, page, settle, type Tab } from "./browser";
import type { Button, Point, Request } from "./browserCdp";
import { modifierBits } from "./browserKeys";
import { FILE_INPUT, FOCUS, HAS_TEXT, POINT, SELECT, SNAPSHOT } from "./browserScripts";
import { emit } from "./ipc";

/** What the agent's browser tools do in a tab: the tab it names, else the one it last used. */

const SHOT_WIDTH = 1280;
const WHEEL_PX = 100;
const SCROLLED_MS = 250;
const POLL_MS = 200;
const MAX_WAIT_S = 60;
const OUTPUT_CHARS = 20_000;
const REQUESTS_LISTED = 100;

const Snapshot = z.object({ url: z.string(), title: z.string(), page: z.number(), pages: z.number(), text: z.string(), elements: z.array(z.string()) });
const Found = z.object({ url: z.string(), title: z.string(), found: z.array(z.string()), more: z.number() });
const At = z.object({ x: z.number(), y: z.number() }).nullable();
const Size = z.object({ width: z.number(), height: z.number() });
const Scrolled = z.object({ scrollX: z.number(), scrollY: z.number() });
const Selected = z.union([
  z.null(),
  z.object({ selected: z.array(z.string()) }),
  z.object({ checked: z.boolean() }),
  z.object({ options: z.array(z.string()) }),
  z.object({ kind: z.string() }),
]);

type TabInput = { tab?: string | undefined };
/** An element by its ref, or a point in the tab's last screenshot. */
type Target = TabInput & { ref?: string | undefined; x?: number | undefined; y?: number | undefined };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const clip = (text: string) => (text.length > OUTPUT_CHARS ? `${text.slice(0, OUTPUT_CHARS)}… (${text.length - OUTPUT_CHARS} more characters)` : text);
const gone = (ref: string) => new Error(`There's no ${ref} on the page now; take a new browser_snapshot.`);

/** In the page, the element with this ref from the last snapshot or find. */
function byRef(ref: string): string {
  if (!/^e\d+$/.test(ref)) throw new Error(`${ref} isn't a ref from browser_snapshot or browser_find (like e3).`);
  return `document.querySelector('[data-agent-ref="${ref}"]')`;
}

const run = (tab: Tab, script: string, ...args: string[]): Promise<unknown> => tab.view.webContents.executeJavaScript(`(${script})(${args.join(", ")})`);

/** Where to act: an element's middle (scrolled into view, unless `stay`), else a point in the last screenshot. */
async function pointOf(tab: Tab, { ref, x, y }: Target, stay = false): Promise<Point> {
  if (ref !== undefined) {
    const point = At.parse(await run(tab, POINT, byRef(ref), String(stay)));
    if (!point) throw gone(ref);
    return point;
  }
  if (x === undefined || y === undefined) throw new Error("Give a ref, or x and y in the last browser_screenshot's pixels.");
  return { x: x * tab.scale, y: y * tab.scale };
}

export async function snapshot(threadId: string, { tab: id, page: n = 1 }: TabInput & { page?: number | undefined }) {
  const tab = agentTab(threadId, id);
  return { tab: tab.id, ...Snapshot.parse(await run(tab, SNAPSHOT, JSON.stringify({ page: n, query: null }))) };
}

export async function find(threadId: string, { query, tab: id }: TabInput & { query: string }) {
  const tab = agentTab(threadId, id);
  return { tab: tab.id, ...Found.parse(await run(tab, SNAPSHOT, JSON.stringify({ page: 1, query }))) };
}

export async function click(threadId: string, input: Target & { button?: Button | undefined; clicks?: number | undefined; modifiers?: string | undefined }) {
  const tab = agentTab(threadId, input.tab);
  const modifiers = modifierBits(input.modifiers);
  await tab.cdp.click(await pointOf(tab, input), { button: input.button ?? "left", clicks: input.clicks ?? 1, modifiers });
  await settle(tab.view.webContents);
  return page(tab);
}

export async function hover(threadId: string, input: Target) {
  const tab = agentTab(threadId, input.tab);
  await tab.cdp.hover(await pointOf(tab, input));
  return page(tab);
}

/** From the target to `to_ref` (or `to_x`, `to_y`): the start's scrolled into view, the end's where it is then. */
export async function drag(threadId: string, input: Target & { to_ref?: string | undefined; to_x?: number | undefined; to_y?: number | undefined }) {
  const tab = agentTab(threadId, input.tab);
  const from = await pointOf(tab, input);
  const to = await pointOf(tab, { ref: input.to_ref, x: input.to_x, y: input.to_y }, true);
  await tab.cdp.drag(from, to);
  await settle(tab.view.webContents);
  return page(tab);
}

/** To an element, or by the wheel (`amount` notches, 100 pixels each) where it's pointed, the page's middle if nowhere. */
export async function scroll(threadId: string, input: Target & { direction?: "up" | "down" | "left" | "right" | undefined; amount?: number | undefined }) {
  const tab = agentTab(threadId, input.tab);
  const { ref, x, y, direction = "down", amount = 3 } = input;
  if (ref !== undefined) await pointOf(tab, { ref });
  else {
    const size = Size.parse(await tab.view.webContents.executeJavaScript("({ width: innerWidth, height: innerHeight })"));
    const at = x !== undefined && y !== undefined ? { x: x * tab.scale, y: y * tab.scale } : { x: size.width / 2, y: size.height / 2 };
    const by = amount * WHEEL_PX;
    const across = direction === "left" ? -by : direction === "right" ? by : 0;
    await tab.cdp.wheel(at, across, direction === "up" ? -by : direction === "down" ? by : 0);
    await sleep(SCROLLED_MS);
  }
  const scrolled = Scrolled.parse(await tab.view.webContents.executeJavaScript("({ scrollX: Math.round(scrollX), scrollY: Math.round(scrollY) })"));
  return { ...page(tab), ...scrolled };
}

export async function press(threadId: string, { keys, repeat = 1, tab: id }: TabInput & { keys: string; repeat?: number | undefined }) {
  const tab = agentTab(threadId, id);
  await tab.cdp.press(keys, repeat);
  await settle(tab.view.webContents);
  return page(tab);
}

/** Replaces a field's text (by its ref), or types where the focus is; `submit` presses Enter after. */
export async function type(threadId: string, { ref, text, submit, tab: id }: TabInput & { ref?: string | undefined; text: string; submit?: boolean | undefined }) {
  const tab = agentTab(threadId, id);
  const wc = tab.view.webContents;
  if (ref !== undefined && (await run(tab, FOCUS, byRef(ref))) !== true) throw gone(ref);
  await wc.insertText(text);
  if (submit) {
    await tab.cdp.press("Enter");
    await settle(wc);
  }
  return page(tab);
}

export async function select(threadId: string, { ref, value, tab: id }: TabInput & { ref: string; value: string | string[] | boolean }) {
  const tab = agentTab(threadId, id);
  const result = Selected.parse(await run(tab, SELECT, byRef(ref), JSON.stringify(value)));
  if (result === null) throw gone(ref);
  if ("options" in result) throw new Error(`${ref} has no option ${JSON.stringify(value)}; its options: ${result.options.join(", ")}.`);
  if ("kind" in result) throw new Error(`${ref} is a ${result.kind}, not a select, checkbox or radio: type into a field with browser_type.`);
  await settle(tab.view.webContents);
  return { ...page(tab), ...result };
}

/** Until the page's text has `text`, or `gone` is out of it (`timeout` seconds at most); or for `seconds`. */
export async function wait(threadId: string, input: TabInput & { text?: string | undefined; gone?: string | undefined; seconds?: number | undefined; timeout?: number | undefined }) {
  const tab = agentTab(threadId, input.tab);
  const { text, gone: away, seconds = 1, timeout = 10 } = input;
  const wanted = text ?? away;
  if (wanted === undefined) {
    await sleep(Math.min(seconds, MAX_WAIT_S) * 1000);
    return page(tab);
  }
  const start = Date.now();
  for (;;) {
    // Mid-navigation, the page can't answer: not yet.
    const has = await run(tab, HAS_TEXT, JSON.stringify(wanted)).catch(() => null);
    if (has === (text !== undefined)) return { ...page(tab), waited: Math.round((Date.now() - start) / 100) / 10 };
    if (Date.now() - start > Math.min(timeout, MAX_WAIT_S) * 1000) throw new Error(text === undefined ? `"${away}" was still there after ${timeout} s.` : `"${text}" didn't show in ${timeout} s.`);
    await sleep(POLL_MS);
  }
}

export async function evaluate(threadId: string, { code, tab: id }: TabInput & { code: string }) {
  const tab = agentTab(threadId, id);
  const value = await tab.cdp.evaluate(code);
  const json = JSON.stringify(value);
  return { tab: tab.id, value: json.length > OUTPUT_CHARS ? clip(json) : value };
}

const kb = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} kB`);
const requestLine = (r: Request) =>
  `[${r.id}] ${r.method} ${r.failed === null ? (r.status ?? "…") : `failed (${r.failed})`} ${r.type} ${r.url}${r.size === null ? "" : ` (${kb(r.size)})`}`;

/** The page's requests since it loaded (those whose address has `filter`); or one's response, by its id. */
export async function network(threadId: string, { filter, request, tab: id }: TabInput & { filter?: string | undefined; request?: string | undefined }) {
  const tab = agentTab(threadId, id);
  if (request !== undefined) {
    const known = tab.cdp.requests.get(request);
    if (!known) throw new Error(`This tab has no request ${request} since its page loaded; see browser_network.`);
    const { body, base64Encoded } = await tab.cdp.body(request).catch(() => {
      throw new Error(`Request ${request}'s response isn't kept: it may not have come yet, or have no body.`);
    });
    return { request: requestLine(known), body: base64Encoded ? `[${Buffer.byteLength(body, "base64")} bytes, not text]` : clip(body) };
  }
  const words = filter?.toLowerCase() ?? "";
  const all = [...tab.cdp.requests.values()].filter((r) => r.url.toLowerCase().includes(words));
  return { tab: tab.id, requests: all.slice(-REQUESTS_LISTED).map(requestLine), ...(all.length > REQUESTS_LISTED && { earlier: all.length - REQUESTS_LISTED }) };
}

/** Files (paths in `cwd`, or absolute) given to a file input, as choosing them would. */
export async function upload(threadId: string, { ref, files, tab: id }: TabInput & { ref: string; files: string[] }, cwd: string | null) {
  const tab = agentTab(threadId, id);
  const paths = files.map((file) => {
    const full = cwd === null ? file : path.resolve(cwd, file);
    if (!path.isAbsolute(full)) throw new Error(`${file}: give its full path.`);
    if (!fs.statSync(full, { throwIfNoEntry: false })?.isFile()) throw new Error(`${file} isn't a file.`);
    return full;
  });
  if ((await run(tab, "(el) => !!el", byRef(ref))) !== true) throw gone(ref);
  if (!(await tab.cdp.setFiles(`(${FILE_INPUT})(${byRef(ref)})`, paths))) throw new Error(`${ref} isn't a file input, or a label or button with one.`);
  await settle(tab.view.webContents);
  return { ...page(tab), uploaded: paths.map((p) => path.basename(p)) };
}

/** A JPEG of what the tab shows, in the page's pixels (at most 1280 wide): the agent's x and y are its own. */
export async function screenshot(threadId: string, id?: string) {
  const tab = agentTab(threadId, id);
  const wc = tab.view.webContents;
  const image = await wc.capturePage();
  if (image.isEmpty()) throw new Error("The page hasn't drawn anything yet.");
  const size = Size.parse(await wc.executeJavaScript("({ width: innerWidth, height: innerHeight })"));
  const width = Math.min(size.width, SHOT_WIDTH);
  tab.scale = size.width / width;
  const height = Math.round(size.height / tab.scale);
  return { image: image.resize({ width, height, quality: "good" }).toJPEG(70).toString("base64"), width, height };
}

export const consoleMessages = (threadId: string, id?: string): string[] => agentTab(threadId, id).console.slice(-50);

export function close(threadId: string, id?: string) {
  const tab = agentTab(threadId, id);
  closeTab(tab.id);
  emit("browser:closed", tab.id);
  return { closed: tab.id, tabs: listTabs(threadId) };
}
