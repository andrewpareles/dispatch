"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  LuArrowUp,
  LuCheck,
  LuChevronDown,
  LuCirclePause,
  LuCornerDownRight,
  LuFileDiff,
  LuGitBranch,
  LuGitPullRequestArrow,
  LuInfo,
  LuLoaderCircle,
  LuMessageSquare,
  LuMousePointer2,
  LuPackage,
  LuPanelRight,
  LuPlus,
  LuSettings,
  LuSquarePen,
  LuX,
} from "react-icons/lu";

/** The spec, item by item, in the order they're added. */
const ITEMS = [
  "Can you make it so that users can get logged in by a magic link in their email, or with Google?",
  "When a user's session expires, make sure browser security is respected: clear its cookies, and send them back to sign in.",
  "Implement tokens in the keychain too",
  "Make it so logout signs out on all devices now",
  "Are we using supabase for this?",
  "Migrate off of supabase to AWS",
  "I tested this and noticed switching tabs is slow. Please add & run tests to ensure switches happen within 50ms, ideally faster.",
  "The magic link email looks off in Gmail's dark mode, can you fix its colors?",
  "Show which devices are signed in, in Settings, each with a button to sign it out",
];

/** What the agent changes, in the Changes pane's order: the worktree's counts in the sidebar are theirs added up. */
const FILES: { name: string; counts: [number, number] }[] = [
  { name: "refresh.ts", counts: [64, 12] },
  { name: "rotate.ts", counts: [48, 0] },
  { name: "keychain.ts", counts: [31, 4] },
  { name: "session.ts", counts: [0, 7] },
  { name: "rotate.test.ts", counts: [71, 0] },
  { name: "tabs.test.ts", counts: [58, 0] },
  { name: "email.ts", counts: [14, 9] },
  { name: "devices.ts", counts: [92, 3] },
];

/** Its commits, oldest first; the pane lists them newest first. */
const COMMITS = [
  { title: "Renew the refresh token before it expires", detail: "7be0d14 · 9m" },
  { title: "Send an expired session to sign in", detail: "a3f9c21 · 4m" },
  { title: "Sign out of every device on logout", detail: "e41c0b7 · 1m" },
];

type ItemState = "done" | "working" | "asking" | "paused";

/** The window at a moment of the walkthrough. */
interface Frame {
  /** The project's new chat, or the chat it became: its spec. */
  page: "new" | "spec";
  /** What's in the input box, to be sent; and the send button, pressed. */
  typed: string;
  pressed: boolean;
  /** Each item sent: what it's at, and whether what's under it (its question, what it's doing, what the agent told them) shows. */
  items: { state: ItemState; more: boolean }[];
  /** The user's pointer: coming in to item 3's question, clicking its first answer, going. */
  pointer: "in" | "click" | "out" | null;
  /** That answer, clicked. */
  chosen: boolean;
  /** Every item done: Create PR, the task's next step, floating over the input box. */
  pr: boolean;
  files: boolean[];
  commits: number;
}

/** Where it stops, every item done, and what it shows without the walkthrough: before it plays, with reduced motion, or without scripts. */
const END: Frame = {
  page: "spec",
  typed: "",
  pressed: false,
  items: ITEMS.map((_, i) => ({ state: "done", more: i === 4 })),
  pointer: null,
  chosen: true,
  pr: true,
  files: FILES.map(() => true),
  commits: COMMITS.length,
};

/** Where it starts: the desktop project's new chat. */
const START: Frame = { page: "new", typed: "", pressed: false, items: [], pointer: null, chosen: false, pr: false, files: FILES.map(() => false), commits: 0 };

interface Step {
  at: number;
  apply(frame: Frame): void;
}

/**
 * The walkthrough, in milliseconds from its start. The user sends 1, and a few seconds on, 2; 2 is done, and they send 3, 4
 * and 5 (3 asks something meanwhile, and 4 is at a file); their pointer comes in and answers 3's question, 5 (a quick
 * question) is answered, and they send 6; they send 7, 4 is done, and they send 8 and 9. A while on, 9 is done, then the
 * rest, out of order (7, 1, 8, 3, 6), one each 1.8s, and Create PR floats over the input box. Its files and commits come in
 * as the agent goes. It ends at END.
 */
