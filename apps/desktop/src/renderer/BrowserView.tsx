import { ArrowLeft, ArrowRight, LoaderCircle, RotateCw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api } from "./api";
import { useBrowserState } from "./queries";
import { Tip } from "./Tip";
import { EmptyState } from "./ui/EmptyState";

const blank = (url: string | undefined) => !url || url === "about:blank";

/**
 * A browser tab's toolbar, and the box its page goes in: the page itself is a separate web view
 * the main process lays over that box, so it's told where the box is.
 */
export function BrowserView({ id, visible }: { id: string; visible: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const page = useBrowserState(id);
  const [address, setAddress] = useState("");
  const [editing, setEditing] = useState(false);

  // The address follows the page, except while it's being typed in.
  useEffect(() => {
    if (!editing) setAddress(blank(page?.url) ? "" : (page?.url ?? ""));
  }, [page?.url, editing]);

  // Until a page loads, the box shows a hint instead.
  const showPage = visible && !blank(page?.url);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !showPage) {
      api.browserBounds(id, null);
      return;
    }
    const report = () => {
      const r = el.getBoundingClientRect();
      api.browserBounds(id, r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null);
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(el);
    // Resizing the sidebar or the chat can move the page without resizing it; the main area or the chat resizes then.
    const main = el.closest(".main");
    for (const moved of [main, main?.querySelector(".main-pane")]) if (moved) observer.observe(moved);
    window.addEventListener("resize", report);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", report);
      api.browserBounds(id, null);
    };
  }, [showPage, id]);

  return (
    <div className="browser-view">
      <form
        className="bar pane-header browser-bar"
        onSubmit={(e) => {
          e.preventDefault();
          if (!address.trim()) return;
          setEditing(false);
          (document.activeElement as HTMLElement | null)?.blur();
          void api.browserNavigate(id, address).catch(() => {});
        }}
      >
        <BarButton label="Back" disabled={!page?.canGoBack} onClick={() => api.browserBack(id)}>
          <ArrowLeft size={16} />
        </BarButton>
        <BarButton label="Forward" disabled={!page?.canGoForward} onClick={() => api.browserForward(id)}>
          <ArrowRight size={16} />
        </BarButton>
        <BarButton label="Reload" disabled={blank(page?.url)} onClick={() => api.browserReload(id)}>
          {page?.loading ? <LoaderCircle size={16} className="spin" /> : <RotateCw size={16} />}
        </BarButton>
        <input
          className="input browser-address"
          aria-label="Address"
          placeholder="Search or enter a URL"
          value={address}
          spellCheck={false}
          onFocus={(e) => {
            setEditing(true);
            e.currentTarget.select();
          }}
          onBlur={() => setEditing(false)}
          onChange={(e) => setAddress(e.target.value)}
        />
      </form>
      <div className="browser-viewport" ref={viewport}>
        {blank(page?.url) && <EmptyState>Pages you or the agent open show here</EmptyState>}
      </div>
    </div>
  );
}

function BarButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={label}>
      <button type="button" className="icon-button" aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </button>
    </Tip>
  );
}
