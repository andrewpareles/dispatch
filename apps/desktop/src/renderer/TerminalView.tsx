import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef } from "react";
import { api } from "./api";

/**
 * A worktree's shell. It runs in the main process and keeps running when this view is
 * closed; the view draws it and sends it keystrokes.
 */
export function TerminalView({ cwd }: { cwd: string }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = host.current!;
    const term = new Terminal({
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 12,
      cursorBlink: true,
      scrollback: 5000,
      theme: themeFromPage(),
    });
    // Follows the app between light and dark.
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    const recolor = () => (term.options.theme = themeFromPage());
    scheme.addEventListener("change", recolor);
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);

    const resize = () => {
      if (!el.offsetParent) return; // hidden: nothing to measure
      fit.fit();
      api.terminalResize(cwd, term.cols, term.rows);
    };

    // Draw what the shell shows so far, then follow along; output that arrives meanwhile is
    // held back, and anything the snapshot already has is skipped.
    let shown: number | null = null;
    const early: { data: string; seq: number }[] = [];
    let closed = false;
    const offData = api.onTerminalData((from, data, seq) => {
      if (from !== cwd) return;
      if (shown === null) early.push({ data, seq });
      else if (seq > shown) term.write(data);
    });
    const offExit = api.onTerminalExit((from) => {
      if (from !== cwd) return;
      term.write("\r\n\x1b[2m[The shell exited. Type to start a new one.]\x1b[0m\r\n");
      if (shown !== null) shown = 0; // the next shell counts its output from 1 again
    });
    void api.terminalOpen(cwd).then(({ screen, seq }) => {
      if (closed) return;
      term.write(screen);
      for (const chunk of early) if (chunk.seq > seq) term.write(chunk.data);
      shown = seq;
      resize();
    });

    const input = term.onData((data) => api.terminalInput(cwd, data));
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => {
      closed = true;
      scheme.removeEventListener("change", recolor);
      observer.disconnect();
      input.dispose();
      offData();
      offExit();
      term.dispose();
    };
  }, [cwd]);

  return <div className="terminal-view" ref={host} />;
}

/** The terminal's colors, from the page's. */
function themeFromPage() {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: color("--bg"),
    foreground: color("--text"),
    cursor: color("--text"),
    cursorAccent: color("--bg"),
    selectionBackground: color("--selected"),
  };
}