function walkthrough(): Step[] {
  const steps: Step[] = [];
  const at = (time: number, apply: (frame: Frame) => void) => steps.push({ at: time, apply });
  const sent: number[] = [];
  let time = 1000;
  /** The user sends item i: the input box empty `pause`ms, then the item comes into it, whole, and is sent. */
  const send = (i: number, pause: number) => {
    at((time += pause), (f) => void (f.typed = ITEMS[i]));
    at((time += 800), (f) => void (f.pressed = true));
    at((time += 120), (f) => {
      f.page = "spec";
      f.typed = "";
      f.pressed = false;
      f.items.push({ state: "working", more: false });
    });
    sent[i] = time;
  };
  /** The agent finishes item i, `after`ms on: what it told them about 5 shows; what it was doing at 4 goes. */
  const resolve = (i: number, after: number) => {
    at((time += after), (f) => Object.assign(f.items[i], { state: "done", more: i === 4 }));
    return time;
  };

  send(0, 600);
  send(1, 2500);
  resolve(1, 2200);
  send(2, 1000);
  send(3, 800);
  send(4, 800);
  resolve(4, 3300);
  send(5, 900);
  send(6, 800);
  const four = resolve(3, 1400);
  send(7, 900);
  send(8, 800);
  resolve(8, 3000);
  for (const i of [6, 0, 7, 2, 5]) resolve(i, 1800);
  at(time + 700, (f) => void (f.pr = true));

  at(sent[0] + 1200, (f) => void (f.files[0] = true));
  at(sent[0] + 2400, (f) => void (f.files[1] = true));
  at(sent[1] + 1200, (f) => void (f.commits = 1));
  at(sent[1] + 1800, (f) => void (f.files[4] = true));
  at(sent[1] + 2400, (f) => void (f.commits = 2));
  at(sent[2] + 900, (f) => Object.assign(f.items[2], { state: "asking", more: true }));
  at(sent[2] + 1200, (f) => void (f.files[2] = true));
  at(sent[3] + 700, (f) => void (f.items[3].more = true));
  at(sent[3] + 1100, (f) => void (f.files[3] = true));
  // The user answers 3: their pointer comes in to its first answer, clicks it, and goes; 3 goes on.
  at(sent[4] + 700, (f) => void (f.pointer = "in"));
  at(sent[4] + 1900, (f) => {
    f.pointer = "click";
    f.chosen = true;
  });
  at(sent[4] + 2250, (f) => Object.assign(f.items[2], { state: "working", more: false }));
  at(sent[4] + 2400, (f) => void (f.pointer = "out"));
  at(sent[4] + 3250, (f) => void (f.pointer = null));
  at(four + 200, (f) => void (f.commits = 3));
  at(sent[6] + 2000, (f) => void (f.files[5] = true));
  at(sent[7] + 1200, (f) => void (f.files[6] = true));
  at(sent[8] + 1500, (f) => void (f.files[7] = true));
  return steps.sort((a, b) => a.at - b.at);
}

const copy = (frame: Frame): Frame => ({ ...frame, items: frame.items.map((item) => ({ ...item })), files: [...frame.files] });

/**
 * The app, drawn in HTML as its window looks (apps/desktop: its tokens, sidebar and Spec view), and a walkthrough of it: the
 * desktop project's new chat, becoming its spec as items are sent, each moving up from the input box into its place in the
 * list as the agent takes it on; beside it, the Changes pane (its files, and under them which changes it shows: all, the
 * uncommitted ones, or a commit's) filling as it works. It plays once, as it comes into view (paused while it's out of view),
 * and stops where it shows without it (END).
 */
