"use client";

import { useLayoutEffect, useRef } from "react";
import { LuCheck, LuFlaskConical, LuX } from "react-icons/lu";
import { GroupHeading, ME, MORGAN, Pointer, Replay, Sidebar, Spinner, TaskBox, TaskRow, TitleBar, movePointer, pressPointer, type Group } from "./app-window";
import { Script, ending, useWalkthrough, within } from "./walkthrough";

/** The new task, as it's typed into the board's box. */
const TASK = "Add Apple Pay to checkout";

/** The board's tasks: yours as it starts (`mine` the one you make), then those your teammate adds as it goes, all under way. */
const TASKS: Record<string, { title: string; person: string; time: string; tag?: string }> = {
  mine: { title: TASK, person: ME, time: "now" },
  webhooks: { title: "Stripe webhooks retry on 5xx", person: ME, time: "4m" },
  dark: { title: "Dark mode for settings", person: ME, time: "1h" },
  search: { title: "Rate-limit the search API", person: ME, time: "1d", tag: "#214" },
  invoices: { title: "Export invoices as CSV", person: ME, time: "2d" },
  flaky: { title: "Fix the flaky login test", person: ME, time: "3d" },
  receipt: { title: "Apple Pay on the receipt email", person: MORGAN, time: "now" },
  safari: { title: "Test Apple Pay in Safari", person: MORGAN, time: "now" },
};

/** A task's test agent: running its tests (how many it's run of how many), done (passed, or how many failed), or fixing what failed. */
type Test = { state: "testing"; done: number; total: number } | { state: "passed"; total: number } | { state: "failed"; failed: number } | { state: "fixing"; failed: number };

type Drag = { key: string; phase: "in" | "hold" | "move" | "drop" };

/** The window at a moment of the walkthrough. */
interface Frame {
  /** What's in the board's box, to be sent; and the send button, pressed. */
  typed: string;
  pressed: boolean;
  /** Each group's tasks, in the board's order (the order they were dragged into). */
  groups: Record<Exclude<Group, "backlog" | "done">, string[]>;
  /** Tasks that just came in, lit a moment. */
  fresh: string[];
  /** Each task's test agent, on its row. */
  tests: Record<string, Test>;
  /** The user's pointer: dragging a task, held, moved into its place, let go; gone. */
  pointer: ({ kind: "drag" } & Drag) | { kind: "out" } | null;
}

const START: Frame = {
  typed: "",
  pressed: false,
  groups: { needs_you: ["flaky"], working: ["webhooks", "invoices"], ready: ["dark"], in_pr: ["search"] },
  fresh: [],
  // Run before it starts, on what's done: theirs passed.
  tests: { dark: { state: "passed", total: 46 }, search: { state: "passed", total: 9 } },
  pointer: null,
};

const copy = (frame: Frame): Frame => ({
  ...frame,
  groups: { needs_you: [...frame.groups.needs_you], working: [...frame.groups.working], ready: [...frame.groups.ready], in_pr: [...frame.groups.in_pr] },
  fresh: [...frame.fresh],
  tests: Object.fromEntries(Object.entries(frame.tests).map(([key, test]) => [key, { ...test }])),
  pointer: frame.pointer && { ...frame.pointer },
});

/** The board's tasks, group by group, in order: what changes as one's dragged or moves to another group. */
const layout = (frame: Frame) => Object.values(frame.groups).map((keys) => keys.join()).join("|");

/** A task dragged in Working from where it is to `to`. */
const moveTo = (list: string[], key: string, to: number) => {
  const rest = list.filter((k) => k !== key);
  rest.splice(to, 0, key);
  return rest;
};

/**
 * The walkthrough, in milliseconds from its start. The board's yours alone (what's Ready and In PR already tested). You
 * type a task into its box and send it, and it's at the top of Working, shared with your team. Your teammate adds two
 * tasks, one after another, each at the top of Working; you drag yours back to the top. Then two of the tasks at work are
 * done, one after the other, each moving down to Ready, where its tests run by themselves, their count going up on its
 * row, till they've all passed; once the second's nine tenths through, the rest at work follow, one on each beat, their
 * tests running and passing as theirs did, till nothing's left at work.
 */
