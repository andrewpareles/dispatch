import { Bot, Play } from "lucide-react";
import { createContext, isValidElement, memo, useContext, useMemo, type ReactElement, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { linkedChat } from "../shared/chatLinks";
import { platform } from "./api";
import { decoded, FileLink, parseFileRef, useFileLinks } from "./fileLinks";
import { Tip } from "./Tip";
import "./Markdown.css";

const remarkPlugins = [remarkGfm];
// Links to the app's own chats kept as they are (see chatLink), the rest as react-markdown keeps them.
const urlTransform = (url: string) => (linkedChat(url) ? url : defaultUrlTransform(url));
// The languages a command in the user's terminal is in: on Windows, it's PowerShell.
const SHELLS = new Set(platform === "win32" ? ["powershell", "pwsh", "ps1", "ps", "console"] : ["bash", "sh", "shell", "zsh", "console"]);

interface MarkdownProps {
  text: string;
  /** Runs a command in the chat's terminal; single-line shell blocks get a button for it. */
  onRun?: (command: string) => void;
}

/** What a reply's code blocks, code spans and links do: run in the terminal, and open the files it mentions. */
const Reply = createContext<{ links: ReturnType<typeof useFileLinks>; onRun?: (command: string) => void }>({ links: null });

/** The same for every reply, so its text is parsed once (see `parsed`): what they do comes from `Reply`. */
const components: Components = {
  pre({ children, node: _node, ...props }) {
    const { onRun } = useContext(Reply);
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
    const { links } = useContext(Reply);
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
    const chat = href ? linkedChat(href) : null;
    if (chat) return <ChatLink id={chat}>{children}</ChatLink>;
    const { links } = useContext(Reply);
    const ref = links && href ? parseFileRef(decoded(href)) : null;
    const file = ref && links?.found[ref.path];
    return file && links ? (
      <FileLink file={file} line={ref.line} target={links.target}>
        {children}
      </FileLink>
    ) : (
      <a href={href} {...props} className="link">
        {children}
      </a>
    );
  },
};

/** Texts as parsed, latest last: a chat shown again, or a reply drawn again as its links come, isn't parsed again. */
const parsed = new Map<string, ReactElement>();

/** The text, parsed as Markdown, once. */
function markdown(text: string): ReactElement {
  let element = parsed.get(text);
  if (element) parsed.delete(text);
  else element = ReactMarkdown({ children: text, remarkPlugins, components, urlTransform }) as ReactElement;
  parsed.set(text, element);
  // A few long chats' worth.
  while (parsed.size > 4000) parsed.delete(parsed.keys().next().value!);
  return element;
}

/**
 * An assistant reply, with links to the files it mentions (in `code` or as a link's target) where
 * a chat's worktree has them. Memoized, so earlier replies don't re-render while a new one streams.
 */
export const Markdown = memo(function Markdown({ text, onRun }: MarkdownProps) {
  const links = useFileLinks(text);
  const reply = useMemo(() => ({ links, onRun }), [links, onRun]);
  return (
    <div className="markdown">
      <Reply.Provider value={reply}>{markdown(text)}</Reply.Provider>
    </div>
  );
});

/** A chat a reply links (a task's subagent's, say), the sidebar's icon for it before its words: clicking it opens it, as its row would. */
function ChatLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Tip label="Open its chat">
      <button type="button" className="chat-link link" onClick={() => window.dispatchEvent(new CustomEvent("dispatch:open-chat", { detail: id }))}>
        <Bot size={12} />
        {children}
      </button>
    </Tip>
  );
}

/** The command in a one-line bash (or sh, zsh…) code block, if `children` is one. */
function runnable(children: ReactNode): string | null {
  if (!isValidElement<{ className?: string; children?: ReactNode }>(children)) return null;
  const language = /language-(\S+)/.exec(children.props.className ?? "")?.[1];
  const code = typeof children.props.children === "string" ? children.props.children.replace(/\n$/, "") : "";
  return language && SHELLS.has(language) && code.trim() && !code.includes("\n") ? code.trim() : null;
}