export default function AppPreview() {
  const [frame, setFrame] = useState(END);
  const [live, setLive] = useState(false);
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  /** Where what was in the input box was, as it was sent: the new item moves up from there. */
  const from = useRef<DOMRect | null>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer points: at the answer it clicks. */
  const aim = useRef({ x: 0, y: 0 });

  useLayoutEffect(() => {
    const win = windowRef.current;
    if (!win || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const steps = walkthrough();
    // On a phone it's as tall as what's in it: kept as tall as at its end, so the page doesn't move as it fills.
    const phone = matchMedia("(max-width: 680px)").matches;
    if (phone) win.style.height = `${win.offsetHeight}px`;
    let shown = START;
    let next = 0;
    let clock = 0;
    let last = 0;
    let raf = 0;
    let started = false;
    let running = false;
    setFrame(START);
    // Moving (live) once it's drawn at its start, two frames on, so going there from its end isn't animated.
    let begin = requestAnimationFrame(() => (begin = requestAnimationFrame(() => setLive(true))));

    const tick = (now: number) => {
      // Time goes on only while it plays (in view, its tab shown), a frame's worth at most at a time.
      clock += Math.min(now - last, 50);
      last = now;
      if (steps[next].at <= clock) {
        const frame = copy(shown);
        while (next < steps.length && steps[next].at <= clock) steps[next++].apply(frame);
        if (frame.items.length > shown.items.length) from.current = typedRef.current?.querySelector(".ap-said")?.getBoundingClientRect() ?? null;
        shown = frame;
        setFrame(frame);
      }
      if (next < steps.length) raf = requestAnimationFrame(tick);
      else {
        running = false;
        if (phone) win.style.height = "";
      }
    };
    const play = () => {
      if (running || next >= steps.length) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const pause = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    // It starts once a third of it is in view, and pauses while it's out of view.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.intersectionRatio >= 0.35) started = true;
        if (started && entry.isIntersecting) play();
        else pause();
      },
      { threshold: [0, 0.35] },
    );
    observer.observe(win);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(begin);
      cancelAnimationFrame(raf);
      win.style.height = "";
    };
  }, []);

  // A sent item: from where it was in the input box, up into its place; its number, state and chevron show as it gets there.
  const sent = frame.items.length;
  useLayoutEffect(() => {
    const win = windowRef.current;
    const start = from.current;
    from.current = null;
    const item = win?.querySelectorAll<HTMLElement>(".ap-spec .ap-item")[sent - 1];
    const text = item?.querySelector<HTMLElement>(".ap-text");
    if (!win || !start || !item || !text) return;
    const to = text.getBoundingClientRect();
    // In screen pixels, the window as scaled (the showcase settles it to its size): in its own, unscaled.
    const scale = win.getBoundingClientRect().width / win.offsetWidth || 1;
    const timing = { duration: 650, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" };
    text.animate([{ transform: `translate(${(start.left - to.left) / scale}px, ${(start.top - to.top) / scale}px)` }, { transform: "none" }], timing);
    for (const part of item.querySelectorAll(".ap-id, .ap-state, .ap-chevron")) part.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }], timing);
  }, [sent]);

  // The pointer: in from the window's foot to item 3's first answer, a click (pressed a moment), and off down to the right.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    if (!win || !pointer || !frame.pointer) return;
    const to = ({ x, y }: { x: number; y: number }, press = 1) => `translate(${x}px, ${y}px) scale(${press})`;
    if (frame.pointer === "in") {
      const answer = win.querySelector(".ap-ask-options span");
      if (!answer) return;
      // In screen pixels, the window as scaled (the showcase settles it to its size): in its own, unscaled.
      const box = win.getBoundingClientRect();
      const scale = box.width / win.offsetWidth || 1;
      const rect = answer.getBoundingClientRect();
      aim.current = { x: (rect.left - box.left) / scale + 26, y: (rect.top - box.top + rect.height / 2) / scale };
      const from = { x: win.offsetWidth * 0.62, y: win.offsetHeight + 12 };
      pointer.animate([{ transform: to(from), opacity: 1 }, { transform: to(aim.current), opacity: 1 }], { duration: 1100, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "forwards" });
    } else if (frame.pointer === "click") {
      const keyframes = [1, 0.82, 1].map((press) => ({ transform: to(aim.current, press), opacity: 1 }));
      pointer.animate(keyframes, { duration: 260, fill: "forwards" });
    } else {
      const off = { x: aim.current.x + 120, y: aim.current.y + 150 };
      pointer.animate([{ transform: to(aim.current), opacity: 1 }, { transform: to(off), opacity: 0 }], { duration: 800, easing: "ease-in", fill: "forwards" });
    }
  }, [frame.pointer]);

  const counts = FILES.filter((_, i) => frame.files[i]).reduce<[number, number]>(([a, r], f) => [a + f.counts[0], r + f.counts[1]], [0, 0]);
  const task = frame.page === "spec";
  const working = frame.items.some((item) => item.state !== "done");
  return (
    <div ref={windowRef} className={`ap-window${live ? " live" : ""}`} role="img" aria-label="Dispatch: a spec sent to a new chat item by item, its agent at all of them at once, finishing them out of order">
      <aside className="ap-sidebar">
        <div className="ap-lights" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <Row icon={<LuSquarePen />} label="New chat" />
        <div className={`ap-group${task ? "" : " selected"}`}>
          desktop <LuChevronDown className="ap-caret" />
        </div>
        <Row icon={<Dot kind="waiting" />} label="security-audit" counts={[37, 0]} />
        {task && <Row icon={working ? <Spinner /> : <LuMessageSquare />} label="auth-refresh" counts={counts} selected />}
        <Row icon={<LuMessageSquare />} label="onboarding-copy" />
        <div className="ap-group">
          site <LuChevronDown className="ap-caret" />
        </div>
        <Row icon={<Dot kind="unread" />} label="pricing-changes" counts={[86, 3]} />
        <Row icon={<LuMessageSquare />} label="sending-emails" />
        <div className="ap-grow" />
        <Row icon={<LuSettings />} label="Settings" />
      </aside>

      <main className={`ap-main ${frame.page}${frame.pr ? " pr" : ""}`}>
        <div className="ap-bar">
          <span className="ap-tab active">Spec</span>
          <span className="ap-tab">Tests</span>
          <span className="ap-space" />
          <LuPanelRight className="ap-bar-icon" />
        </div>
        <div className="ap-spec">
          {frame.items.map(({ state, more }, i) => (
            <Item key={i} n={i + 1} state={state} text={ITEMS[i]}>
              {i === 2 && (
                <More open={more}>
                  <div className="ap-ask">
                    <p>On Linux with no keyring, where should the tokens go?</p>
                    <div className="ap-ask-options">
                      <span className={frame.chosen ? "chosen" : undefined}>An encrypted file</span>
                      <span>Ask at each launch</span>
                    </div>
                  </div>
                </More>
              )}
              {i === 3 && (
                <More open={more} tucked>
                  <div className="ap-now">
                    <LuCornerDownRight /> Editing <code>src/auth/session.ts</code>
                  </div>
                </More>
              )}
              {i === 4 && (
                <More open={more} tucked>
                  <div className="ap-told">
                    <LuInfo />
                    <span>Yes, we are: sign-in, magic links and Google both, already goes through Supabase Auth. Sessions still live in our own Postgres table, and item 6 moves it all to AWS.</span>
                  </div>
                </More>
              )}
            </Item>
          ))}
        </div>
        <div className="ap-composer">
          {frame.pr && (
            <div className="ap-suggestion">
              <span className="ap-create-pr">
                <LuGitPullRequestArrow /> Create PR
              </span>
            </div>
          )}
          <div className="ap-input">
            <span ref={typedRef} className="ap-typed">
              {frame.typed ? (
                <span key={frame.typed} className="ap-said">
                  {frame.typed}
                </span>
              ) : (
                <span key={frame.page} className="ap-placeholder">
                  {task ? "Add to the spec" : "Describe a task"}
                </span>
              )}
            </span>
            <LuArrowUp className={`ap-send${frame.typed ? " ready" : ""}${frame.pressed ? " pressed" : ""}`} />
          </div>
          <div className="ap-pills">
            <span className="ap-place">
              <span>
                <LuPackage /> desktop
              </span>
              <span>
                <LuGitBranch /> New worktree
              </span>
            </span>
            <span>Claude Opus 5.5</span>
            <span>Auto</span>
          </div>
        </div>
        <div className="ap-under" />
      </main>

      <aside className="ap-side">
        <div className="ap-bar">
          <span className="ap-tab active">
            <LuFileDiff /> Changes <LuX className="ap-close" />
          </span>
          <LuPlus className="ap-bar-icon ap-add" />
        </div>
        <ul className="ap-files">
          {FILES.map((file, i) => frame.files[i] && <File key={file.name} name={file.name} counts={file.counts} />)}
        </ul>
        <div className="ap-history">
          <div className="ap-history-tabs">
            <span className="ap-tab active">
              Commits <span className="ap-count">{frame.commits}</span>
            </span>
            <span className="ap-tab">
              Past PRs <span className="ap-count">0</span>
            </span>
          </div>
          <div className="ap-scope selected">All changes</div>
          <div className="ap-scope">Uncommitted changes</div>
          {COMMITS.slice(0, frame.commits)
            .reverse()
            .map((commit) => (
              <div key={commit.detail} className="ap-scope ap-commit">
                <span>{commit.title}</span>
                <span className="ap-scope-detail">{commit.detail}</span>
              </div>
            ))}
        </div>
      </aside>

      <span ref={pointerRef} className="ap-pointer" aria-hidden="true">
        <LuMousePointer2 />
      </span>
    </div>
  );
}

