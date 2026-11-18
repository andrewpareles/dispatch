import { z } from "zod";
import { fetchPage } from "../web";
import { tool, type ToolContext } from "./context";
import { asModelOutput } from "./files";

/** The web: the provider's own search, run on its servers, and reading a page here (which a local dev server's can be). */
export function webTools(ctx: ToolContext) {
  return {
    ...(ctx.native.webSearch && { web_search: ctx.native.webSearch }),
    web_fetch: tool({
      description:
        "Read a web page as Markdown: its main text, with links, without opening a browser tab. Works for local dev servers too. A PDF or an image comes back as itself. Use it for docs, issues and pages from search results.",
      inputSchema: z.object({ url: z.string() }),
      execute: async ({ url }, { abortSignal }) => fetchPage(url, abortSignal ?? ctx.signal),
      toModelOutput: asModelOutput,
    }),
  };
}