function script() {
  const s = new Script<Frame>();
  s.time = 1000;
  s.after(700, (f) => void (f.typed = TASK));
  s.after(900, (f) => void (f.pressed = true));
  // Sent: the box empties, and the task's at the top of Working.
  s.after(120, (f) => {
    f.typed = "";
    f.pressed = false;
    f.groups.working.unshift("mine");
    f.fresh = ["mine"];
  });
  // Your teammate adds to it: each new task at the top of Working (the newest first, till it's dragged).
  for (const key of ["receipt", "safari"]) {
    s.after(1900, (f) => {
      f.groups.working.unshift(key);
      f.fresh = [key];
    });
  }
  s.after(1600, (f) => void (f.fresh = []));
  // You put yours back on top: held, moved to its place, let go.
  s.after(400, (f) => void (f.pointer = { kind: "drag", key: "mine", phase: "in" }));
  s.after(1100, (f) => void (f.pointer = { kind: "drag", key: "mine", phase: "hold" }));
  s.after(350, (f) => {
    f.pointer = { kind: "drag", key: "mine", phase: "move" };
    f.groups.working = moveTo(f.groups.working, "mine", 0);
  });
  s.after(1150, (f) => void (f.pointer = { kind: "drag", key: "mine", phase: "drop" }));
  s.after(500, (f) => void (f.pointer = { kind: "out" }));
  s.after(900, (f) => void (f.pointer = null));
  // A task done: it moves down to the top of Ready, and its tests run by themselves there, `tick` apart, then pass.
  const done = (key: string, at: number, total: number, tick: number) => {
    s.at(at, (f) => {
      f.groups.working = f.groups.working.filter((k) => k !== key);
      f.groups.ready.unshift(key);
    });
    for (let k = 0; k <= 8; k++) s.at(at + 700 + k * tick, (f) => void (f.tests[key] = { state: "testing", done: Math.round((total * k) / 8), total }));
    s.at(at + 700 + 8 * tick + 250, (f) => void (f.tests[key] = { state: "passed", total }));
    return at + 700 + 8 * tick + 250;
  };
  // Two, one after the other; once the second's tests are nine tenths run, the rest at work, one on each beat.
  const first = s.time + 400;
  done("mine", first, 18, 450);
  const second = first + 1300;
  done("webhooks", second, 31, 450);
  const rest = second + 700 + 0.9 * 8 * 450;
  const last = [
    ["safari", 14],
    ["receipt", 22],
    ["invoices", 27],
  ].reduce((_, [key, total], i) => done(String(key), rest + i * 900, Number(total), 220), 0);
  s.at(last + 1800, () => {});
  return s.sorted();
}

const END = ending(START, script(), copy);

const GROUP_LABEL: Record<keyof Frame["groups"], string> = { needs_you: "Needs you", working: "Working", ready: "Ready", in_pr: "In PR" };

/**
 * A task's test agent, after its title: running (a flask, how many of its tests it's run), passed, failed, or fixing what
 * failed. `pop`: it came in as the walkthrough played (not there from its start), so it pops in.
 */
function TestTag({ test, pop }: { test: Test; pop: boolean }) {
  const [icon, words] = {
    testing: [<LuFlaskConical key="i" className="aw-test-icon" />, test.state === "testing" ? `Testing ${test.done}/${test.total}` : ""],
    passed: [<LuCheck key="i" />, test.state === "passed" ? `${test.total} passed` : ""],
    failed: [<LuX key="i" />, test.state === "failed" ? `${test.failed} failed` : ""],
    fixing: [<Spinner key="i" />, test.state === "fixing" ? `Fixing ${test.failed} failed` : ""],
  }[test.state];
  return (
    <span className={`aw-tag aw-test ${test.state}${pop ? " pop" : ""}`}>
      {icon}
      {words}
    </span>
  );
}

/**
 * Task-based: a project's board, as the app has it. A task sent from its box is there at once, shared with your team, whose
 * new tasks come in as they make them; you drag yours to the top; then tasks are done, moving down to Ready, where their
 * tests run by themselves, what they find landing on each task's row.
 */
