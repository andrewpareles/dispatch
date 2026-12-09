import { memo, type ReactElement } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const plugins = [remarkGfm];
// Links open in the user's browser.
const components: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
};

/** With `breaks`, a line break where the text has one (a spec as it was written), outside code. */
function withBreaks(text: string): string {
  return text
    .split(/(```[\s\S]*?(?:```|$))/)
    .map((part, i) => (i % 2 ? part : part.replace(/([^\n])\n(?!\n)/g, "$1  \n")))
    .join("");
}

/** Markdown, as GitHub shows it. */
function MarkdownView({ text, breaks = false }: { text: string; breaks?: boolean }): ReactElement {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {breaks ? withBreaks(text) : text}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownView);
