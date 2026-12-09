import clsx from "clsx";
import { ChevronDown, Square } from "lucide-react";
import { useState, type ReactElement } from "react";
import type { Ai, Live } from "../shared/model";
import { call, useNow } from "./api";
import { SMALL, TINY } from "./ui";

const SECOND_MS = 1000;
const KIND: Record<Ai["kind"], string> = { manager: "Swarm manager", agent: "Agent", reviewer: "Reviewer", router: "Router", writer: "Writer" };

/**
 * Every AI working now, in a box of its own in the bottom right: what it is, what it's on, how long
 * it's run, its last line; a click opens its task, ■ stops it. Over a task, just their count, until
 * clicked open.
 */
export function Running({ live, tucked, onOpen }: { live: Live; tucked: boolean; onOpen: (taskId: string | null) => void }): ReactElement | null {
  const [shown, setShown] = useState(true);
  const [peek, setPeek] = useState<boolean | null>(null);
  // Over a task it starts tucked away; peeked open, it stays so until the task closes.
  const open = tucked ? (peek ?? false) : shown;
  if (!live.ais.length) return null;
  const count = live.ais.length;
  return (
    <aside className={clsx("running", tucked && "tucked")} aria-label="AIs running">
      <button type="button" className="running-head" onClick={() => (tucked ? setPeek(!open) : setShown(!shown))}>
        <span className="pulse" /> {count} {count === 1 ? "AI" : "AIs"} running <ChevronDown size={SMALL} className={clsx("caret", !open && "up")} />
      </button>
      {open && live.ais.map((ai) => <RunningBox key={ai.id} ai={ai} onOpen={onOpen} />)}
    </aside>
  );
}

function RunningBox({ ai, onOpen }: { ai: Ai; onOpen: (taskId: string | null) => void }): ReactElement {
  const now = useNow(SECOND_MS);
  return (
    <div className="running-box" data-kind={ai.kind} role="button" tabIndex={0} onClick={() => onOpen(ai.taskId)}>
      <div className="running-top">
        <b>{KIND[ai.kind]}</b>
        <span className="grow">{ai.label}</span>
        <span className="faint">{Math.max(0, Math.floor((now - ai.startedAt) / SECOND_MS))}s</span>
        <button
          type="button"
          className="icon-button"
          aria-label="Stop it"
          onClick={(e) => {
            e.stopPropagation();
            void call("stopAi", ai.id);
          }}
        >
          <Square size={TINY} />
        </button>
      </div>
      <div className="faint running-last">{ai.last || "Starting…"}</div>
    </div>
  );
}
