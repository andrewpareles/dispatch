import { Play } from "lucide-react";
import { isValidElement, memo, useMemo, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { decoded, FileLink, parseFileRef, useFileLinks } from "./fileLinks";
import { Tip } from "./Tip";
import "./Markdown.css";

const remarkPlugins = [remarkGfm];
const SHELLS = new Set(["bash", "sh", "shell", "zsh", "console"]);

interface MarkdownProps {
  text: string;
  /** Runs a command in the chat's terminal; single-line shell blocks get a button for it. */
  onRun?: (command: string) => void;
}

/**
 * An assistant reply, with links to the files it mentions (in `code` or as a link's target) where
 * a chat's worktree has them. Memoized, so earlier replies don't re-render while a new one streams.
 */
export const Markdown = memo(function Markdown({ text, onRun }: MarkdownProps) {
  const links = useFileLinks(text);
  const components = useMemo<Components>(
    () => ({
      pre({ children, node: _node, ...props }) {
        const command = onRun && runnable(children);
        return (
          <div className="code-block">
            <pre {...props}>{children}</pre>
            {command && (
              <Tip label="Run in terminal">
                <button type="button" className="run-button" aria-label="Run in terminal" onClick={() => onRun(command)}>
                  <Play size={12} />
                </button>
              </Tip>
            )}
          </div>
        );
      },
      code({ children, node: _node, ...props }) {
        const code = <code {...props}>{children}</code>;
        // Code spans only: a block's text ends in a newline.
        const ref = links && typeof children === "string" && !children.includes("\n") ? parseFileRef(children) : null;
        const file = ref && links?.found[ref.path];
        return file && links ? (
          <FileLink file={file} line={ref.line} target={links.target}>
            {code}
          </FileLink>
        ) : (
          code
        );
      },
      a({ children, href, node: _node, ...props }) {
        const ref = links && href ? parseFileRef(decoded(href)) : null;
        const file = ref && links?.found[ref.path];
        return file && links ? (
          <FileLink file={file} line={ref.line} target={links.target}>
            {children}
          </FileLink>
        ) : (
          <a href={href} {...props}>
            {children}
          </a>
        );
      },
    }),
    [onRun, links],
  );
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={remarkPlugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

/** The command in a one-line bash (or sh, zsh…) code block, if `children` is one. */
function runnable(children: ReactNode): string | null {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return null;
  const language = /language-(\S+)/.exec(children.props.className ?? "")?.[1];
  const code = typeof children.props.children === "string" ? children.props.children.replace(/\n$/, "") : "";
  return language && SHELLS.has(language) && code.trim() && !code.includes("\n") ? code.trim() : null;
}