export default function TasksDemo() {
  const windowRef = useRef<HTMLDivElement>(null);
  const typedRef = useRef<HTMLSpanElement>(null);
  const pointerRef = useRef<HTMLSpanElement>(null);
  /** Where the pointer is, in the window's pixels. */
  const aim = useRef({ x: 0, y: 0 });
  /** Where each task's row was, before the board's order changed (none came or went): each moves from there to its new place. */
  const tops = useRef<Map<string, number> | null>(null);
  /** What moves as the board's order changes: its tasks' rows, and its groups' headings (keyed by their group). */
  const rows = (win: HTMLElement) => [...win.querySelectorAll<HTMLElement>(".aw-task[data-key], .aw-group[data-group] > .aw-heading")];
  const keyOf = (el: HTMLElement) => el.dataset.key ?? `group:${el.parentElement?.dataset.group ?? ""}`;
  const { frame, live, ended, replay } = useWalkthrough(windowRef, {
    start: START,
    end: END,
    steps: script,
    copy,
    before: (next, shown) => {
      const win = windowRef.current;
      const same = Object.values(next.groups).flat().sort().join() === Object.values(shown.groups).flat().sort().join();
      if (win && same && layout(next) !== layout(shown)) tops.current = new Map(rows(win).map((row) => [keyOf(row), within(win, row.getBoundingClientRect()).y]));
    },
  });

  const order = layout(frame);
  // Moved: a task dragged goes from where it was to its place with the pointer, the others making way; a task done moves
  // down to Ready, the others closing up and opening for it.
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    const was = tops.current;
    tops.current = null;
    if (!win || !was) return;
    const held = frame.pointer?.kind === "drag" ? frame.pointer.key : null;
    for (const row of rows(win)) {
      const key = keyOf(row);
      const from = was.get(key);
      const to = within(win, row.getBoundingClientRect()).y;
      if (from === undefined || Math.abs(from - to) < 1) continue;
      const moving = key === held;
      const timing: KeyframeAnimationOptions = moving ? { duration: 1000, easing: "cubic-bezier(0.5, 0, 0.2, 1)" } : held ? { duration: 380, delay: 300, easing: "ease", fill: "backwards" } : { duration: 700, easing: "cubic-bezier(0.4, 0, 0.2, 1)" };
      const animation = row.animate([{ transform: `translateY(${from - to}px)` }, { transform: "none" }], timing);
      // A task going to another group passes over the rows between: over them, on the page's color, till it's there.
      if (!held && Math.abs(from - to) > 40 && row.matches(".aw-task")) {
        row.classList.add("passing");
        animation.finished.then(() => row.classList.remove("passing"), () => row.classList.remove("passing"));
      }
      if (moving && pointer) {
        // Held all the way: pressed, as it was as it took hold.
        const next = { x: aim.current.x, y: aim.current.y + (to - from) };
        const at = ({ x, y }: { x: number; y: number }) => ({ transform: `translate(${x}px, ${y}px) scale(0.86)`, opacity: 1 });
        pointer.animate([at(aim.current), at(next)], { duration: 1000, easing: "cubic-bezier(0.5, 0, 0.2, 1)", fill: "forwards" });
        aim.current = next;
      }
    }
  }, [order]);

  // The pointer: in to a task's row, held, (moved with it, above), let go; off down to the right.
  const pointerKey = frame.pointer ? `${frame.pointer.kind}:${"phase" in frame.pointer ? frame.pointer.phase : ""}:${"key" in frame.pointer ? frame.pointer.key : ""}` : "";
  useLayoutEffect(() => {
    const win = windowRef.current;
    const pointer = pointerRef.current;
    const p = frame.pointer;
    if (!win || !pointer) return;
    // Gone with its walkthrough: played again, the pointer comes in from the foot again.
    if (!p) return void (aim.current = { x: 0, y: 0 });
    const center = (el: Element | null, dx = 0) => {
      if (!el) return null;
      const r = within(win, el.getBoundingClientRect());
      return { x: r.x + dx, y: r.y + r.height / 2 };
    };
    if (p.kind === "out") return void movePointer(pointer, aim.current, { x: aim.current.x + 110, y: aim.current.y + 140 }, 800, [1, 0]);
    if (p.phase === "in") {
      const to = center(win.querySelector(`.aw-task[data-key="${p.key}"] .aw-task-label`), 40);
      if (!to) return;
      const moved = aim.current.x || aim.current.y;
      movePointer(pointer, moved ? aim.current : { x: win.offsetWidth * 0.7, y: win.offsetHeight + 12 }, to, moved ? 900 : 1100);
      aim.current = to;
    } else if (p.phase === "hold") pressPointer(pointer, aim.current, true);
    else if (p.phase === "drop") {
      const at = (press: number) => ({ transform: `translate(${aim.current.x}px, ${aim.current.y}px) scale(${press})`, opacity: 1 });
      pointer.animate([at(0.86), at(1)], { duration: 160, fill: "forwards" });
    }
  }, [pointerKey]);

  const held = frame.pointer?.kind === "drag" && (frame.pointer.phase === "hold" || frame.pointer.phase === "move") ? frame.pointer.key : null;
  return (
    <>
      <div ref={windowRef} className={`aw board${live ? " live" : ""}`} role="img" aria-label="Dispatch: a task added to a project's board, a teammate adding theirs to it, the tasks at work dragged into order, and a test agent on each task under way">
        <Sidebar projects={["web", "api", "mobile"]} board="web" />
        <TitleBar project="web" />
        <main className="aw-main">
          <div className="aw-groups">
            {(Object.keys(frame.groups) as (keyof Frame["groups"])[])
              .filter((group) => frame.groups[group].length > 0)
              .map((group) => (
                <section key={group} className="aw-group" data-group={group}>
                  <GroupHeading group={group} label={GROUP_LABEL[group]} count={frame.groups[group].length} />
                  {frame.groups[group].map((key) => {
                    const task = TASKS[key];
                    if (!task) return null;
                    const test = frame.tests[key];
                    const classes = [frame.fresh.includes(key) && "fresh", held === key && "lifted"].filter(Boolean).join(" ");
                    const tags = (
                      <>
                        {task.tag && <span className="aw-tag">{task.tag}</span>}
                        {test && <TestTag key={test.state} test={test} pop={!START.tests[key]} />}
                      </>
                    );
                    return <TaskRow key={key} data-key={key} title={task.title} person={task.person} time={task.time} className={classes} tags={tags} />;
                  })}
                </section>
              ))}
          </div>
          <TaskBox typed={frame.typed} pressed={frame.pressed} typedRef={typedRef} />
        </main>
        <Pointer pointerRef={pointerRef} />
      </div>
      <Replay shown={ended} onClick={replay} />
    </>
  );
}