function Spinner() {
  return <LuLoaderCircle className="ap-spin" />;
}

function Dot({ kind }: { kind: "waiting" | "unread" }) {
  return <span className={`ap-dot ${kind}`} />;
}

function Row({ icon, label, counts, selected }: { icon: ReactNode; label: string; counts?: [number, number]; selected?: boolean }) {
  return (
    <div className={`ap-row${selected ? " selected" : ""}`}>
      <span className="ap-row-icon">{icon}</span>
      <span className="ap-row-label">{label}</span>
      {counts && <Counts counts={counts} />}
    </div>
  );
}

function Counts({ counts: [added, removed] }: { counts: [number, number] }) {
  return (
    <span className="ap-counts">
      {added > 0 && <span className="ap-added">+{added}</span>}
      {removed > 0 && <span className="ap-removed">−{removed}</span>}
    </span>
  );
}

function Item({ n, state, text, children }: { n: number; state: ItemState; text: string; children?: ReactNode }) {
  const icon = { done: <LuCheck />, working: <Spinner />, asking: <Dot kind="waiting" />, paused: <LuCirclePause /> }[state];
  return (
    <div className={`ap-item ${state}`}>
      <div className="ap-line">
        <span className="ap-id">{n}</span>
        <span key={state} className="ap-state">
          {icon}
        </span>
        <span className="ap-text">{text}</span>
        <LuChevronDown className="ap-chevron" />
      </div>
      {children}
    </div>
  );
}

/** Under an item's words, what more it has: shut, none of it; opening, it grows to its height, pushing what's under it down. */
function More({ open, tucked, children }: { open: boolean; tucked?: boolean; children: ReactNode }) {
  return (
    <div className={`ap-more${tucked ? " tucked" : ""}${open ? "" : " shut"}`}>
      <div>{children}</div>
    </div>
  );
}

/** A changed file, as the Changes pane lists it: its type's badge (TypeScript's, in Seti's blue), its name, its counts. */
function File({ name, counts }: { name: string; counts: [number, number] }) {
  return (
    <li>
      <span className="ap-file-type">TS</span>
      <span className="ap-file-name">{name}</span>
      <Counts counts={counts} />
    </li>
  );
}
