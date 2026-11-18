import { normalizeUrl } from "./browser";
import { clip } from "./tasks";

/** The most read of a page before giving up on it. */
const MAX_BYTES = 20 * 1024 * 1024;
/** Kinds of file that go to the model as files, not text. */
const AS_FILE = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);

export type Page = { url: string; title?: string; content: string; truncated: boolean } | { url: string; mediaType: string; data: string };

/**
 * A web page, a local dev server's included, as the model reads it: an HTML page's main text as
 * Markdown (Mozilla's Readability, then Turndown), other text as it is, and a PDF or an image as a
 * file. Fetched with Node's fetch, as the model's own requests are (Electron's net.fetch doesn't say
 * where a redirect led, which links are made absolute from).
 */
export async function fetchPage(input: string, signal: AbortSignal): Promise<Page> {
  const url = normalizeUrl(input);
  if (!/^https?:\/\//i.test(url)) throw new Error(`Can't fetch ${input}: only web pages (http or https) can be.`);
  const response = await fetch(url, { signal, headers: { accept: "text/html,application/xhtml+xml,application/json,text/plain;q=0.9,*/*;q=0.8" } }).catch((err: unknown) => {
    if (signal.aborted) throw err;
    // Why it failed (ECONNREFUSED: nothing is listening there), not just "fetch failed".
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    throw new Error(`Couldn't reach ${url}: ${cause?.code ?? cause?.message ?? String(err)}.`);
  });
  if (!response.ok) throw new Error(`${response.url} answered ${response.status} ${response.statusText}.`);
  const bytes = await readUpTo(response, MAX_BYTES);
  if (!bytes) throw new Error(`${response.url} is more than ${MAX_BYTES / 1024 / 1024} MB, too big to read.`);
  const type = (response.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (AS_FILE.has(type)) return { url: response.url, mediaType: type, data: bytes.toString("base64") };
  const text = bytes.toString("utf8");
  if (type !== "text/html" && type !== "application/xhtml+xml") return { url: response.url, content: clip(text, 60_000), truncated: text.length > 60_000 };
  const { title, markdown } = await htmlToMarkdown(text, response.url);
  return { url: response.url, title, content: clip(markdown, 60_000), truncated: markdown.length > 60_000 };
}

/** A response's body, unless it's more than `max` bytes: then null, having stopped reading. */
async function readUpTo(response: Response, max: number): Promise<Buffer | null> {
  const reader = response.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const next = await reader?.read();
    if (!next || next.done) return Buffer.concat(chunks);
    size += next.value.length;
    if (size > max) {
      await reader?.cancel();
      return null;
    }
    chunks.push(next.value);
  }
}

/** A page's article (its main text, as a reader view would show it), else its whole body, as Markdown with absolute links. */
async function htmlToMarkdown(html: string, base: string): Promise<{ title: string; markdown: string }> {
  const [{ parseHTML }, { Readability }, { default: TurndownService }] = await Promise.all([import("linkedom"), import("@mozilla/readability"), import("turndown")]);
  const { document } = parseHTML(html);
  // Links and images point where they would from the page itself.
  for (const [selector, attribute] of [["a[href]", "href"], ["img[src]", "src"]] as const) {
    for (const element of document.querySelectorAll(selector)) {
      try {
        element.setAttribute(attribute, new URL(element.getAttribute(attribute) ?? "", base).href);
      } catch {
        // Not a URL: left as it is.
      }
    }
  }
  const title = document.title?.trim() ?? "";
  const body = document.body?.innerHTML ?? html;
  const article = new Readability(document as unknown as Document).parse();
  const turndown = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
  turndown.remove(["script", "style", "noscript"]);
  return { title: article?.title?.trim() || title, markdown: turndown.turndown(article?.content || body).trim() };
}
